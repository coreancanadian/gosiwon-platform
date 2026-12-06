import { getTranslations, setRequestLocale } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { getAmenities } from "@/lib/data/queries";
import { PropertyEditor } from "@/components/dashboard/PropertyEditor";

/**
 * Where a new host lands straight from the confirmation email: the full
 * listing form, nothing saved until they press "Register".
 */
export default async function NewPropertyPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const [t, amenities] = await Promise.all([getTranslations("Dashboard"), getAmenities()]);

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <Link
          href="/dashboard/properties"
          className="inline-flex items-center gap-1.5 text-sm text-ink-500 transition hover:text-ink-800"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          {t("myProperties")}
        </Link>
      </div>
      <h1 className="mb-4 text-2xl font-bold tracking-tight text-ink-900">
        {t("addProperty")}
      </h1>
      <PropertyEditor property={null} amenities={amenities} selectedAmenityIds={[]} />
    </div>
  );
}
