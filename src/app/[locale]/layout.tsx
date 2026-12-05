import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { GoogleAnalytics } from "@next/third-parties/google";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { EmailVerifiedBanner } from "@/components/EmailVerifiedBanner";
import { HostPromo } from "@/components/HostPromo";
import "../globals.css";

const ADSENSE_CLIENT = "ca-pub-3437346121025016";

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Home" });

  return {
    title: { default: t("title"), template: `%s · ${t("title")}` },
    description: t("subtitle"),
  };
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();

  // Opts this subtree into static rendering.
  setRequestLocale(locale);

  return (
    <html lang={locale}>
      <head>
        {/* A plain tag rather than next/script: AdSense's site check reads the
            snippet from the page source, and rejects next/script's extra
            attribute. Production only, so local and preview pages never
            request ads. */}
        {process.env.VERCEL_ENV === "production" ? (
          <script
            async
            src={`https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_CLIENT}`}
            crossOrigin="anonymous"
          />
        ) : null}
      </head>
      <body className="flex min-h-screen flex-col">
        <NextIntlClientProvider>
          <HostPromo />
          <Suspense fallback={null}>
            <EmailVerifiedBanner />
          </Suspense>
          <Header />
          <main className="flex-1">{children}</main>
          <Footer />
        </NextIntlClientProvider>
        {/* Omitted entirely (not just skipped client-side) when unset, so
            local dev and preview deploys never send traffic to GA. */}
        {process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ? (
          <GoogleAnalytics gaId={process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID} />
        ) : null}
      </body>
    </html>
  );
}
