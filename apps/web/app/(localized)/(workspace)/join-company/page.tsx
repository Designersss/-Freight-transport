import { isLocale, messages } from "@freight/i18n";
import { Alert, AlertDescription, Button, PageLayout } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { AcceptDriverInvitation } from "../../../../components/cabinet/accept-driver-invitation";
import { readWorkspaceAccess } from "../../../../lib/workspace-access";

export default async function Page() {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const access = await readWorkspaceAccess();

  return (
    <PageLayout title={t.driverInviteJoin}>
      {access.kind === "anonymous" ? (
        <div className="flex flex-col gap-4">
          <p>{t.driverInviteGuest}</p>
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href="/login">{t.driverInviteLogin}</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/signup">{t.driverInviteSignup}</Link>
            </Button>
          </div>
        </div>
      ) : access.kind === "allowed" && access.profile.role === "DRIVER" ? (
        <AcceptDriverInvitation locale={locale} />
      ) : (
        <Alert variant="destructive">
          <AlertDescription>
            {access.kind === "allowed"
              ? t.driverInviteRole
              : t.driverInviteFailed}
          </AlertDescription>
        </Alert>
      )}
    </PageLayout>
  );
}
