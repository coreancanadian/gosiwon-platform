"use server";

import { revalidatePath, updateTag } from "next/cache";
import { after } from "next/server";
import { getLocale } from "next-intl/server";
import { LISTINGS_CACHE_TAG } from "@/lib/data/queries";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { getCurrentProfile } from "@/lib/auth";
import { geocodeAddress, translateKoToEn } from "@/lib/geocode";
import { displayAddress, displayName, romanizeAddress, romanizeName } from "@/lib/localize";
import { sendEmail } from "@/lib/email";
import { listingDeletedEmail, listingPublishedEmail } from "@/lib/listing-emails";
import type { Locale } from "@/i18n/routing";
import {
  MIN_AMENITIES,
  PROPERTY_TYPES,
  type ListingRequirement,
} from "@/lib/listing-rules";
import type { PropertyType } from "@/lib/types/database";
import type { ActionResult } from "./inquiries";

const NOT_CONFIGURED: ActionResult = {
  ok: false,
  error: "Database is not configured.",
};

/** Every write below re-checks ownership; RLS is the backstop, not the only gate. */
async function requireOwnership(propertyId: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { supabase, error: "You need to be signed in." as const };

  const { data } = await supabase
    .from("properties")
    .select("id")
    .eq("id", propertyId)
    .eq("owner_id", user.id)
    .is("archived_at", null)
    .maybeSingle();

  if (!data) return { supabase, error: "Listing not found." as const };
  return { supabase, userId: user.id };
}

/**
 * Emails the host about their own listing once the response has gone out, in
 * the language they're using the site in. A failed email never fails the save.
 * The operator's house account is skipped: it would only be writing to itself.
 */
async function emailHost(
  supabase: Awaited<ReturnType<typeof createClient>>,
  propertyId: string,
  event: "published" | "deleted",
): Promise<void> {
  try {
    const [locale, profile, { data: auth }, { data: listing }] = await Promise.all([
      getLocale() as Promise<Locale>,
      getCurrentProfile(),
      supabase.auth.getUser(),
      supabase
        .from("properties")
        .select("slug, name_ko, name_en, address_ko, address_en")
        .eq("id", propertyId)
        .maybeSingle(),
    ]);
    const to = auth.user?.email;
    if (!to || !listing || profile?.role === "admin") return;

    const build = event === "published" ? listingPublishedEmail : listingDeletedEmail;
    const email = build({
      locale,
      hostName: profile?.full_name ?? null,
      listingName: displayName(listing, locale),
      address: displayAddress(listing, locale),
      slug: listing.slug,
    });
    after(() =>
      sendEmail(to, email).catch((error) =>
        console.error("Listing email failed", event, propertyId, error),
      ),
    );
  } catch (error) {
    console.error("Listing email failed", event, propertyId, error);
  }
}

/** The "your listing is up" email: once per listing, not per publish toggle. */
async function emailFirstPublish(
  supabase: Awaited<ReturnType<typeof createClient>>,
  propertyId: string,
): Promise<void> {
  // Only the request that fills the empty date gets a row back.
  const { data } = await supabase
    .from("properties")
    .update({ first_published_at: new Date().toISOString() })
    .eq("id", propertyId)
    .is("first_published_at", null)
    .select("id");
  if (data && data.length > 0) await emailHost(supabase, propertyId, "published");
}

// ---------------------------------------------------------------------------
// Saving the whole listing form
// ---------------------------------------------------------------------------

/** Slugify a Korean or English listing name into a URL-safe, unique slug. */
function slugify(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  // Names are romanized before this, so the base is ASCII; the short random
  // suffix keeps two listings with the same name apart.
  const suffix = Math.random().toString(36).slice(2, 8);
  return `${base || "listing"}-${suffix}`;
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v ? v : null));

