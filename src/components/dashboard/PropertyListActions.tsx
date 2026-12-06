"use client";

import { useTransition } from "react";
import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import { Link, useRouter } from "@/i18n/navigation";
import { setPublished } from "@/lib/actions/properties";
import { NEW_LISTING_PATH } from "@/lib/auth-landing";

export function PublishToggle({
  propertyId,
  isPublished,
}: {
  propertyId: string;
  isPublished: boolean;
}) {
  const t = useTranslations("Dashboard");
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function onToggle() {
    startTransition(async () => {
      const result = await setPublished(propertyId, !isPublished);
      // A listing missing required parts can't go live — open it with the
      // gaps marked instead.
      if (!result.ok && result.error === "incomplete") {
        router.push(`/dashboard/properties/${propertyId}?complete=1`);
        return;
      }
      router.refresh();
    });
  }

  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={pending}
      className={`rounded-full px-3 py-1 text-xs font-medium transition disabled:opacity-60 ${
        isPublished
          ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-200"
          : "bg-ink-200 text-ink-600 hover:bg-ink-300"
      }`}
    >
      {pending ? "…" : t(isPublished ? "published" : "draft")}
    </button>
  );
}

export function AddPropertyButton() {
  const t = useTranslations("Dashboard");
  return (
    <Link
      href={NEW_LISTING_PATH}
      className="inline-flex items-center gap-2 rounded-xl bg-brand-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-600"
    >
      <Plus className="h-4 w-4" aria-hidden />
      {t("addProperty")}
    </Link>
  );
}
