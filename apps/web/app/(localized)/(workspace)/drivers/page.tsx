import { isLocale, messages } from "@freight/i18n";
import { Alert, AlertDescription, PageLayout } from "@freight/ui";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { DriversList } from "../../../../components/cabinet/drivers-list";
import { readWorkspaceAccess } from "../../../../lib/workspace-access";

export default async function Page() {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const access = await readWorkspaceAccess();
  if (access.kind === "anonymous") redirect("/login");
  return (
    <PageLayout title={t.drivers}>
      {access.kind === "allowed" && access.profile.role === "COMPANY_OWNER" ? (
        <DriversList locale={locale} />
      ) : (
        <Alert variant="destructive">
          <AlertDescription>
            {access.kind === "unavailable"
              ? t.driverLoadFailed
              : t.companyDenied}
          </AlertDescription>
        </Alert>
      )}
    </PageLayout>
  );
}
