import { isLocale, messages } from "@freight/i18n";
import { PageLayout, parseTheme, Skeleton, themeCookie } from "@freight/ui";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { WebHeader } from "../../../components/web-header";
import { hasPublicSessionCookie } from "../../../lib/session-cookie";

export default async function Loading() {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const browserCookies = await cookies();
  return (
    <>
      <WebHeader
        locale={locale}
        initialTheme={parseTheme(browserCookies.get(themeCookie)?.value)}
        hasSessionCookie={hasPublicSessionCookie(browserCookies)}
        centeredBrand
      />
      <PageLayout title={messages[locale].workspace.overview}>
        <div role="status" className="flex flex-col gap-4">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-40 w-full" />
          <span className="sr-only">{messages[locale].auth.submitting}</span>
        </div>
      </PageLayout>
    </>
  );
}
