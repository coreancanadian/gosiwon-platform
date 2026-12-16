import { getTranslations, setRequestLocale } from "next-intl/server";
import { ArrowRight, Mail, Phone, UserRound } from "lucide-react";
import { Link, redirect } from "@/i18n/navigation";
import { getCurrentProfile } from "@/lib/auth";
import { getHostListings, type HostListing } from "@/lib/data/admin";
import { ResumeListing } from "@/components/dashboard/ResumeListing";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { displayAddress, displayName } from "@/lib/localize";

/** Admin-only: every listing a real host has registered, claimed or new. */
export default async function HostListingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ view?: string }>;
}) {
  const [{ locale }, { view }] = await Promise.all([params, searchParams]);
  const showArchived = view === "deleted";
  setRequestLocale(locale);

  if (!isSupabaseConfigured()) return null;

  const profile = await getCurrentProfile();
  if (profile?.role !== "admin") {
    redirect({ href: "/dashboard", locale });
    return null;
  }

  const [t, tEnum, report] = await Promise.all([
    getTranslations("HostListings"),
    getTranslations("Enums"),
    getHostListings(),
  ]);

  const dateFmt = new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : "en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "Asia/Seoul",
  });
  const date = (iso: string) => dateFmt.format(new Date(iso));

  if (!report) {
    return (
      <p className="rounded-[var(--radius-card)] border border-ink-200 bg-ink-50 px-6 py-12 text-center text-sm text-ink-500">
        {t("loadFailed")}
      </p>
    );
  }

  const { listings, archived, pendingClaims } = report;
  const shown = showArchived ? archived : listings;
  const claimed = listings.filter((l) => l.source === "claimed").length;

  // One card for both lists; a deleted listing adds the hand-over form.
  const card = (listing: HostListing) => {
            const name = displayName(listing, locale);
            return (
              <article
                key={listing.id}
                className="rounded-[var(--radius-card)] border border-ink-200 p-5"
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  {/* Drafts aren't public, so there's no page to open yet. */}
                  {listing.isPublished ? (
                    <Link
                      href={`/property/${listing.slug}`}
                      className="min-w-0 font-semibold text-brand-700 hover:underline"
                    >
                      {name}
                    </Link>
                  ) : (
                    <span className="min-w-0 font-semibold text-ink-900">{name}</span>
                  )}
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                      listing.source === "claimed"
                        ? "bg-violet-50 text-violet-700"
                        : "bg-sky-50 text-sky-700"
                    }`}
                  >
                    {listing.source === "claimed" ? t("sourceClaimed") : t("sourceCreated")}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                      listing.archivedAt
                        ? "bg-red-50 text-red-700"
                        : listing.isPublished
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-ink-100 text-ink-600"
                    }`}
                  >
                    {listing.archivedAt
                      ? t("archivedOn", { date: date(listing.archivedAt) })
                      : listing.isPublished
                        ? t("published")
                        : t("draft")}
                  </span>
                </div>

                <p className="mt-1.5 text-sm text-ink-500">
                  {tEnum(`propertyType.${listing.property_type}`)} ·{" "}
                  {displayAddress(listing, locale)}
                </p>

                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-ink-700">
                  <span className="flex items-center gap-1.5">
                    <UserRound className="h-4 w-4 text-ink-400" aria-hidden />
                    {listing.owner.name || t("noName")}
                  </span>
                  {listing.owner.email ? (
                    <a
                      href={`mailto:${listing.owner.email}`}
                      className="flex min-w-0 items-center gap-1.5 break-all hover:text-brand-700"
                    >
                      <Mail className="h-4 w-4 shrink-0 text-ink-400" aria-hidden />
                      {listing.owner.email}
                    </a>
                  ) : null}
                  {listing.owner.phone ? (
                    <a
                      href={`tel:${listing.owner.phone}`}
                      className="flex items-center gap-1.5 hover:text-brand-700"
                    >
                      <Phone className="h-4 w-4 text-ink-400" aria-hidden />
                      {listing.owner.phone}
                    </a>
                  ) : null}
                </div>

                <p className="mt-3 text-xs text-ink-500 tabular-nums">
                  {t("registeredOn", { date: date(listing.registeredAt) })} ·{" "}
                  {t("updatedOn", { date: date(listing.updatedAt) })} ·{" "}
                  {t("rooms", { count: listing.rooms })} ·{" "}
                  {t("inquiries", { count: listing.inquiries })}
                </p>
                {listing.archivedAt ? <ResumeListing propertyId={listing.id} /> : null}
              </article>
            );
  };

  return (
    <div>
      <h2 className="text-lg font-semibold tracking-tight text-ink-900">{t("title")}</h2>
      <p className="mt-1 text-sm text-ink-500">
        {showArchived ? t("archivedHint") : t("subtitle")}
      </p>

      {pendingClaims > 0 ? (
        <Link
          href="/dashboard/claims"
          className="mt-4 flex items-center justify-between gap-3 rounded-[var(--radius-card)] border border-brand-200 bg-brand-50 px-4 py-3 text-sm font-medium text-brand-700 transition hover:bg-brand-100/60"
        >
          {t("pendingClaims", { count: pendingClaims })}
          <ArrowRight className="h-4 w-4 shrink-0" aria-hidden />
        </Link>
      ) : null}

      <nav aria-label={t("title")} className="mt-5 flex flex-wrap gap-2">
        {[
          { href: "/dashboard/host-listings", label: t("tabActive"), count: listings.length, on: !showArchived },
          {
            href: "/dashboard/host-listings?view=deleted",
            label: t("tabDeleted"),
            count: archived.length,
            on: showArchived,
          },
        ].map((tab) => (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={tab.on ? "page" : undefined}
            className={`rounded-full border px-4 py-2 text-sm font-medium transition ${
              tab.on
                ? "border-brand-500 bg-brand-500 text-white"
                : "border-ink-200 text-ink-700 hover:bg-ink-100"
            }`}
          >
            {tab.label} <span className="tabular-nums">{tab.count}</span>
          </Link>
        ))}
      </nav>

      {!showArchived && listings.length > 0 ? (
        <p className="mt-4 text-sm font-medium text-ink-700">
          {t("summary", {
            total: listings.length,
            claimed,
            created: listings.length - claimed,
          })}
        </p>
      ) : null}

      <div className="mt-4 space-y-3">
        {shown.length === 0 ? (
          <p className="rounded-[var(--radius-card)] border border-ink-200 bg-ink-50 px-6 py-12 text-center text-sm text-ink-500">
            {showArchived ? t("archivedEmpty") : t("empty")}
          </p>
        ) : (
          shown.map(card)
        )}
      </div>
    </div>
  );
}