const listingSchema = z.object({
  propertyId: z.string().uuid().nullable(),
  name_ko: z.string().trim().min(1).max(200),
  name_en: optionalText(200),
  address_ko: z.string().trim().min(1).max(500),
  address_en: optionalText(500),
  address_detail: optionalText(200),
  // Set when the address came from the postcode search (verified).
  road_address: optionalText(500).optional(),
  jibun_address: optionalText(500).optional(),
  property_type: z.enum(PROPERTY_TYPES as [PropertyType, ...PropertyType[]]),
  gender: z.enum(["any", "male", "female"]),
  age_min: z.number().int().min(0).max(120).nullable(),
  age_max: z.number().int().min(0).max(120).nullable(),
  floors_total: z.number().int().min(1).max(200).nullable(),
  floors_used: optionalText(50),
  languages: z.array(z.string().trim().min(1).max(50)).max(20),
  description_ko: z.string().trim().min(1).max(5000),
  description_en: optionalText(5000),
  rooms: z
    .array(
      z.object({
        id: z.string().uuid().nullable(),
        name: z.string().trim().min(1).max(100),
        monthly_rent: z.number().int().min(1).max(100_000_000),
        deposit: z.number().int().min(0).max(1_000_000_000),
        room_count: z.number().int().min(1).max(500),
      }),
    )
    .min(1)
    .max(100),
  amenityIds: z.array(z.string().uuid()).min(MIN_AMENITIES).max(200),
});

export type ListingInput = z.input<typeof listingSchema>;

/**
 * Saves everything in the listing form except photos (those upload from the
 * browser straight to storage once the listing has an id). A new listing is
 * created as a draft; finishListing() publishes it once photos are in.
 */
export async function saveListing(
  input: ListingInput,
): Promise<ActionResult & { propertyId?: string; roomIds?: string[] }> {
  if (!isSupabaseConfigured()) return NOT_CONFIGURED;

  const parsed = listingSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }
  const { propertyId: givenId, rooms, amenityIds, ...fields } = parsed.data;

  if (fields.age_min != null && fields.age_max != null && fields.age_max < fields.age_min) {
    return { ok: false, error: "Maximum age must be at least the minimum age." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "You need to be signed in." };

  // English fields the host left empty fall back to the Korean sound, and an
  // untranslated description (the editor's live translation didn't finish)
  // is translated here so the English page always has one.
  const details = {
    ...fields,
    name_en: fields.name_en ?? romanizeName(fields.name_ko),
    address_en: fields.address_en ?? romanizeAddress(fields.address_ko),
    description_en: fields.description_en ?? (await translateKoToEn(fields.description_ko)),
    updated_at: new Date().toISOString(),
  };

  let propertyId = givenId;
  let geocodeNeeded = true;
  let addressChanged = true;

  if (propertyId) {
    const { data: existing } = await supabase
      .from("properties")
      .select("id, address_ko, lat, lng")
      .eq("id", propertyId)
      .eq("owner_id", user.id)
      .is("archived_at", null)
      .maybeSingle();
    if (!existing) return { ok: false, error: "Listing not found." };
    addressChanged = existing.address_ko !== fields.address_ko;
    geocodeNeeded = addressChanged || existing.lat == null || existing.lng == null;
  }

  // The map pin comes from the address — hosts no longer type coordinates.
  // The road address geocodes most precisely when the search gave us one.
  const coords = geocodeNeeded
    ? await geocodeAddress(fields.road_address ?? fields.address_ko)
    : null;
  const located: Record<string, unknown> = coords ? { lat: coords.lat, lng: coords.lng } : {};
  // A newly picked address from the official search counts as verified.
  if (addressChanged && (fields.road_address || fields.jibun_address)) {
    located.address_source = "manual";
    located.address_verified_at = new Date().toISOString();
  }

  if (propertyId) {
    const { error } = await supabase
      .from("properties")
      .update({ ...details, ...located })
      .eq("id", propertyId);
    if (error) return { ok: false, error: error.message };
  } else {
    const { data, error } = await supabase
      .from("properties")
      .insert({
        ...details,
        ...located,
        owner_id: user.id,
        // Romanized so the URL stays readable ASCII: /property/jamjari-gosiwon-x7k2p1
        slug: slugify(romanizeName(fields.name_ko)),
        is_published: false, // published by finishListing() once photos are in
      })
      .select("id")
      .single();
    if (error) return { ok: false, error: error.message };
    propertyId = data.id as string;
  }

  // Rooms: the form holds the full list, so anything missing was removed.
  const { data: existingRooms } = await supabase
    .from("rooms")
    .select("id")
    .eq("property_id", propertyId);
  const keep = new Set(rooms.map((r) => r.id).filter(Boolean));
  const removed = (existingRooms ?? []).map((r) => r.id as string).filter((id) => !keep.has(id));
  if (removed.length > 0) {
    const { error } = await supabase
      .from("rooms")
      .delete()
      .eq("property_id", propertyId)
      .in("id", removed);
    if (error) return { ok: false, error: error.message, propertyId };
  }
  // Ids come back in form order so a second save updates rather than re-adds.
  const roomIds: string[] = [];
  for (const [i, room] of rooms.entries()) {
    const row = {
      name: room.name,
      monthly_rent: room.monthly_rent,
      deposit: room.deposit,
      room_count: room.room_count,
      sort_order: i,
    };
    if (room.id) {
      const { error } = await supabase
        .from("rooms")
        .update(row)
        .eq("id", room.id)
        .eq("property_id", propertyId);
      if (error) return { ok: false, error: error.message, propertyId };
      roomIds.push(room.id);
    } else {
      const { data, error } = await supabase
        .from("rooms")
        .insert({ ...row, property_id: propertyId })
        .select("id")
        .single();
      if (error) return { ok: false, error: error.message, propertyId };
      roomIds.push(data.id as string);
    }
  }

  // Amenities: replace the whole set — simpler and race-free versus diffing.
  const { error: clearError } = await supabase
    .from("property_amenities")
    .delete()
    .eq("property_id", propertyId);
  if (clearError) return { ok: false, error: clearError.message, propertyId };
  const { error: amenityError } = await supabase
    .from("property_amenities")
    .insert(amenityIds.map((amenity_id) => ({ property_id: propertyId, amenity_id })));
  if (amenityError) return { ok: false, error: amenityError.message, propertyId };

  revalidatePath("/dashboard/properties");
  revalidatePath(`/dashboard/properties/${propertyId}`);
  updateTag(LISTINGS_CACHE_TAG);
  return { ok: true, propertyId, roomIds };
}

