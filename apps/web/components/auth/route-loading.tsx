import { isLocale, messages } from "@freight/i18n";
import { PageLayout, Skeleton } from "@freight/ui";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";

export async function RouteLoading({ title }: { title: "cabinetTitle" }) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].auth;
  return (
    <PageLayout title={t[title]}>
      <div role="status" className="flex max-w-xl flex-col gap-4">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-24 w-full" />
        <span className="sr-only">{t.submitting}</span>
      </div>
    </PageLayout>
  );
}
