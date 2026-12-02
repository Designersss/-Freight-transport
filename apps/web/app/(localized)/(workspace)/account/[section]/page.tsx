import { isLocale, messages } from "@freight/i18n";
import { Alert, AlertDescription } from "@freight/ui";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { Account } from "../../../../../components/auth/account";
import { SettingsFrame } from "../../../../../components/auth/settings-frame";
import { CompanySettings } from "../../../../../components/cabinet/company-settings";
import {
  readWorkspaceAccess,
  readWorkspaceCompany,
} from "../../../../../lib/workspace-access";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ section: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const { section } = await params;
  const session = await readWorkspaceAccess();
  if (session.kind === "anonymous") redirect("/login");
  if (section === "company") {
    const access = await readWorkspaceCompany();
    if (access.kind === "anonymous") redirect("/login");
    const t = messages[locale].workspace;
    return (
      <SettingsFrame
        locale={locale}
        section="company"
        owner={
          session.kind === "allowed" && session.profile.role === "COMPANY_OWNER"
        }
      >
        {access.kind === "allowed" ? (
          <CompanySettings locale={locale} company={access.company} />
        ) : (
          <Alert variant="destructive">
            <AlertDescription>
              {access.kind === "denied"
                ? t.companyDenied
                : access.kind === "missing"
                  ? t.companyMissing
                  : access.kind === "limited"
                    ? messages[locale].auth.limited
                    : t.companyUnavailable}
            </AlertDescription>
          </Alert>
        )}
      </SettingsFrame>
    );
  }
  if (
    section !== "security" &&
    section !== "telegram" &&
    section !== "sessions" &&
    section !== "preferences"
  )
    notFound();
  const query = await searchParams;
  return (
    <Account
      key={section}
      locale={locale}
      section={section}
      telegramLinkError={query.telegram === "link-error"}
    />
  );
}
