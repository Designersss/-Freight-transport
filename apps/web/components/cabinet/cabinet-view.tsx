import type { publicProfile } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  PageLayout,
  WorkspaceEmptyPanel,
  type WorkspaceIconName,
  WorkspaceMetricCard,
} from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import type { z } from "zod";
import { CabinetAccessDenied } from "./cabinet-shell";

type Profile = z.infer<typeof publicProfile>;
type WorkspaceMessage = keyof (typeof messages)["ru"]["workspace"];
type Item = readonly [WorkspaceMessage, WorkspaceIconName];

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
}: {
  locale: Locale;
  profile: Profile;
}) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const roleLabel = auth.roles[profile.role];
  const userName = `${profile.firstName} ${profile.lastName}`;
  const initials =
    `${Array.from(profile.firstName)[0] ?? ""}${Array.from(profile.lastName)[0] ?? ""}`.toUpperCase();

  return (
    <PageLayout title={t.overview}>
      <p className="-mt-2 mb-5 text-muted-foreground">{t.greeting}</p>
      <p className="mb-3 text-muted-foreground text-xs">{roleLabel}</p>
      <section aria-label={t.overview} className="movaro-workspace-stats">
        {metrics[profile.role].map(([key, icon]) => (
          <WorkspaceMetricCard
            key={key}
            label={t[key]}
            icon={icon}
            status={t.planned}
          />
        ))}
      </section>
      <div className="movaro-workspace-panels">
        <WorkspaceEmptyPanel
          title={t.requests}
          icon="requests"
          message={t.requestsEmpty}
          description={t.requestsDescription}
        />
        <WorkspaceEmptyPanel
          title={t.schedule}
          icon="calendar"
          message={t.scheduleEmpty}
          description={t.scheduleDescription}
        />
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
      {denied && <CabinetAccessDenied />}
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
