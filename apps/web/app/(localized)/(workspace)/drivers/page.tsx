import { isLocale, messages } from "@freight/i18n";
import { Alert, AlertDescription, PageLayout } from "@freight/ui";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { DriversList } from "../../../../components/cabinet/drivers-list";
import {
  readFleetPageOffset,
  readWorkspaceDrivers,
} from "../../../../lib/workspace-access";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    ended?: string | string[];
    offset?: string | string[];
  }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const query = await searchParams;
  const ended = query.ended === "1";
  const offset = readFleetPageOffset(query.offset);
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
