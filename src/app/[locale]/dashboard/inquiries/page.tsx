import { getTranslations, setRequestLocale } from "next-intl/server";
import { CircleCheck, Hourglass, MessagesSquare } from "lucide-react";
import { Link } from "@/i18n/navigation";
import {
  getOwnerInquiryBoard,
  type InquiryStage,
  type OwnerInquiryItem,
} from "@/lib/data/inquiries";
import { InquiryCard } from "@/components/InquiryCard";
import type { Locale } from "@/i18n/routing";

const STAGES: { key: InquiryStage; icon: typeof Hourglass }[] = [
  { key: "waiting", icon: Hourglass },
  { key: "talking", icon: MessagesSquare },
  { key: "done", icon: CircleCheck },
];

const STAGE_LABEL = {
  waiting: "stageWaiting",
  talking: "stageTalking",
  done: "stageDone",
} as const;

const STAGE_HINT = {
  waiting: "stageWaitingHint",
  talking: "stageTalkingHint",
  done: "stageDoneHint",
} as const;

export default async function DashboardInquiriesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const [{ locale }, { tab }] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);

  const [t, tEnum, board] = await Promise.all([
    getTranslations("Dashboard"),
    getTranslations("Enums"),
    getOwnerInquiryBoard(),
  ]);

  const stage: InquiryStage =
    tab === "talking" || tab === "done" ? tab : "waiting";
  const counts = Object.fromEntries(
    STAGES.map(({ key }) => [key, board.filter((i) => i.stage === key).length]),
  ) as Record<InquiryStage, number>;
  const items = board.filter((i) => i.stage === stage);

  /** The chip on each card says where it stands, not just the raw status. */
  function badgeFor(item: OwnerInquiryItem) {
    if (item.stage === "waiting")
      return { label: t("stageWaiting"), className: "bg-amber-100 text-amber-800" };
    if (item.stage === "talking")
      return item.status === "accepted"
        ? { label: tEnum("inquiryStatus.accepted"), className: "bg-emerald-100 text-emerald-800" }
        : { label: t("stageTalking"), className: "bg-sky-100 text-sky-800" };
    if (item.movedIn)
      return { label: t("movedIn"), className: "bg-emerald-100 text-emerald-800" };
    return {
      label: tEnum(`inquiryStatus.${item.status}`),
      className: "bg-ink-200 text-ink-600",
    };
  }

  return (
    <div className="grid gap-6 md:grid-cols-[190px_1fr]">
      <nav
        aria-label={t("inquiries")}
        className="-mx-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:flex-col md:gap-1 md:px-0"
      >
        {STAGES.map(({ key, icon: Icon }) => {
          const active = key === stage;
          return (
            <Link
              key={key}
              href={key === "waiting" ? "/dashboard/inquiries" : `/dashboard/inquiries?tab=${key}`}
              aria-current={active ? "page" : undefined}
              className={`flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-2.5 text-sm transition ${
                active
                  ? "bg-brand-50 font-semibold text-brand-800"
                  : "text-ink-600 hover:bg-ink-50"
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden />
              <span className="flex-1">{t(STAGE_LABEL[key])}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-xs ${
                  key === "waiting" && counts.waiting > 0
                    ? "bg-brand-500 font-semibold text-white"
                    : "bg-ink-100 text-ink-500"
                }`}
              >
                {counts[key]}
              </span>
            </Link>
          );
        })}
      </nav>

      <div className="min-w-0 space-y-3">
        <p className="text-sm text-ink-500">{t(STAGE_HINT[stage])}</p>
        {items.length === 0 ? (
          <p className="rounded-[var(--radius-card)] border border-ink-200 bg-ink-50 px-6 py-12 text-center text-sm text-ink-500">
            {t("noInquiries")}
          </p>
        ) : (
          items.map((inquiry) => (
            <InquiryCard
              key={inquiry.id}
              inquiry={inquiry}
              href={`/inquiries/${inquiry.id}`}
              locale={locale as Locale}
              badge={badgeFor(inquiry)}
              activityAt={inquiry.lastActivityAt}
            />
          ))
        )}
      </div>
    </div>
  );
}
