import { fleetInvitationListOutput } from "@freight/auth/contracts";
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
import { DriverInvitations } from "../../../../../components/cabinet/driver-invitations";
import { readCabinetResource } from "../../../../../lib/cabinet-access";
import { readWorkspaceAccess } from "../../../../../lib/workspace-access";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ offset?: string | string[] }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const access = await readWorkspaceAccess();
  if (access.kind === "anonymous") redirect("/login");
  const raw = (await searchParams).offset;
  const offset =
    typeof raw === "string" && /^\d{1,5}$/.test(raw)
      ? Number(raw)
      : 0;
  let result: Awaited<ReturnType<typeof readCabinetResource>> | null = null;
  if (access.kind === "allowed" && access.profile.role === "COMPANY_OWNER") {
    try {
      result = await readCabinetResource("fleet", {
        action: "invitation-list",
        offset: offset <= 10000 && offset % 50 === 0 ? offset : 0,
      });
    } catch {
      result = null;
    }
  }
  if (result?.status === 401) redirect("/login");
  const parsed = fleetInvitationListOutput.safeParse(
    result?.ok ? await result.json().catch(() => null) : null,
  );
  return (
    <PageLayout title={t.driverInvitations}>
      <div className="flex min-w-0 flex-col gap-6">
        <div>
          <Button asChild variant="ghost" className="px-0">
            <Link href="/drivers" prefetch={false}>
              <WorkspaceIcon name="back" />
              {t.workspaceBack}
            </Link>
          </Button>
        </div>
        {parsed.success ? (
          <DriverInvitations
            locale={locale}
            page={parsed.data}
            offset={offset <= 10000 && offset % 50 === 0 ? offset : 0}
            now={Date.now()}
          />
        ) : (
          <Alert variant="destructive">
            <AlertDescription>
              {result?.status === 429
                ? messages[locale].auth.limited
                : access.kind === "denied" ||
                    (access.kind === "allowed" &&
                      access.profile.role !== "COMPANY_OWNER")
                  ? t.companyDenied
                  : t.driverInviteFailed}
            </AlertDescription>
          </Alert>
        )}
      </div>
    </PageLayout>
  );
}
