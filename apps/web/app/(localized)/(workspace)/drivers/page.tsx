import { isLocale, messages } from "@freight/i18n";
import { Alert, AlertDescription, PageLayout } from "@freight/ui";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { DriversList } from "../../../../components/cabinet/drivers-list";
import { readWorkspaceDrivers } from "../../../../lib/workspace-access";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ ended?: string; offset?: string }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const query = await searchParams;
  const ended = query.ended === "1";
  const raw = Number(query.offset ?? 0);
  const offset =
    Number.isInteger(raw) && raw >= 0 && raw <= 10000 && raw % 50 === 0
      ? raw
      : 0;
  const access = await readWorkspaceDrivers(offset, ended);
  if (access.kind === "anonymous") redirect("/login");
  return (
    <PageLayout title={t.drivers}>
      {access.kind === "allowed" ? (
        <DriversList
          locale={locale}
          page={access.data}
          offset={offset}
          ended={ended}
        />
      ) : (
        <Alert variant="destructive">
          <AlertDescription>
            {access.kind === "denied"
              ? t.companyDenied
              : access.kind === "limited"
                ? messages[locale].auth.limited
                : t.driverLoadFailed}
          </AlertDescription>
        </Alert>
      )}
    </PageLayout>
  );
}