/** Which registration requirements a saved listing still misses. */
async function missingRequirements(
  supabase: Awaited<ReturnType<typeof createClient>>,
  propertyId: string,
): Promise<ListingRequirement[]> {
  const [{ data: p }, photos, rooms, amenities] = await Promise.all([
    supabase
      .from("properties")
      .select("name_ko, address_ko, property_type, description_ko")
      .eq("id", propertyId)
      .maybeSingle(),
    supabase
      .from("property_images")
      .select("id", { count: "exact", head: true })
      .eq("property_id", propertyId),
    supabase
      .from("rooms")
      .select("id", { count: "exact", head: true })
      .eq("property_id", propertyId),
    supabase
      .from("property_amenities")
      .select("amenity_id", { count: "exact", head: true })
      .eq("property_id", propertyId),
  ]);

  const missing: ListingRequirement[] = [];
  if (!p?.name_ko?.trim()) missing.push("name");
  if (!p?.address_ko?.trim()) missing.push("address");
  if (!p?.property_type) missing.push("type");
  if (!p?.description_ko?.trim()) missing.push("description");
  if ((photos.count ?? 0) < 1) missing.push("photos");
  if ((rooms.count ?? 0) < 1) missing.push("rooms");
  if ((amenities.count ?? 0) < MIN_AMENITIES) missing.push("amenities");
  return missing;
}

/**
 * Last step of the form, after photos have uploaded: confirms every required
 * part is really there and, for a new listing, puts it live.
 */
