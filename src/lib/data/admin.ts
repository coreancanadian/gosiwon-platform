import "server-only";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentProfile } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import type { AdminPlatformStats, PropertyType } from "@/lib/types/database";

/**
 * Operator dashboard numbers. Null when the call fails, which in practice
 * means migration 0012 hasn't been run yet (or the caller isn't an admin);
 * the page shows a setup note instead of crashing.
 */
export async function getAdminPlatformStats(): Promise<AdminPlatformStats | null> {
  if (!isSupabaseConfigured()) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_platform_stats");
  if (error || !data) return null;
  return data as AdminPlatformStats;
}

export interface HostListing {
  id: string;
  slug: string;
  name_ko: string;
  name_en: string | null;
  address_ko: string;
  address_en: string | null;
  property_type: PropertyType;
  isPublished: boolean;
  /** "claimed": an imported listing a host proved they run. "created": new. */
  source: "claimed" | "created";
  /** When it became the host's: claim approval, or creation. */
  registeredAt: string;
  updatedAt: string;
  /** When the host deleted it; null while it's active. */
  archivedAt: string | null;
  rooms: number;
  inquiries: number;
  owner: { name: string | null; email: string | null; phone: string | null };
}

export interface HostListingsReport {
  listings: HostListing[];
  /** Deleted by their host, kept so a new host can take over. */
  archived: HostListing[];
  pendingClaims: number;
}

type ListingRow = {
  id: string;
  slug: string;
  name_ko: string;
  name_en: string | null;
  address_ko: string;
  address_en: string | null;
  property_type: PropertyType;
  is_published: boolean;
  external_id: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  owner_id: string;
  rooms: { count: number }[];
  inquiries: { count: number }[];
};

/**
 * Every listing a real host owns, claimed or newly created, drafts included.
 *
 * Uses the service-role client because RLS hides other people's drafts and
 * account emails even from the admin. That makes the role check below the
 * only gate, so it runs first and returns nothing for anyone else.
 * Null on failure, so the page can show a note instead of crashing.
 */
export async function getHostListings(): Promise<HostListingsReport | null> {
  if (!isSupabaseConfigured()) return null;
  const profile = await getCurrentProfile();
  if (profile?.role !== "admin") return null;

  try {
    const admin = createAdminClient();

    const { data: admins, error: adminsError } = await admin
      .from("profiles")
      .select("id")
      .eq("role", "admin");
    if (adminsError) throw adminsError;
    const adminIds = (admins ?? []).map((a) => a.id);

    const columns =
      "id, slug, name_ko, name_en, address_ko, address_en, property_type, is_published, external_id, created_at, updated_at, archived_at, owner_id, rooms (count), inquiries (count)" as const;
    let query = admin.from("properties").select(columns).is("archived_at", null);
    if (adminIds.length > 0) query = query.not("owner_id", "in", `(${adminIds.join(",")})`);

    const [
      { data, error },
      { data: archivedData, error: archivedError },
      { count: pendingClaims, error: pendingError },
    ] = await Promise.all([
      query,
      admin.from("properties").select(columns).not("archived_at", "is", null),
      admin
        .from("property_claims")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending"),
    ]);
    if (error) throw error;
    if (archivedError) throw archivedError;
    if (pendingError) throw pendingError;
    const rows = [...(data ?? []), ...(archivedData ?? [])] as unknown as ListingRow[];

    const ownerIds = [...new Set(rows.map((r) => r.owner_id))];
    const [{ data: claims, error: claimsError }, { data: owners, error: ownersError }, emails] =
      await Promise.all([
        admin
          .from("property_claims")
          .select("property_id, claimant_id, reviewed_at")
          .eq("status", "approved")
          .in("property_id", rows.map((r) => r.id)),
        admin.from("profiles").select("id, full_name, phone").in("id", ownerIds),
        Promise.all(
          ownerIds.map(async (id) => {
            const { data: auth } = await admin.auth.admin.getUserById(id);
            return [id, auth?.user?.email ?? null] as const;
          }),
        ),
      ]);
    if (claimsError) throw claimsError;
    if (ownersError) throw ownersError;

    // Keyed by host too: a listing can change hands, and only the current
    // host's approval says when they took it over.
    const approvedAt = new Map(
      (claims ?? []).map((c) => [`${c.property_id}:${c.claimant_id}`, c.reviewed_at]),
    );
    const ownerById = new Map((owners ?? []).map((o) => [o.id, o]));
    const emailById = new Map(emails);

    const listings = rows.map((r): HostListing => {
      const claimedAt = approvedAt.get(`${r.id}:${r.owner_id}`);
      const owner = ownerById.get(r.owner_id);
      return {
        id: r.id,
        slug: r.slug,
        name_ko: r.name_ko,
        name_en: r.name_en,
        address_ko: r.address_ko,
        address_en: r.address_en,
        property_type: r.property_type,
        isPublished: r.is_published,
        // Imported rows carry an external id; an approved claim says so too.
        source: claimedAt !== undefined || r.external_id ? "claimed" : "created",
        registeredAt: claimedAt ?? r.created_at,
        updatedAt: r.updated_at,
        archivedAt: r.archived_at,
        rooms: r.rooms[0]?.count ?? 0,
        inquiries: r.inquiries[0]?.count ?? 0,
        owner: {
          name: owner?.full_name ?? null,
          email: emailById.get(r.owner_id) ?? null,
          phone: owner?.phone ?? null,
        },
      };
    });

    return {
      listings: listings
        .filter((l) => !l.archivedAt)
        .sort((a, b) => b.registeredAt.localeCompare(a.registeredAt)),
      archived: listings
        .filter((l) => l.archivedAt)
        .sort((a, b) => (b.archivedAt ?? "").localeCompare(a.archivedAt ?? "")),
      pendingClaims: pendingClaims ?? 0,
    };
  } catch (error) {
    console.error("Failed to load host listings", error);
    return null;
  }
}
