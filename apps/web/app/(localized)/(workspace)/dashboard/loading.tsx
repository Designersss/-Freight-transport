import { isLocale, messages } from "@freight/i18n";
import { BrandLogo, PageLayout, Skeleton } from "@freight/ui";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";

export default async function Loading() {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  return (
    <PageLayout title={messages[locale].workspace.overview}>
      <div className="orvano-pwa-launch" role="status">
        <BrandLogo />
        <p>{messages[locale].workspace.pwaLoading}</p>
      </div>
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
