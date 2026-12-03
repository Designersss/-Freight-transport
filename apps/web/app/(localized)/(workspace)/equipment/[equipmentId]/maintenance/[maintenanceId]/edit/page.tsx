import { isLocale, messages } from "@freight/i18n";
import { Alert, AlertDescription } from "@freight/ui";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import {
  DetailPage,
  DetailSection,
} from "../../../../../../../../components/cabinet/detail-page";
import { MaintenanceEditForm } from "../../../../../../../../components/cabinet/maintenance-actions";
import {
  readWorkspaceAccess,
  readWorkspaceEquipment,
  readWorkspaceMaintenanceWork,
} from "../../../../../../../../lib/workspace-access";

export default async function Page({
  params,
}: {
  params: Promise<{ equipmentId: string; maintenanceId: string }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const { equipmentId, maintenanceId } = await params;
  const href = `/equipment/${encodeURIComponent(equipmentId)}/maintenance/${encodeURIComponent(maintenanceId)}`;
  const session = await readWorkspaceAccess();
  if (session.kind === "anonymous") redirect("/login");
  const equipment = await readWorkspaceEquipment(equipmentId);
  if (equipment.kind === "anonymous") redirect("/login");
  const access =
    equipment.kind === "allowed"
      ? await readWorkspaceMaintenanceWork(equipmentId, maintenanceId)
      : equipment;
  if (access.kind === "anonymous") redirect("/login");
  const allowed =
    session.kind === "allowed" &&
    equipment.kind === "allowed" &&
    equipment.data.equipment.companyStatus === "ACTIVE" &&
    equipment.data.equipment.status !== "ARCHIVED" &&
    access.kind === "allowed" &&
    access.data.work.reservation &&
    !access.data.work.reservation.releasedAt &&
    (access.data.work.status === "PLANNED" ||
      access.data.work.status === "IN_PROGRESS");
  return (
    <DetailPage
      locale={locale}
      backHref={href}
      title={t.maintenanceEdit}
      {...(allowed ? { subtitle: access.data.work.title } : {})}
    >
      {allowed ? (
        <DetailSection title={t.maintenanceKind}>
          <MaintenanceEditForm
            key={access.data.work.revision}
            locale={locale}
            equipmentId={equipmentId}
            work={access.data.work}
            timeZone={session.profile.timeZone}
          />
        </DetailSection>
      ) : (
        <Alert variant="destructive">
          <AlertDescription>
            {access.kind === "limited"
              ? messages[locale].auth.limited
              : access.kind === "unavailable"
                ? t.maintenanceFailed
                : t.companyDenied}
          </AlertDescription>
        </Alert>
      )}
    </DetailPage>
  );
}
