"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Loader2, Trash2 } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import { archiveProperty } from "@/lib/actions/properties";

/** For a host who no longer runs this place. The record itself is kept. */
export function DeleteListing({ propertyId, name }: { propertyId: string; name: string }) {
  const t = useTranslations("Dashboard");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);

  function onDelete() {
    if (!window.confirm(t("deleteListingConfirm", { name }))) return;
    setFailed(false);
    startTransition(async () => {
      const result = await archiveProperty(propertyId);
      if (!result.ok) {
        setFailed(true);
        return;
      }
      router.replace("/dashboard/properties?deleted=1");
      router.refresh();
    });
  }

  return (
    <section className="mt-10 rounded-[var(--radius-card)] border border-red-200 p-5">
      <h2 className="text-base font-semibold text-ink-900">{t("deleteListing")}</h2>
      <p className="mt-1 text-sm text-ink-600">{t("deleteListingHint")}</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onDelete}
          disabled={pending}
          className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700 disabled:opacity-60"
        >
          {pending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Trash2 className="h-4 w-4" aria-hidden />
          )}
          {t("deleteListing")}
        </button>
        {failed ? (
          <span role="alert" className="text-sm text-red-600">
            {t("deleteListingFailed")}
          </span>
        ) : null}
      </div>
    </section>
  );
}
