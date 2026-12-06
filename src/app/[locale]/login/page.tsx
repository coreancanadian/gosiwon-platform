import { getTranslations, setRequestLocale } from "next-intl/server";
import { AuthForm } from "@/components/AuthForm";
import { DemoModeNotice } from "@/components/DemoModeNotice";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export default async function LoginPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ next?: string; error?: string; confirmed?: string }>;
}) {
  const [{ locale }, { next, error, confirmed }] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const t = await getTranslations("Auth");

  return (
    <div className="mx-auto max-w-md px-4 py-16 sm:px-6">
      <h1 className="text-2xl font-bold tracking-tight text-ink-900">
        {t("loginTitle")}
      </h1>

      <div className="mt-6 space-y-4">
        {isSupabaseConfigured() ? (
          <AuthForm
            mode="login"
            redirectTo={next ?? "/"}
            // The auth callback sends people here with ?error= when an
            // emailed link was expired, reused, or opened in another browser.
            initialError={error ? t("linkInvalid") : undefined}
            // The email link confirmed the address but was opened in another
            // browser, so there's no session here yet.
            notice={confirmed ? t("confirmedPleaseLogin") : undefined}
          />
        ) : (
          <DemoModeNotice />
        )}
      </div>
    </div>
  );
}
