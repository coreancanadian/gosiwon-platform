"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { Check, Loader2, Plus, Star, Trash2, Upload } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  addPropertyImage,
  deletePropertyImage,
  finishListing,
  saveListing,
  setCoverImage,
  translateDescription,
} from "@/lib/actions/properties";
import { AMENITY_CATEGORY_ORDER } from "@/lib/data/seed-amenities";
import {
  MIN_AMENITIES,
  PROPERTY_TYPES,
  type ListingRequirement,
} from "@/lib/listing-rules";
import { romanizeAddress, romanizeName } from "@/lib/localize";
import { publicImageUrl } from "@/lib/storage";
import { AddressSearch, type VerifiedAddress } from "./AddressSearch";
import type {
  Amenity,
  GenderPolicy,
  PropertyType,
  PropertyWithRelations,
} from "@/lib/types/database";

const INPUT =
  "w-full rounded-xl border px-3.5 py-2.5 text-sm text-ink-800 transition focus:border-brand-400 focus:ring-2 focus:ring-brand-500/20 focus:outline-none";
const LABEL = "mb-1.5 block text-sm font-medium text-ink-700";
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

const inputClass = (invalid = false) =>
  `${INPUT} ${invalid ? "border-brand-500 bg-brand-50/40" : "border-ink-200"}`;

type RoomDraft = {
  key: string;
  id: string | null;
  name: string;
  monthly_rent: string;
  /** Optional — blank means no deposit. */
  deposit: string;
  room_count: string;
};

type PhotoDraft = {
  key: string;
  /** Set once the photo is saved (existing photos, or after upload). */
  id: string | null;
  path: string | null;
  /** A picked file still waiting to upload. */
  file: File | null;
  preview: string;
};

const newKey = () => crypto.randomUUID();

function RequiredMark() {
  return (
    <span className="ml-0.5 text-brand-600" aria-hidden>
      *
    </span>
  );
}

function FieldError({ show, children }: { show: boolean; children: React.ReactNode }) {
  if (!show) return null;
  return (
    <p role="alert" className="mt-1.5 text-sm text-brand-600">
      {children}
    </p>
  );
}

