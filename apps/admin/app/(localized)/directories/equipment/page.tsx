import { adminPreviewAllowed } from "@freight/auth/proxy-ip";
import { isLocale, messages } from "@freight/i18n";
import {
  PageLayout,
  parseTheme,
  themeCookie,
  workspaceSidebarCookie,
} from "@freight/ui";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { AdminWorkspace } from "../../../../components/admin-workspace";
import { EquipmentDirectory } from "../../../../components/equipment-directory";
import { readAdminSession } from "../../../../lib/admin-session";

export default async function Page() {
  if (!adminPreviewAllowed(await headers(), process.env)) notFound();
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const session = await readAdminSession();
  if (session.kind !== "authenticated") redirect("/login");
  const browserCookies = await cookies();
  const t = messages[locale].admin.equipment;
  return (
    <AdminWorkspace
      locale={locale}
      initialTheme={parseTheme(browserCookies.get(themeCookie)?.value)}
      initialCollapsed={
        browserCookies.get(workspaceSidebarCookie)?.value === "collapsed"
      }
      name={session.data.name}
    >
      <PageLayout title={t.title}>
        <p className="-mt-2 mb-5 text-muted-foreground">{t.description}</p>
        <EquipmentDirectory locale={locale} />
      </PageLayout>
    </AdminWorkspace>
  );
}