export async function finishListing(
  propertyId: string,
  publish: boolean,
): Promise<ActionResult & { missing?: ListingRequirement[] }> {
  if (!isSupabaseConfigured()) return NOT_CONFIGURED;

  const { supabase, error: ownershipError } = await requireOwnership(propertyId);
  if (ownershipError) return { ok: false, error: ownershipError };

  const missing = await missingRequirements(supabase, propertyId);
  if (missing.length > 0) return { ok: false, error: "incomplete", missing };

  if (publish) {
    const { error } = await supabase
      .from("properties")
      .update({ is_published: true, updated_at: new Date().toISOString() })
      .eq("id", propertyId);
    if (error) return { ok: false, error: error.message };
    await emailFirstPublish(supabase, propertyId);
  }

  revalidatePath("/dashboard/properties");
  revalidatePath("/search");
  updateTag(LISTINGS_CACHE_TAG);
  return { ok: true };
}

/** English draft of the host's Korean description, for the editor to fill in. */
export async function translateDescription(
  text: string,
): Promise<{ text: string | null }> {
  const parsed = z.string().trim().min(1).max(5000).safeParse(text);
  if (!parsed.success) return { text: null };

  // Signed-in hosts only — translation is billed per character.
  const profile = await getCurrentProfile();
  if (profile?.role !== "owner" && profile?.role !== "admin") return { text: null };

  return { text: await translateKoToEn(parsed.data) };
}

// ---------------------------------------------------------------------------
// Publish state
// ---------------------------------------------------------------------------

