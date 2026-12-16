"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Loader2, RotateCcw } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import { resumeProperty } from "@/lib/actions/properties";

/** Admin: hand a deleted listing to the host who now runs the place. */
export function ResumeListing({ propertyId }: { propertyId: string }) {
  const t = useTranslations("HostListings");
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!window.confirm(t("resumeConfirm", { email: email.trim() }))) return;
    setError(null);
    startTransition(async () => {
      const result = await resumeProperty(propertyId, email);
      if (!result.ok) {
        setError(t(result.error === "no_such_account" ? "resumeNoAccount" : "resumeFailed"));
        return;
      }
      router.refresh();
    });
  }

  const inputId = `resume-${propertyId}`;
  return (
    <form onSubmit={onSubmit} className="mt-4 border-t border-ink-200 pt-4">
      <label htmlFor={inputId} className="block text-sm font-medium text-ink-700">
        {t("resumeLabel")}
      </label>
      <div className="mt-1.5 flex flex-wrap gap-2">
        <input
          id={inputId}
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="host@example.com"
          className="min-w-0 flex-1 rounded-xl border border-ink-200 px-3.5 py-2.5 text-sm text-ink-800 transition focus:border-brand-400 focus:ring-2 focus:ring-brand-500/20 focus:outline-none sm:max-w-xs"
        />
        <button
          type="submit"
          disabled={pending}
          className="inline-flex items-center gap-2 rounded-xl bg-brand-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-600 disabled:opacity-60"
        >
          {pending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <RotateCcw className="h-4 w-4" aria-hidden />
          )}
          {t("resume")}
        </button>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      ) : null}
    </form>
  );
}
