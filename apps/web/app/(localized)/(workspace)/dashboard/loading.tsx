import { isLocale, messages } from "@freight/i18n";
import { PageLayout, Skeleton } from "@freight/ui";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { PwaLaunch } from "../../../../components/pwa-launch";

export default async function Loading() {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  return (
    <PageLayout title={messages[locale].workspace.overview}>
      <PwaLaunch locale={locale} />
      <div
        role="status"
        className="orvano-pwa-dashboard-loading flex flex-col gap-4"
      >
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-40 w-full" />
        <span className="sr-only">{messages[locale].auth.submitting}</span>
      </div>
    </PageLayout>
  );
}
