import { isLocale, messages } from "@freight/i18n";
import { PageLayout } from "@freight/ui";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";

export default async function Page() {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].web;

  return (
    <PageLayout title={t.dataLicenses}>
      <div className="flex flex-col gap-3">
        <p>{t.geographySource}</p>
        <a
          href="https://www.geonames.org/"
          className="underline underline-offset-2"
        >
          GeoNames
        </a>
        <a
          href="https://creativecommons.org/licenses/by/4.0/"
          className="underline underline-offset-2"
        >
          CC BY 4.0
        </a>
        <p className="text-muted-foreground">{t.geographyChanges}</p>
      </div>
    </PageLayout>
  );
}
