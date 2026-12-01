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
import {
  readFleetPageOffset,
  readWorkspaceInvitations,
} from "../../../../../lib/workspace-access";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ offset?: string | string[] }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const offset = readFleetPageOffset((await searchParams).offset);
  const access = await readWorkspaceInvitations(offset);
  if (access.kind === "anonymous") redirect("/login");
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
        {access.kind === "allowed" ? (
          <DriverInvitations
            locale={locale}
            page={access.data}
            offset={offset}
            now={Date.now()}
          />
        ) : (
          <Alert variant="destructive">
            <AlertDescription>
              {access.kind === "denied"
                ? t.companyDenied
                : access.kind === "limited"
                  ? messages[locale].auth.limited
                  : t.driverInviteFailed}
            </AlertDescription>
          </Alert>
        )}
      </div>
    </PageLayout>
  );
}
