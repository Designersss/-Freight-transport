import { isLocale, messages } from "@freight/i18n";
import { PageLayout, Skeleton } from "@freight/ui";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";

export default async function Loading() {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  return (
    <PageLayout title={messages[locale].workspace.company}>
      <div role="status" className="flex max-w-xl flex-col gap-4">
        <Skeleton className="h-40 w-full" />
        <span className="sr-only">{messages[locale].auth.submitting}</span>
      </div>
    </PageLayout>
  );
}
