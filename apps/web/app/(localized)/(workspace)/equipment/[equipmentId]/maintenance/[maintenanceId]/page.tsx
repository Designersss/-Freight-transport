import { isLocale, messages } from "@freight/i18n";
import { Alert, AlertDescription } from "@freight/ui";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import {
  DetailPage,
  DetailSection,
  DetailStatus,
} from "../../../../../../../components/cabinet/detail-page";
import { MaintenanceWorkDetails } from "../../../../../../../components/cabinet/maintenance-work-details";
import {
  readWorkspaceAccess,
  readWorkspaceEquipment,
  readWorkspaceMaintenanceWork,
} from "../../../../../../../lib/workspace-access";

export default async function Page({
  params,
}: {
  params: Promise<{ equipmentId: string; maintenanceId: string }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const { equipmentId, maintenanceId } = await params;
  const session = await readWorkspaceAccess();
  if (session.kind === "anonymous") redirect("/login");
  const equipment = await readWorkspaceEquipment(equipmentId);
  if (equipment.kind === "anonymous") redirect("/login");
  const access =
    equipment.kind === "allowed"
      ? await readWorkspaceMaintenanceWork(equipmentId, maintenanceId)
      : equipment;
  if (access.kind === "anonymous") redirect("/login");
  const href = `/equipment/${encodeURIComponent(equipmentId)}/maintenance`;
  if (
    session.kind !== "allowed" ||
    equipment.kind !== "allowed" ||
    access.kind !== "allowed"
  ) {
    return (
      <DetailPage locale={locale} backHref={href} title={t.maintenanceTitle}>
        <Alert variant="destructive">
          <AlertDescription>
            {access.kind === "denied" || access.kind === "missing"
              ? t.companyDenied
              : access.kind === "limited"
                ? messages[locale].auth.limited
                : t.maintenanceFailed}
          </AlertDescription>
        </Alert>
      </DetailPage>
    );
  }
  const work = access.data.work;
  const machine = equipment.data.equipment;
  const active = machine.companyStatus === "ACTIVE";
  const statuses = {
    PLANNED: t.maintenancePlanned,
    IN_PROGRESS: t.maintenanceInProgress,
    COMPLETED: t.maintenanceCompleted,
    CANCELLED: t.maintenanceCancelled,
  };
  return (
    <DetailPage
      locale={locale}
      backHref={href}
      title={work.title}
      subtitle={`${machine.brand} ${machine.model}`}
      status={
        <DetailStatus
          label={work.overdue ? t.maintenanceOverdue : statuses[work.status]}
          active={work.status === "COMPLETED"}
        />
      }
    >
      <DetailSection
        title={
          work.kind === "SERVICE" ? t.maintenanceService : t.maintenanceRepair
        }
      >
        <MaintenanceWorkDetails
          locale={locale}
          equipmentId={equipmentId}
          work={work}
          timeZone={session.profile.timeZone}
          canWrite={active && machine.status !== "ARCHIVED"}
          canReadFiles={active}
        />
      </DetailSection>
    </DetailPage>
  );
}