export async function setPublished(
  propertyId: string,
  isPublished: boolean,
): Promise<ActionResult> {
  if (!isSupabaseConfigured()) return NOT_CONFIGURED;

  const { supabase, error: ownershipError } = await requireOwnership(propertyId);
  if (ownershipError) return { ok: false, error: ownershipError };

  // Hosts can only put a complete listing live. The operator's house account
  // holds imported listings that predate these rules, so it is exempt.
  if (isPublished && (await getCurrentProfile())?.role !== "admin") {
    const missing = await missingRequirements(supabase, propertyId);
    if (missing.length > 0) return { ok: false, error: "incomplete" };
  }

  const { error } = await supabase
    .from("properties")
    .update({ is_published: isPublished, updated_at: new Date().toISOString() })
    .eq("id", propertyId);

  if (error) return { ok: false, error: error.message };
  if (isPublished) await emailFirstPublish(supabase, propertyId);

  revalidatePath("/dashboard/properties");
  revalidatePath("/search");
  updateTag(LISTINGS_CACHE_TAG);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Deleting and resuming
// ---------------------------------------------------------------------------

/**
 * The host stops running this place. It leaves the site and their dashboard,
 * but the record stays so the operator can hand it to whoever takes over.
 */
export async function archiveProperty(propertyId: string): Promise<ActionResult> {
  if (!isSupabaseConfigured()) return NOT_CONFIGURED;

  const { supabase, error: ownershipError } = await requireOwnership(propertyId);
  if (ownershipError) return { ok: false, error: ownershipError };

  const now = new Date().toISOString();
  const { error } = await supabase
    .from("properties")
    // Cleared so whoever takes the place over gets their own "it's live" email.
    .update({ is_published: false, archived_at: now, first_published_at: null, updated_at: now })
    .eq("id", propertyId);
  if (error) return { ok: false, error: error.message };
  await emailHost(supabase, propertyId, "deleted");

  revalidatePath("/dashboard/properties");
  revalidatePath("/search");
  updateTag(LISTINGS_CACHE_TAG);
  return { ok: true };
}

/**
 * Admin only (checked inside the database function): give a deleted listing
 * to the host with this account email. It comes back unpublished.
 */
export async function resumeProperty(
  propertyId: string,
  ownerEmail: string,
): Promise<{ ok: boolean; error?: "no_such_account" | "failed" }> {
  if (!isSupabaseConfigured()) return { ok: false, error: "failed" };

  const parsed = z
    .object({ propertyId: z.string().uuid(), ownerEmail: z.string().trim().email() })
    .safeParse({ propertyId, ownerEmail });
  if (!parsed.success) return { ok: false, error: "no_such_account" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("resume_archived_property", {
    p_property_id: parsed.data.propertyId,
    p_owner_email: parsed.data.ownerEmail,
  });
  if (error) {
    if (error.message.includes("no_such_account")) return { ok: false, error: "no_such_account" };
    console.error("resumeProperty failed", error);
    return { ok: false, error: "failed" };
  }

  revalidatePath("/dashboard/host-listings");
  updateTag(LISTINGS_CACHE_TAG);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Photos
// ---------------------------------------------------------------------------

/** Records an already-uploaded storage object against the property. */
export async function addPropertyImage(
  propertyId: string,
  storagePath: string,
): Promise<ActionResult & { imageId?: string }> {
  if (!isSupabaseConfigured()) return NOT_CONFIGURED;

  const { supabase, error: ownershipError } = await requireOwnership(propertyId);
  if (ownershipError) return { ok: false, error: ownershipError };

  // Reject paths outside this property's folder — the storage policy enforces
  // the same rule, but a mismatched row would still be confusing.
  if (!storagePath.startsWith(`${propertyId}/`)) {
    return { ok: false, error: "Invalid upload path." };
  }

  const { count } = await supabase
    .from("property_images")
    .select("id", { count: "exact", head: true })
    .eq("property_id", propertyId);

  const { data, error } = await supabase
    .from("property_images")
    .insert({
      property_id: propertyId,
      storage_path: storagePath,
      sort_order: count ?? 0,
      is_cover: (count ?? 0) === 0, // first photo becomes the cover
    })
    .select("id")
    .single();

  if (error) return { ok: false, error: error.message };

  revalidatePath(`/dashboard/properties/${propertyId}`);
  // Search results are cached; show this edit there right away.
  updateTag(LISTINGS_CACHE_TAG);
  return { ok: true, imageId: data.id as string };
}

export async function setCoverImage(
  propertyId: string,
  imageId: string,
): Promise<ActionResult> {
  if (!isSupabaseConfigured()) return NOT_CONFIGURED;

  const { supabase, error: ownershipError } = await requireOwnership(propertyId);
  if (ownershipError) return { ok: false, error: ownershipError };

  // A partial unique index allows only one cover per property, so clear first.
  const { error: clearError } = await supabase
    .from("property_images")
    .update({ is_cover: false })
    .eq("property_id", propertyId)
    .eq("is_cover", true);
  if (clearError) return { ok: false, error: clearError.message };

  const { error } = await supabase
    .from("property_images")
    .update({ is_cover: true })
    .eq("id", imageId)
    .eq("property_id", propertyId);

  if (error) return { ok: false, error: error.message };

  revalidatePath(`/dashboard/properties/${propertyId}`);
  // Search results are cached; show this edit there right away.
  updateTag(LISTINGS_CACHE_TAG);
  return { ok: true };
}

export async function deletePropertyImage(
  propertyId: string,
  imageId: string,
): Promise<ActionResult> {
  if (!isSupabaseConfigured()) return NOT_CONFIGURED;

  const { supabase, error: ownershipError } = await requireOwnership(propertyId);
  if (ownershipError) return { ok: false, error: ownershipError };

  const { data: image } = await supabase
    .from("property_images")
    .select("storage_path")
    .eq("id", imageId)
    .eq("property_id", propertyId)
    .maybeSingle();

  if (!image) return { ok: false, error: "Photo not found." };

  const { error } = await supabase
    .from("property_images")
    .delete()
    .eq("id", imageId)
    .eq("property_id", propertyId);
  if (error) return { ok: false, error: error.message };

  // Best-effort: an orphaned object is harmless, a dangling row is not.
  await supabase.storage.from("property-images").remove([image.storage_path]);

  revalidatePath(`/dashboard/properties/${propertyId}`);
  // Search results are cached; show this edit there right away.
  updateTag(LISTINGS_CACHE_TAG);
  return { ok: true };
}
