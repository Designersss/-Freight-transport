import { isLocale, messages } from "@freight/i18n";
import { PageLayout, Skeleton } from "@freight/ui";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";

export default async function Loading() {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  return (
    <PageLayout title={messages[locale].workspace.driverCard}>
      <div className="flex flex-col gap-4">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    </PageLayout>
  );
}
