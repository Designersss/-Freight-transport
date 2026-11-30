import { isLocale, messages } from "@freight/i18n";
import { Alert, AlertDescription, Button, PageLayout } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { CompanySettings } from "../../../../components/cabinet/company-settings";
import { readWorkspaceCompany } from "../../../../lib/workspace-access";

export default async function Page() {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const access = await readWorkspaceCompany();
  if (access.kind === "anonymous") redirect("/login");
  return (
    <PageLayout title={t.company}>
      {access.kind === "allowed" ? (
        <CompanySettings locale={locale} company={access.company} />
      ) : (
        <div className="flex max-w-xl flex-col gap-4">
          <Alert variant="destructive">
            <AlertDescription>
              {access.kind === "denied"
                ? t.companyDenied
                : access.kind === "missing"
                  ? t.companyMissing
                  : access.kind === "limited"
                    ? auth.limited
                    : t.companyUnavailable}
            </AlertDescription>
          </Alert>
          <div>
            <Button asChild variant="outline">
              <Link href="/dashboard">{t.overview}</Link>
            </Button>
          </div>
        </div>
      )}
    </PageLayout>
  );
}
