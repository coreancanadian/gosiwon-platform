import type { PropertyType } from "@/lib/types/database";

/**
 * What a listing needs before a host can register it. Shared by the editor
 * (to point at what's missing) and the server actions (to enforce it).
 */
export const MIN_AMENITIES = 5;

export const LISTING_REQUIREMENTS = [
  "name",
  "address",
  "type",
  "description",
  "photos",
  "rooms",
  "amenities",
] as const;

export type ListingRequirement = (typeof LISTING_REQUIREMENTS)[number];

export const PROPERTY_TYPES: PropertyType[] = [
  "gosiwon",
  "oneroomtel",
  "share_house",
  "coliving",
  "one_room",
  "officetel",
  "dormitory",
];
