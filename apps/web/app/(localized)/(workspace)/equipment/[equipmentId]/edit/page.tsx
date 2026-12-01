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
import { EquipmentForm } from "../../../../../../components/cabinet/equipment-form";
import { readWorkspaceEquipment } from "../../../../../../lib/workspace-access";

export default async function Page({
  params,
}: {
  params: Promise<{ equipmentId: string }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const { equipmentId } = await params;
  const access = await readWorkspaceEquipment(equipmentId);
  if (access.kind === "anonymous") redirect("/login");
  return (
    <PageLayout title={t.equipmentEdit}>
      <div className="flex min-w-0 flex-col gap-6">
        <div>
          <Button asChild variant="ghost" className="px-0">
            <Link
              href={`/equipment/${encodeURIComponent(equipmentId)}`}
              prefetch={false}
            >
              <WorkspaceIcon name="back" />
              {t.workspaceBack}
            </Link>
          </Button>
        </div>
        {access.kind === "allowed" &&
        access.data.equipment.companyStatus === "ACTIVE" &&
        access.data.equipment.status !== "ARCHIVED" ? (
          <EquipmentForm locale={locale} equipment={access.data.equipment} />
        ) : (
          <Alert variant="destructive">
            <AlertDescription>
              {access.kind === "allowed"
                ? access.data.equipment.companyStatus === "BLOCKED"
                  ? t.companyBlockedHint
                  : t.driverEquipmentArchived
                : access.kind === "denied"
                  ? t.companyDenied
                  : access.kind === "limited"
                    ? messages[locale].auth.limited
                    : t.equipmentFailed}
            </AlertDescription>
          </Alert>
        )}
      </div>
    </PageLayout>
  );
}
