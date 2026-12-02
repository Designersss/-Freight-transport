import { isLocale, messages } from "@freight/i18n";
import { PageLayout, Skeleton } from "@freight/ui";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";

export default async function Loading() {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  return (
    <PageLayout title={messages[locale].workspace.calendar}>
      <div className="flex min-w-0 flex-col gap-4">
        <Skeleton className="h-16 w-full" />
        <div className="grid min-w-0 gap-4 xl:grid-cols-[224px_minmax(0,1fr)]">
          <Skeleton className="h-72 w-full" />
          <Skeleton className="h-96 w-full" />
        </div>
      </div>
    </PageLayout>
  );
}
