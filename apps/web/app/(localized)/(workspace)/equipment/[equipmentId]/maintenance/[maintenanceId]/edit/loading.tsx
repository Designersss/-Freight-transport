import { isLocale, messages } from "@freight/i18n";
import { Skeleton } from "@freight/ui";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { DetailPage } from "../../../../../../../../components/cabinet/detail-page";

export default async function Loading() {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  return (
    <DetailPage
      locale={locale}
      backHref="/equipment"
      title={messages[locale].workspace.maintenanceEdit}
    >
      <Skeleton className="h-48 w-full" />
    </DetailPage>
  );
}
