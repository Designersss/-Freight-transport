import { adminPreviewAllowed } from "@freight/auth/proxy-ip";
import { isLocale, messages } from "@freight/i18n";
import {
  Card,
  CardContent,
  PageLayout,
  parseTheme,
  themeCookie,
  WorkspaceEmptyPanel,
  type WorkspaceIconName,
  WorkspaceMetricCard,
  workspaceSidebarCookie,
} from "@freight/ui";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { AdminWorkspace } from "../../components/admin-workspace";
import { readAdminSession } from "../../lib/admin-session";

export default async function Page() {
  if (!adminPreviewAllowed(await headers(), process.env)) notFound();
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const session = await readAdminSession();
  if (session.kind !== "authenticated") redirect("/login");
  const browserCookies = await cookies();
  const theme = parseTheme(browserCookies.get(themeCookie)?.value);
  const t = messages[locale];
  const metrics = [
    { label: t.admin.companies, icon: "company" },
    { label: t.admin.users, icon: "users" },
    { label: t.admin.allRequests, icon: "requests" },
    { label: t.admin.moderation, icon: "inbox" },
  ] satisfies { label: string; icon: WorkspaceIconName }[];

  return (
    <AdminWorkspace
      locale={locale}
      initialTheme={theme}
      initialCollapsed={
        browserCookies.get(workspaceSidebarCookie)?.value === "collapsed"
      }
      name={session.data.name}
    >
      <PageLayout title={t.workspace.overview}>
        <p className="-mt-2 mb-5 text-muted-foreground">{t.admin.title}</p>
        <section
          aria-label={t.workspace.overview}
          className="movaro-workspace-stats"
        >
          {metrics.map(({ label, icon }) => (
            <WorkspaceMetricCard
              key={label}
              label={label}
              icon={icon}
              status={t.workspace.planned}
            />
          ))}
        </section>
        <WorkspaceEmptyPanel
          className="mb-4"
          title={t.admin.allRequests}
          icon="requests"
          message={t.workspace.requestsEmpty}
          description={t.workspace.requestsDescription}
        />
        <Card>
          <CardContent>
            <h2 className="break-words font-semibold">{session.data.name}</h2>
            <p className="text-muted-foreground">{t.admin.role}</p>
          </CardContent>
        </Card>
      </PageLayout>
    </AdminWorkspace>
  );
}