function Section({
  id,
  title,
  required,
  invalid,
  children,
}: {
  id: string;
  title: string;
  required?: boolean;
  invalid?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      className={`scroll-mt-24 rounded-[var(--radius-card)] border p-5 ${
        invalid ? "border-brand-400" : "border-ink-200"
      }`}
    >
      <h2 className="text-lg font-semibold tracking-tight text-ink-900">
        {title}
        {required ? <RequiredMark /> : null}
      </h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** "A" for the first room, "B" for the second… — a sensible default name. */
function roomLetter(i: number) {
  return `ROOM ${String.fromCharCode(65 + (i % 26))}`;
}

// ---------------------------------------------------------------------------

/**
 * The whole listing form — new or existing — saved with one button. A host
 * can't register (or save) until every required part is filled in; English
 * fields fill themselves from the Korean ones until the host edits them.
 */
export function PropertyEditor({
  property,
  amenities,
  selectedAmenityIds,
  highlightMissing = false,
}: {
  /** Null for a brand-new listing. */
  property: PropertyWithRelations | null;
  amenities: Amenity[];
  selectedAmenityIds: string[];
  /** Show what's missing straight away (sent here by a failed publish). */
  highlightMissing?: boolean;
}) {
  const t = useTranslations("Dashboard");
  const tEnum = useTranslations("Enums");
  const router = useRouter();
  const isNew = property === null;

  // --- details ------------------------------------------------------------
  const [form, setForm] = useState({
    name_ko: property?.name_ko ?? "",
    name_en: property?.name_en ?? "",
    address_ko: property?.address_ko ?? "",
    address_en: property?.address_en ?? "",
    address_detail: property?.address_detail ?? "",
    // Filled from the address search; sent so the server can mark it verified.
    road_address: property?.road_address ?? null,
    jibun_address: property?.jibun_address ?? null,
    property_type: (property?.property_type ?? "") as PropertyType | "",
    gender: (property?.gender ?? "any") as GenderPolicy,
    age_min: property?.age_min?.toString() ?? "",
    age_max: property?.age_max?.toString() ?? "",
    floors_total: property?.floors_total?.toString() ?? "",
    floors_used: property?.floors_used ?? "",
    languages: property?.languages.join(", ") ?? "",
    description_ko: property?.description_ko ?? "",
    description_en: property?.description_en ?? "",
  });
  const set = (key: keyof typeof form) => (value: string) =>
    setForm((f) => ({ ...f, [key]: value }));

  // English boxes follow the Korean ones until the host types in them. An
  // English value that doesn't match what we'd generate was written by hand.
  const [auto, setAuto] = useState(() => ({
    name: !property?.name_en || property.name_en === romanizeName(property.name_ko),
    description: !property?.description_en,
  }));

  function onKoreanName(v: string) {
    setForm((f) => ({ ...f, name_ko: v, name_en: auto.name ? romanizeName(v) : f.name_en }));
  }
  /** An address picked from the official search, with its English form. */
  function onAddressSelected(a: VerifiedAddress) {
    setForm((f) => ({
      ...f,
      address_ko: a.address,
      address_en: a.addressEnglish || romanizeAddress(a.address),
      road_address: a.roadAddress,
      jibun_address: a.jibunAddress,
    }));
    // Next step is the unit: 동 / 호수.
    setTimeout(() => document.getElementById("address_detail")?.focus(), 50);
  }
  function onEnglish(field: "name" | "description", v: string) {
    setForm((f) => ({ ...f, [`${field}_en`]: v }));
    // Clearing the box hands it back to the automatic fill.
    setAuto((a) => ({ ...a, [field]: v.trim() === "" }));
  }

  // The description is translated, not romanized, so it goes to the server —
  // once the host pauses typing.
  const [translating, setTranslating] = useState(false);
  const latestKo = useRef(form.description_ko);
  useEffect(() => {
    latestKo.current = form.description_ko;
    if (!auto.description) return;
    const text = form.description_ko.trim();
    if (!text) return;
    const timer = setTimeout(async () => {
      setTranslating(true);
      const { text: english } = await translateDescription(text);
      setTranslating(false);
      // Drop a stale answer if the Korean changed while it was in flight.
      if (english && latestKo.current.trim() === text) {
        setForm((f) => ({ ...f, description_en: english }));
      }
    }, 1200);
    return () => clearTimeout(timer);
  }, [form.description_ko, auto.description]);

  // --- rooms --------------------------------------------------------------
  const [rooms, setRooms] = useState<RoomDraft[]>(() => {
    const existing = [...(property?.rooms ?? [])]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((r) => ({
        key: r.id,
        id: r.id,
        name: r.name,
        monthly_rent: r.monthly_rent.toString(),
        deposit: r.deposit > 0 ? r.deposit.toString() : "",
        room_count: (r.room_count ?? 1).toString(),
      }));
    return existing.length > 0
      ? existing
      : [{ key: newKey(), id: null, name: roomLetter(0), monthly_rent: "", deposit: "", room_count: "1" }];
  });
  const updateRoom = (key: string, patch: Partial<RoomDraft>) =>
    setRooms((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const addRoom = () =>
    setRooms((rs) => [
      ...rs,
      { key: newKey(), id: null, name: roomLetter(rs.length), monthly_rent: "", deposit: "", room_count: "1" },
    ]);
  const removeRoom = (key: string) => setRooms((rs) => rs.filter((r) => r.key !== key));

  // --- photos -------------------------------------------------------------
  const [photos, setPhotos] = useState<PhotoDraft[]>(() =>
    [...(property?.property_images ?? [])]
      .sort((a, b) => Number(b.is_cover) - Number(a.is_cover) || a.sort_order - b.sort_order)
      .map((img) => ({
        key: img.id,
        id: img.id,
        path: img.storage_path,
        file: null,
        preview: publicImageUrl(img.storage_path),
      })),
  );
  const [coverKey, setCoverKey] = useState<string | null>(photos[0]?.key ?? null);
  const [removedPhotoIds, setRemovedPhotoIds] = useState<string[]>([]);
  const [photoError, setPhotoError] = useState<string | null>(null);

  function onPickPhotos(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    setPhotoError(null);
    const ok = files.filter((f) => f.type.startsWith("image/") && f.size <= MAX_PHOTO_BYTES);
    if (ok.length < files.length) setPhotoError(t("photoTooLarge"));
    const drafts = ok.map((file) => ({
      key: newKey(),
      id: null,
      path: null,
      file,
      preview: URL.createObjectURL(file),
    }));
    setPhotos((ps) => [...ps, ...drafts]);
    if (!coverKey && drafts[0]) setCoverKey(drafts[0].key);
  }

  function removePhoto(photo: PhotoDraft) {
    const rest = photos.filter((p) => p.key !== photo.key);
    setPhotos(rest);
    if (photo.id) setRemovedPhotoIds((ids) => [...ids, photo.id!]);
    if (coverKey === photo.key) setCoverKey(rest[0]?.key ?? null);
  }

  // --- amenities ----------------------------------------------------------
  const [selected, setSelected] = useState(new Set(selectedAmenityIds));
  function toggleAmenity(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // --- validation ---------------------------------------------------------
  const roomInvalid = (r: RoomDraft) => ({
    name: !r.name.trim(),
    rent: !(Number(r.monthly_rent) > 0),
    deposit:
      r.deposit.trim() !== "" &&
      !(Number.isInteger(Number(r.deposit)) && Number(r.deposit) >= 0),
    count: !(Number.isInteger(Number(r.room_count)) && Number(r.room_count) >= 1),
  });
  const missing: Record<ListingRequirement, boolean> = {
    name: !form.name_ko.trim(),
    address: !form.address_ko.trim(),
    type: !form.property_type,
    description: !form.description_ko.trim(),
    photos: photos.length === 0,
    rooms:
      rooms.length === 0 ||
      rooms.some((r) => Object.values(roomInvalid(r)).some(Boolean)),
    amenities: selected.size < MIN_AMENITIES,
  };
  const [showErrors, setShowErrors] = useState(highlightMissing);
  const err = (k: ListingRequirement) => showErrors && missing[k];

  // --- submit -------------------------------------------------------------
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [submitError, setSubmitError] = useState<string | null>(null);
  // Remembered across a failed attempt so a retry updates, not duplicates.
  const propertyIdRef = useRef<string | null>(property?.id ?? null);

  const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v));

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);

    const firstMissing = (Object.keys(missing) as ListingRequirement[]).find((k) => missing[k]);
    if (firstMissing) {
      setShowErrors(true);
      setStatus("idle");
      document
        .getElementById(`section-${sectionOf(firstMissing)}`)
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }

    setStatus("saving");
    try {
      const saved = await saveListing({
        propertyId: propertyIdRef.current,
        name_ko: form.name_ko,
        name_en: form.name_en,
        address_ko: form.address_ko,
        address_en: form.address_en,
        address_detail: form.address_detail,
        road_address: form.road_address,
        jibun_address: form.jibun_address,
        property_type: form.property_type as PropertyType,
        gender: form.gender,
        age_min: numOrNull(form.age_min),
        age_max: numOrNull(form.age_max),
        floors_total: numOrNull(form.floors_total),
        floors_used: form.floors_used,
        languages: form.languages
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        description_ko: form.description_ko,
        description_en: form.description_en,
        rooms: rooms.map((r) => ({
          id: r.id,
          name: r.name,
          monthly_rent: Number(r.monthly_rent),
          deposit: r.deposit.trim() === "" ? 0 : Number(r.deposit),
          room_count: Number(r.room_count),
        })),
        amenityIds: [...selected],
      });
      if (saved.propertyId) propertyIdRef.current = saved.propertyId;
      if (!saved.ok || !saved.propertyId) throw new Error(saved.error);
      const propertyId = saved.propertyId;
      if (saved.roomIds) {
        const ids = saved.roomIds;
        setRooms((rs) => rs.map((r, i) => ({ ...r, id: ids[i] ?? r.id })));
      }

      // Photos: removals first, then uploads, then the cover.
      for (const id of removedPhotoIds) await deletePropertyImage(propertyId, id);
      setRemovedPhotoIds([]);

      const supabase = createClient();
      let coverId: string | null = null;
      for (const photo of photos) {
        let savedId = photo.id;
        if (photo.file) {
          const ext = photo.file.name.split(".").pop()?.toLowerCase() ?? "jpg";
          // Must sit under the listing's id — the storage policy and
          // addPropertyImage() both check that prefix.
          const path = `${propertyId}/${crypto.randomUUID()}.${ext}`;
          const { error: uploadError } = await supabase.storage
            .from("property-images")
            .upload(path, photo.file, { cacheControl: "3600", upsert: false });
          if (uploadError) throw new Error(uploadError.message);
          const added = await addPropertyImage(propertyId, path);
          if (!added.ok || !added.imageId) throw new Error(added.error);
          savedId = added.imageId;
          const uploaded = { ...photo, id: savedId, path, file: null };
          // Marked as saved right away, so a retry after a later failure
          // doesn't upload it twice.
          setPhotos((ps) => ps.map((p) => (p.key === photo.key ? uploaded : p)));
        }
        if (photo.key === coverKey) coverId = savedId;
      }
      if (coverId) await setCoverImage(propertyId, coverId);

      const finished = await finishListing(propertyId, isNew);
      if (!finished.ok) {
        if (finished.missing?.length) setShowErrors(true);
        throw new Error(finished.missing?.length ? t("fixErrors") : finished.error);
      }

      if (isNew) {
        router.replace("/dashboard/properties?registered=1");
        router.refresh();
        return;
      }
      setStatus("saved");
      router.refresh();
    } catch (error) {
      setStatus("error");
      setSubmitError(error instanceof Error && error.message ? error.message : t("saveFailed"));
    }
  }

  const saving = status === "saving";

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6">
      {isNew ? (
        <p className="rounded-[var(--radius-card)] bg-brand-50 px-4 py-3 text-sm text-brand-800">
          {t("newListingIntro")}
        </p>
      ) : null}

      {/* ---------------------------------------------------------------- */}
      <Section
        id="section-basic"
        title={t("basicInfo")}
        invalid={err("name") || err("address") || err("type") || err("description")}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="name_ko" className={LABEL}>
              {t("businessNameKo")}
              <RequiredMark />
            </label>
            <input
              id="name_ko"
              value={form.name_ko}
              onChange={(e) => onKoreanName(e.target.value)}
              placeholder={t("businessNamePlaceholder")}
              className={inputClass(err("name"))}
            />
            <FieldError show={err("name")}>{t("errName")}</FieldError>
          </div>
          <div>
            <label htmlFor="name_en" className={LABEL}>
              {t("businessNameEn")}
            </label>
            <input
              id="name_en"
              value={form.name_en}
              onChange={(e) => onEnglish("name", e.target.value)}
              className={inputClass()}
            />
          </div>

          <div>
            <label htmlFor="address_ko" className={LABEL}>
              {t("addressKo")}
              <RequiredMark />
            </label>
            <div className="flex gap-2">
              {/* Only the search can set this — no hand-typed addresses. */}
              <input
                id="address_ko"
                value={form.address_ko}
                readOnly
                placeholder={t("addressSearchPlaceholder")}
                className={`${inputClass(err("address"))} bg-ink-50`}
              />
              <AddressSearch
                onSelect={onAddressSelected}
                invalid={err("address")}
                label={form.address_ko ? t("addressSearchAgain") : t("addressSearch")}
              />
            </div>
            <FieldError show={err("address")}>{t("errAddress")}</FieldError>
          </div>
          <div>
            <label htmlFor="address_en" className={LABEL}>
              {t("addressEn")}
            </label>
            <input
              id="address_en"
              value={form.address_en}
              onChange={(e) => set("address_en")(e.target.value)}
              className={inputClass()}
            />
          </div>

          <div>
            <label htmlFor="address_detail" className={LABEL}>
              {t("addressDetail")}
            </label>
            <input
              id="address_detail"
              value={form.address_detail}
              onChange={(e) => set("address_detail")(e.target.value)}
              placeholder={t("addressDetailPlaceholder")}
              className={inputClass()}
            />
          </div>
          <div>
            <label htmlFor="property_type" className={LABEL}>
              {t("propertyTypeLabel")}
              <RequiredMark />
            </label>
            <select
              id="property_type"
              value={form.property_type}
              onChange={(e) => set("property_type")(e.target.value)}
              className={inputClass(err("type"))}
            >
              <option value="" disabled>
                {t("choose")}
              </option>
              {PROPERTY_TYPES.map((type) => (
                <option key={type} value={type}>
                  {tEnum(`propertyType.${type}`)}
                </option>
              ))}
            </select>
            <FieldError show={err("type")}>{t("errType")}</FieldError>
          </div>

          <div>
            <label htmlFor="gender" className={LABEL}>
              {t("genderLabel")}
            </label>
            <select
              id="gender"
              value={form.gender}
              onChange={(e) => set("gender")(e.target.value)}
              className={inputClass()}
            >
              {(["any", "male", "female"] as const).map((g) => (
                <option key={g} value={g}>
                  {tEnum(`gender.${g}`)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="languages" className={LABEL}>
              {t("languagesLabel")}
            </label>
            <input
              id="languages"
              value={form.languages}
              onChange={(e) => set("languages")(e.target.value)}
              placeholder="Korean, English, Chinese"
              className={inputClass()}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="age_min" className={LABEL}>
                {t("ageMin")}
              </label>
              <input
                id="age_min"
                type="number"
                min={0}
                max={120}
                value={form.age_min}
                onChange={(e) => set("age_min")(e.target.value)}
                className={inputClass()}
              />
            </div>
            <div>
              <label htmlFor="age_max" className={LABEL}>
                {t("ageMax")}
              </label>
              <input
                id="age_max"
                type="number"
                min={0}
                max={120}
                value={form.age_max}
                onChange={(e) => set("age_max")(e.target.value)}
                className={inputClass()}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="floors_total" className={LABEL}>
                {t("floorsTotal")}
              </label>
              <input
                id="floors_total"
                type="number"
                min={1}
                value={form.floors_total}
                onChange={(e) => set("floors_total")(e.target.value)}
                className={inputClass()}
              />
            </div>
            <div>
              <label htmlFor="floors_used" className={LABEL}>
                {t("floorsUsed")}
              </label>
              <input
                id="floors_used"
                value={form.floors_used}
                onChange={(e) => set("floors_used")(e.target.value)}
                placeholder="2~4F"
                className={inputClass()}
              />
            </div>
          </div>
        </div>

        <div className="mt-4 space-y-4">
          <div>
            <label htmlFor="description_ko" className={LABEL}>
              {t("descriptionKo")}
              <RequiredMark />
            </label>
            <textarea
              id="description_ko"
              rows={5}
              value={form.description_ko}
              onChange={(e) => set("description_ko")(e.target.value)}
              placeholder={t("descriptionPlaceholder")}
              className={`${inputClass(err("description"))} resize-y`}
            />
            <FieldError show={err("description")}>{t("errDescription")}</FieldError>
          </div>
          <div>
            <label htmlFor="description_en" className={LABEL}>
              {t("descriptionEn")}
              {translating ? (
                <span className="ml-2 inline-flex items-center gap-1 text-xs font-normal text-ink-400">
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                  {t("translating")}
                </span>
              ) : null}
            </label>
            <textarea
              id="description_en"
              rows={5}
              value={form.description_en}
              onChange={(e) => onEnglish("description", e.target.value)}
              className={`${inputClass()} resize-y`}
            />
          </div>
          <p className="text-xs text-ink-400">{t("autoFillHint")}</p>
        </div>
      </Section>

      {/* ---------------------------------------------------------------- */}
      <Section id="section-photos" title={t("photos")} required invalid={err("photos")}>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-ink-300 px-4 py-2.5 text-sm font-medium text-ink-700 transition hover:bg-ink-50">
          <Upload className="h-4 w-4" aria-hidden />
          {t("uploadPhotos")}
          <input
            type="file"
            accept="image/*"
            multiple
            onChange={onPickPhotos}
            disabled={saving}
            className="sr-only"
          />
        </label>
        <p className="mt-2 text-xs text-ink-400">{t("photosHint")}</p>
        {photoError ? <p className="mt-2 text-sm text-brand-600">{photoError}</p> : null}
        <FieldError show={err("photos")}>{t("errPhotos")}</FieldError>

        {photos.length > 0 ? (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {photos.map((photo) => {
              const isCover = photo.key === coverKey;
              return (
                <div
                  key={photo.key}
                  className="group relative aspect-[4/3] overflow-hidden rounded-xl bg-ink-100"
                >
                  <Image
                    src={photo.preview}
                    alt=""
                    fill
                    sizes="200px"
                    // Photos picked in this session preview from a local blob: URL.
                    unoptimized={photo.preview.startsWith("blob:")}
                    className="object-cover"
                  />
                  {isCover ? (
                    <span className="absolute top-2 left-2 rounded-full bg-brand-500 px-2 py-0.5 text-[11px] font-medium text-white">
                      <Star className="mr-1 inline h-3 w-3" aria-hidden />
                      {t("cover")}
                    </span>
                  ) : null}
                  <div className="absolute inset-x-0 bottom-0 flex gap-1 bg-black/50 p-1.5 sm:opacity-0 sm:transition sm:group-hover:opacity-100">
                    {!isCover ? (
                      <button
                        type="button"
                        onClick={() => setCoverKey(photo.key)}
                        className="flex-1 rounded bg-white/90 px-2 py-1 text-[11px] font-medium text-ink-800"
                      >
                        {t("setCover")}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => removePhoto(photo)}
                      aria-label={t("deletePhoto")}
                      className="ml-auto rounded bg-white/90 px-2 py-1 text-ink-800"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </Section>

      {/* ---------------------------------------------------------------- */}
      <Section
        id="section-rooms"
        title={t("roomsAndPricing")}
        required
        invalid={err("rooms")}
      >
        <div className="space-y-3">
          <div className="hidden grid-cols-[1.4fr_1.1fr_1.1fr_0.8fr_auto] gap-2 px-3 text-xs font-medium text-ink-500 sm:grid">
            <span>{t("roomName")}</span>
            <span>{t("monthlyRent")}</span>
            <span>{t("depositOptional")}</span>
            <span>{t("roomCount")}</span>
            <span className="w-9" />
          </div>
          {rooms.map((room) => {
            const bad = showErrors ? roomInvalid(room) : { name: false, rent: false, deposit: false, count: false };
            return (
              <div
                key={room.key}
                className="grid grid-cols-[1fr_1fr] gap-2 rounded-xl border border-ink-200 p-3 sm:grid-cols-[1.4fr_1.1fr_1.1fr_0.8fr_auto]"
              >
                <input
                  value={room.name}
                  onChange={(e) => updateRoom(room.key, { name: e.target.value })}
                  placeholder="ROOM A"
                  aria-label={t("roomName")}
                  className={`${inputClass(bad.name)} col-span-2 sm:col-span-1`}
                />
                <div className="relative">
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    value={room.monthly_rent}
                    onChange={(e) => updateRoom(room.key, { monthly_rent: e.target.value })}
                    placeholder="450000"
                    aria-label={t("monthlyRent")}
                    className={`${inputClass(bad.rent)} pr-8`}
                  />
                  <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-ink-400">
                    {t("won")}
                  </span>
                </div>
                <div className="relative">
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={room.deposit}
                    onChange={(e) => updateRoom(room.key, { deposit: e.target.value })}
                    placeholder={t("depositPlaceholder")}
                    aria-label={t("depositOptional")}
                    className={`${inputClass(bad.deposit)} pr-8`}
                  />
                  <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-ink-400">
                    {t("won")}
                  </span>
                </div>
                <div className="col-span-2 flex items-center gap-2 sm:col-span-1">
                  <div className="relative flex-1">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      step={1}
                      value={room.room_count}
                      onChange={(e) => updateRoom(room.key, { room_count: e.target.value })}
                      aria-label={t("roomCount")}
                      className={`${inputClass(bad.count)} pr-8`}
                    />
                    <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-ink-400">
                      {t("roomUnit")}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeRoom(room.key)}
                    disabled={rooms.length === 1}
                    aria-label={t("deleteRoom")}
                    className="rounded-lg border border-ink-200 p-2 text-ink-500 transition hover:bg-ink-50 disabled:opacity-30 sm:hidden"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => removeRoom(room.key)}
                  disabled={rooms.length === 1}
                  aria-label={t("deleteRoom")}
                  className="hidden rounded-lg border border-ink-200 p-2 text-ink-500 transition hover:bg-ink-50 disabled:opacity-30 sm:block"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
            );
          })}
          <FieldError show={err("rooms")}>{t("errRooms")}</FieldError>
          <button
            type="button"
            onClick={addRoom}
            className="inline-flex items-center gap-2 rounded-xl border border-ink-300 px-4 py-2.5 text-sm font-medium text-ink-700 transition hover:bg-ink-50"
          >
            <Plus className="h-4 w-4" aria-hidden />
            {t("addRoom")}
          </button>
        </div>
      </Section>

      {/* ---------------------------------------------------------------- */}
      <Section
        id="section-amenities"
        title={t("amenitiesSection")}
        required
        invalid={err("amenities")}
      >
        <p
          className={`mb-4 text-sm ${
            selected.size >= MIN_AMENITIES ? "text-emerald-700" : "text-ink-500"
          }`}
        >
          {t("amenitiesCount", { count: selected.size, min: MIN_AMENITIES })}
        </p>
        <div className="space-y-5">
          {AMENITY_CATEGORY_ORDER.map((category) => {
            const items = amenities.filter((a) => a.category === category);
            if (items.length === 0) return null;
            return (
              <div key={category}>
                <p className="text-sm font-semibold text-ink-800">
                  {tEnum(`amenityCategory.${category}`)}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {items.map((a) => {
                    const isOn = selected.has(a.id);
                    return (
                      <button
                        key={a.id}
                        type="button"
                        aria-pressed={isOn}
                        onClick={() => toggleAmenity(a.id)}
                        className={`rounded-full border px-3 py-1.5 text-sm transition ${
                          isOn
                            ? "border-brand-400 bg-brand-50 text-brand-800"
                            : "border-ink-200 text-ink-600 hover:border-ink-300"
                        }`}
                      >
                        {a.name_ko} / {a.name_en}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
        <FieldError show={err("amenities")}>
          {t("errAmenities", { min: MIN_AMENITIES })}
        </FieldError>
      </Section>

      {/* ---------------------------------------------------------------- */}
      <div className="sticky bottom-0 z-10 -mx-4 border-t border-ink-200 bg-white/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-[var(--radius-card)] sm:border">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={saving}
            className="flex items-center gap-2 rounded-xl bg-brand-500 px-6 py-3 text-sm font-semibold text-white transition hover:bg-brand-600 disabled:opacity-60"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            {saving ? t("savingListing") : isNew ? t("registerListing") : t("saveListing")}
          </button>
          {status === "saved" ? (
            <span className="flex items-center gap-1 text-sm text-emerald-700">
              <Check className="h-4 w-4" aria-hidden />
              {t("saved")}
            </span>
          ) : null}
          {showErrors && Object.values(missing).some(Boolean) ? (
            <span className="text-sm text-brand-600">{t("fixErrors")}</span>
          ) : null}
          {submitError && status === "error" ? (
            <span role="alert" className="text-sm text-brand-600">
              {submitError}
            </span>
          ) : null}
        </div>
      </div>
    </form>
  );
}

/** The form section a requirement lives in, for scrolling to it. */
function sectionOf(req: ListingRequirement) {
  if (req === "photos") return "photos";
  if (req === "rooms") return "rooms";
  if (req === "amenities") return "amenities";
  return "basic";
}
