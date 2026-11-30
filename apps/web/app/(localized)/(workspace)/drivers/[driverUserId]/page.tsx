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
import { DriverDetails } from "../../../../../components/cabinet/driver-details";
import { readWorkspaceDriver } from "../../../../../lib/workspace-access";

export default async function Page({
  params,
}: {
  params: Promise<{ driverUserId: string }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const { driverUserId } = await params;
  const access = await readWorkspaceDriver(driverUserId);
  if (access.kind === "anonymous") redirect("/login");
  return (
    <PageLayout title={t.driverCard}>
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
          <DriverDetails locale={locale} driver={access.driver} mode="owner" />
        ) : (
          <Alert variant="destructive">
            <AlertDescription>
              {access.kind === "denied"
                ? t.companyDenied
                : access.kind === "missing"
                  ? t.driverCardMissing
                  : access.kind === "limited"
                    ? messages[locale].auth.limited
                    : t.driverCardFailed}
            </AlertDescription>
          </Alert>
        )}
      </div>
    </PageLayout>
  );
}
