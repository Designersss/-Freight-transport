import { isLocale, messages } from "@freight/i18n";
import { Alert, AlertDescription } from "@freight/ui";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { DetailPage } from "../../../../../components/cabinet/detail-page";
import { DriverDetails } from "../../../../../components/cabinet/driver-details";
import { readWorkspaceDriverCompany } from "../../../../../lib/workspace-access";

export default async function Page({
  params,
}: {
  params: Promise<{ companyId: string }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const { companyId } = await params;
  const access = await readWorkspaceDriverCompany(companyId);
  if (access.kind === "anonymous") redirect("/login");
  if (access.kind === "allowed") {
    return (
      <DriverDetails
            locale={locale}
            driver={access.data.driver}
            mode="driver"
          />
    );
  }
  return (
    <DetailPage locale={locale} backHref="/companies" title={t.myCompanyCard}>
      <Alert variant="destructive">
            <AlertDescription>
              {access.kind === "denied"
                ? t.myCompaniesDenied
                : access.kind === "missing"
                  ? t.myCompanyMissing
                  : access.kind === "limited"
                    ? messages[locale].auth.limited
                    : t.myCompaniesFailed}
            </AlertDescription>
          </Alert>
    </DetailPage>
  );
}
