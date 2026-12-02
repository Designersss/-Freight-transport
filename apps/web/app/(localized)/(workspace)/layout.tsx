import { isLocale, type Locale, messages } from "@freight/i18n";
import { parseTheme, themeCookie, workspaceSidebarCookie } from "@freight/ui";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { type ReactNode, Suspense } from "react";
import { cabinetSections } from "../../../components/cabinet/cabinet-navigation";
import { CabinetShell } from "../../../components/cabinet/cabinet-shell";
import { PwaLaunch } from "../../../components/pwa-launch";
import { WebHeader } from "../../../components/web-header";
import { hasPublicSessionCookie } from "../../../lib/session-cookie";
import { readWorkspaceAccess } from "../../../lib/workspace-access";

export default async function Layout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  return (
    <Suspense fallback={<PwaLaunch locale={locale} />}>
      <Workspace locale={locale}>{children}</Workspace>
    </Suspense>
  );
}

async function Workspace({
  locale,
  children,
}: {
  locale: Locale;
  children: ReactNode;
}) {
  const browserCookies = await cookies();
  const initialTheme = parseTheme(browserCookies.get(themeCookie)?.value);
  const access = await readWorkspaceAccess();
  if (access.kind !== "allowed")
    return (
      <>
        <WebHeader
          locale={locale}
          initialTheme={initialTheme}
          hasSessionCookie={hasPublicSessionCookie(browserCookies)}
          centeredBrand
        />
        {children}
      </>
    );

  const { profile } = access;
  const roleLabel = messages[locale].auth.roles[profile.role];
  const initials =
    `${Array.from(profile.firstName)[0] ?? ""}${Array.from(profile.lastName)[0] ?? ""}`.toUpperCase();

  return (
    <CabinetShell
      locale={locale}
      initialTheme={initialTheme}
      initialCollapsed={
        browserCookies.get(workspaceSidebarCookie)?.value === "collapsed"
      }
      userName={`${profile.firstName} ${profile.lastName}`}
      initials={initials}
      roleLabel={roleLabel}
      sections={cabinetSections(locale, profile.role)}
    >
      {children}
    </CabinetShell>
  );
}
