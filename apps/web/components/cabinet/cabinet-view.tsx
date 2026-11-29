import type { publicProfile } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  PageLayout,
  type Theme,
  WorkspaceIcon,
  type WorkspaceIconName,
} from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import type { z } from "zod";
import { CabinetShell } from "./cabinet-shell";

type Profile = z.infer<typeof publicProfile>;
type WorkspaceMessage = keyof (typeof messages)["ru"]["workspace"];
type Item = readonly [WorkspaceMessage, WorkspaceIconName];

const sections = {
  COMPANY_OWNER: [
    ["exchange", "inbox"],
    ["requests", "requests"],
    ["calendar", "calendar"],
    ["equipment", "equipment"],
    ["drivers", "users"],
    ["finances", "wallet"],
    ["analytics", "chart"],
  ],
  DISPATCHER: [
    ["requests", "requests"],
    ["calendar", "calendar"],
  ],
  DRIVER: [
    ["availableRequests", "inbox"],
    ["jobs", "requests"],
    ["calendar", "calendar"],
    ["companies", "company"],
    ["earnings", "wallet"],
  ],
} satisfies Record<Profile["role"], readonly Item[]>;

const metrics = {
  COMPANY_OWNER: [
    ["activeRequests", "requests"],
    ["freeEquipment", "equipment"],
    ["workingDrivers", "users"],
    ["revenue", "wallet"],
  ],
  DISPATCHER: [
    ["activeRequests", "requests"],
    ["awaiting", "inbox"],
    ["completed", "requests"],
    ["upcomingJobs", "calendar"],
  ],
  DRIVER: [
    ["availableRequests", "inbox"],
    ["upcomingJobs", "calendar"],
    ["activeJobs", "requests"],
    ["monthlyEarnings", "wallet"],
  ],
} satisfies Record<Profile["role"], readonly Item[]>;

export function CabinetView({
  locale,
  profile,
  initialTheme,
  initialCollapsed,
}: {
  locale: Locale;
  profile: Profile;
  initialTheme: Theme;
  initialCollapsed: boolean;
}) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const roleLabel = auth.roles[profile.role];
  const userName = `${profile.firstName} ${profile.lastName}`;
  const initials =
    `${Array.from(profile.firstName)[0] ?? ""}${Array.from(profile.lastName)[0] ?? ""}`.toUpperCase();

  return (
    <CabinetShell
      locale={locale}
      initialTheme={initialTheme}
      initialCollapsed={initialCollapsed}
      workspaceName={profile.companyName ?? roleLabel}
      userName={userName}
      initials={initials}
      roleLabel={roleLabel}
      sections={sections[profile.role].map(([key, icon]) => ({
        label: t[key],
        icon,
      }))}
    >
      <PageLayout title={t.overview}>
        <p className="-mt-2 mb-5 text-muted-foreground">{t.greeting}</p>
        <p className="mb-3 text-muted-foreground text-xs">{roleLabel}</p>
        <section aria-label={t.overview} className="movaro-workspace-stats">
          {metrics[profile.role].map(([key, icon]) => (
            <Card key={key}>
              <CardContent className="flex flex-col gap-2">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <WorkspaceIcon name={icon} />
                  <h2 className="text-sm font-medium">{t[key]}</h2>
                </div>
                <p aria-hidden="true" className="text-2xl font-semibold">
                  —
                </p>
                <p className="text-muted-foreground text-xs">{t.planned}</p>
              </CardContent>
            </Card>
          ))}
        </section>
        <div className="movaro-workspace-panels">
          <Card>
            <CardContent>
              <h2 className="font-semibold">{t.requests}</h2>
              <div className="movaro-workspace-empty">
                <WorkspaceIcon name="requests" />
                <p className="font-semibold">{t.requestsEmpty}</p>
                <p className="text-muted-foreground">
                  {t.requestsDescription}
                </p>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent>
              <h2 className="font-semibold">{t.schedule}</h2>
              <div className="movaro-workspace-empty">
                <WorkspaceIcon name="calendar" />
                <p className="font-semibold">{t.scheduleEmpty}</p>
                <p className="text-muted-foreground">
                  {t.scheduleDescription}
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
        <Card>
          <CardContent className="movaro-workspace-account">
            <div className="flex min-w-0 items-center gap-3">
              <span className="movaro-workspace-avatar">{initials}</span>
              <div className="min-w-0">
                <h2 className="break-words font-semibold">{userName}</h2>
                <p className="text-muted-foreground">{roleLabel}</p>
              </div>
            </div>
            <Button asChild variant="outline">
              <Link href="/account" prefetch={false}>
                {auth.cabinetSettings}
              </Link>
            </Button>
          </CardContent>
        </Card>
      </PageLayout>
    </CabinetShell>
  );
}

export function CabinetFailure({
  locale,
  denied,
}: {
  locale: Locale;
  denied: boolean;
}) {
  const t = messages[locale].auth;
  return (
    <PageLayout title={messages[locale].workspace.overview}>
      <div className="flex max-w-xl flex-col gap-4">
        <Alert variant="destructive">
          <AlertDescription>
            {denied ? t.cabinetDenied : t.cabinetUnavailable}
          </AlertDescription>
        </Alert>
        <div>
          <Button asChild variant="outline">
            <Link href="/account" prefetch={false}>
              {t.cabinetSettings}
            </Link>
          </Button>
        </div>
      </div>
    </PageLayout>
  );
}
