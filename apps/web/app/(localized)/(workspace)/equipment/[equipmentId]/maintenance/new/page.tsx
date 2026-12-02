import { isLocale, messages } from "@freight/i18n";
import { Alert, AlertDescription } from "@freight/ui";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import {
  DetailPage,
  DetailSection,
} from "../../../../../../../components/cabinet/detail-page";
import { MaintenanceCreateForm } from "../../../../../../../components/cabinet/maintenance-create-form";
import {
  readWorkspaceAccess,
  readWorkspaceEquipment,
} from "../../../../../../../lib/workspace-access";

export default async function Page({
  params,
}: {
  params: Promise<{ equipmentId: string }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const { equipmentId } = await params;
  const session = await readWorkspaceAccess();
  const access = await readWorkspaceEquipment(equipmentId);
  if (access.kind === "anonymous" || session.kind === "anonymous")
    redirect("/login");
  const backHref = `/equipment/${encodeURIComponent(equipmentId)}/maintenance`;
  return (
    <DetailPage
      locale={locale}
      backHref={backHref}
      title={t.maintenanceCreate}
    >
      {access.kind === "allowed" &&
      session.kind === "allowed" &&
      access.data.equipment.companyStatus === "ACTIVE" &&
      access.data.equipment.status !== "ARCHIVED" ? (
        <DetailSection
          title={`${access.data.equipment.brand} ${access.data.equipment.model}`}
        >
          <MaintenanceCreateForm
            locale={locale}
            equipmentId={access.data.equipment.id}
            timeZone={session.profile.timeZone}
          />
        </DetailSection>
      ) : (
        <Alert variant="destructive">
          <AlertDescription>
            {access.kind === "allowed"
              ? access.data.equipment.companyStatus === "BLOCKED"
                ? t.companyBlockedHint
                : access.data.equipment.status === "ARCHIVED"
                  ? t.driverEquipmentArchived
                  : t.maintenanceFailed
              : access.kind === "denied"
                ? t.companyDenied
                : access.kind === "limited"
                  ? messages[locale].auth.limited
                  : t.maintenanceFailed}
          </AlertDescription>
        </Alert>
      )}
    </DetailPage>
  );
}
