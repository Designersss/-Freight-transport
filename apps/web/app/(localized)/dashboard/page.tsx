import { isLocale } from "@freight/i18n";
import { parseTheme, themeCookie, workspaceSidebarCookie } from "@freight/ui";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import {
  CabinetFailure,
  CabinetView,
} from "../../../components/cabinet/cabinet-view";
import { WebHeader } from "../../../components/web-header";
import { readCabinetAccess } from "../../../lib/cabinet-access";
import { hasPublicSessionCookie } from "../../../lib/session-cookie";

export default async function Page() {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const access = await readCabinetAccess();
  if (access.kind === "anonymous") redirect("/login");
  const browserCookies = await cookies();
  const initialTheme = parseTheme(browserCookies.get(themeCookie)?.value);
  if (access.kind === "allowed")
    return (
      <CabinetView
        locale={locale}
        profile={access.profile}
        initialTheme={initialTheme}
        initialCollapsed={
          browserCookies.get(workspaceSidebarCookie)?.value === "collapsed"
        }
      />
    );
  return (
    <>
      <WebHeader
        locale={locale}
        initialTheme={initialTheme}
        hasSessionCookie={hasPublicSessionCookie(browserCookies)}
        centeredBrand
      />
      <CabinetFailure locale={locale} denied={access.kind === "denied"} />
    </>
  );
}
