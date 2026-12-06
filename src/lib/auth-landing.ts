import type { SupabaseClient } from "@supabase/supabase-js";

export const NEW_LISTING_PATH = "/dashboard/properties/new";

/**
 * Where someone goes right after confirming their email or signing in, when
 * nothing more specific was asked for. A host with no listing yet goes
 * straight to the listing form; everyone else goes home.
 *
 * Returns an unprefixed path (next-intl adds /en where needed) unless
 * `withLocale` is set, for redirects that bypass next-intl (route handlers).
 */
export async function landingPathFor(
  supabase: SupabaseClient,
  { withLocale = false }: { withLocale?: boolean } = {},
): Promise<string> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return "/";

  const prefix = withLocale && user.user_metadata?.locale === "en" ? "/en" : "";

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  if (profile?.role !== "owner") return prefix || "/";

  const { count } = await supabase
    .from("properties")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", user.id);
  return `${prefix}${(count ?? 0) > 0 ? "/dashboard" : NEW_LISTING_PATH}`;
}
