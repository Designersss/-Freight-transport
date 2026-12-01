import { isLocale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Button,
  PageLayout,
  WorkspaceIcon,
} from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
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
  return (
    <PageLayout title={t.myCompanyCard}>
      <div className="flex min-w-0 flex-col gap-6">
        <div>
          <Button asChild variant="ghost" className="px-0">
            <Link href="/companies" prefetch={false}>
              <WorkspaceIcon name="back" />
              {t.workspaceBack}
            </Link>
          </Button>
        </div>
        {access.kind === "allowed" ? (
          <DriverDetails
            locale={locale}
            driver={access.data.driver}
            mode="driver"
          />
        ) : (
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
        )}
      </div>
    </PageLayout>
  );
}
