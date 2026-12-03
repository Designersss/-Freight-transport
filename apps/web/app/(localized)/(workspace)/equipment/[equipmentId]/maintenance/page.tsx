import { isLocale, messages } from "@freight/i18n";
import { Alert, AlertDescription, Button } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import {
  DetailField,
  DetailPage,
  DetailSection,
  DetailStatus,
} from "../../../../../../components/cabinet/detail-page";
import { MaintenanceActions } from "../../../../../../components/cabinet/maintenance-actions";
import { MeterRecordDialog } from "../../../../../../components/cabinet/meter-record-dialog";
import {
  readFleetPageOffset,
  readWorkspaceAccess,
  readWorkspaceEquipment,
  readWorkspaceMaintenance,
} from "../../../../../../lib/workspace-access";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ equipmentId: string }>;
  searchParams: Promise<{ offset?: string | string[] }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const { equipmentId } = await params;
  const offset = readFleetPageOffset((await searchParams).offset);
  const session = await readWorkspaceAccess();
  const equipment = await readWorkspaceEquipment(equipmentId);
  if (equipment.kind === "anonymous") redirect("/login");
  const access =
    equipment.kind === "allowed"
      ? await readWorkspaceMaintenance(equipmentId, offset)
      : equipment;
  if (access.kind === "anonymous") redirect("/login");
  const backHref = `/equipment/${encodeURIComponent(equipmentId)}`;
  const href = `${backHref}/maintenance`;
  const statuses = {
    PLANNED: t.maintenancePlanned,
    IN_PROGRESS: t.maintenanceInProgress,
    COMPLETED: t.maintenanceCompleted,
    CANCELLED: t.maintenanceCancelled,
  };
  return (
    <DetailPage
      locale={locale}
      backHref={backHref}
      title={t.maintenanceTitle}
      actions={
        access.kind === "allowed" && (
          <>
            <Button asChild variant="secondary">
              <Link href={`${href}/meters`} prefetch={false}>
                {t.metersTitle}
              </Link>
            </Button>
            <Button asChild variant="secondary">
              <Link href={`${href}/rules`} prefetch={false}>
                {t.rulesTitle}
              </Link>
            </Button>
          </>
        )
      }
      {...(equipment.kind === "allowed"
        ? {
            subtitle: `${equipment.data.equipment.brand} ${equipment.data.equipment.model}`,
          }
        : {})}
    >
      {access.kind === "allowed" ? (
        <DetailSection
          title={t.maintenanceHistory}
          action={
            equipment.kind === "allowed" &&
            equipment.data.equipment.companyStatus === "ACTIVE" &&
            equipment.data.equipment.status !== "ARCHIVED" ? (
              <Button asChild>
                <Link href={`${href}/new`} prefetch={false}>
                  {t.maintenanceCreate}
                </Link>
              </Button>
            ) : null
          }
        >
          {access.data.items.length === 0 ? (
            <p className="text-muted-foreground">{t.maintenanceEmpty}</p>
          ) : (
            <ul className="divide-y divide-border">
              {access.data.items.map((work) => {
                const formatter = new Intl.DateTimeFormat(locale, {
                  dateStyle: "medium",
                  timeStyle: "short",
                  timeZone: work.timeZone,
                });
                const formatDate = (value: string | null) =>
                  value
                    ? formatter.format(new Date(value))
                    : t.maintenanceNotRecorded;
                return (
                  <li
                    key={work.id}
                    className="flex min-w-0 flex-col gap-3 py-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 [overflow-wrap:anywhere]">
                        <p className="font-semibold">{work.title}</p>
                        <p className="text-muted-foreground text-xs">
                          {work.kind === "SERVICE"
                            ? t.maintenanceService
                            : t.maintenanceRepair}
                        </p>
                      </div>
                      <DetailStatus
                        label={
                          work.overdue
                            ? t.maintenanceOverdue
                            : statuses[work.status]
                        }
                        active={work.status === "COMPLETED"}
                      />
                    </div>
                    <dl className="grid gap-3 sm:grid-cols-2">
                      {work.reservation && (
                        <DetailField label={t.maintenancePlannedPeriod}>
                          {formatDate(work.reservation.startAt)} –{" "}
                          {formatDate(work.reservation.endAt)}
                        </DetailField>
                      )}
                      {work.actualStartAt && (
                        <DetailField label={t.maintenanceActualPeriod}>
                          {formatDate(work.actualStartAt)} –{" "}
                          {formatDate(work.actualEndAt)}
                        </DetailField>
                      )}
                      <DetailField label={t.maintenanceCost}>
                        {work.costRub === null
                          ? t.maintenanceNotRecorded
                          : new Intl.NumberFormat(locale, {
                              style: "currency",
                              currency: "RUB",
                            }).format(Number(work.costRub))}
                      </DetailField>
                      {work.cancellationReason && (
                        <DetailField label={t.maintenanceCancellationReason}>
                          {work.cancellationReason}
                        </DetailField>
                      )}
                      {work.meter && (
                        <>
                          <DetailField label={t.metersMeasuredAt}>
                            {formatDate(work.meter.measuredAt)}
                          </DetailField>
                          <DetailField label={t.metersOdometer}>
                            {work.meter.odometerKm ?? t.maintenanceNotRecorded}
                          </DetailField>
                          <DetailField label={t.metersHours}>
                            {work.meter.engineHours ?? t.maintenanceNotRecorded}
                          </DetailField>
                        </>
                      )}
                    </dl>
                    {work.description && (
                      <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                        {work.description}
                      </p>
                    )}
                    {session.kind === "allowed" &&
                      equipment.kind === "allowed" &&
                      equipment.data.equipment.companyStatus === "ACTIVE" &&
                      equipment.data.equipment.status !== "ARCHIVED" && (
                        <MaintenanceActions
                          key={work.revision}
                          locale={locale}
                          equipmentId={equipmentId}
                          work={work}
                          timeZone={session.profile.timeZone}
                        />
                      )}
                    {equipment.kind === "allowed" &&
                      equipment.data.equipment.companyStatus === "ACTIVE" &&
                      equipment.data.equipment.status !== "ARCHIVED" &&
                      work.status === "COMPLETED" &&
                      !work.meter &&
                      work.actualStartAt &&
                      work.actualEndAt && (
                        <div>
                          <MeterRecordDialog
                            locale={locale}
                            equipmentId={equipmentId}
                            timeZone={work.timeZone}
                            resourceName={work.title}
                            work={{
                              id: work.id,
                              startAt: work.actualStartAt,
                              endAt: work.actualEndAt,
                            }}
                          />
                        </div>
                      )}
                    {equipment.kind === "allowed" &&
                      equipment.data.equipment.companyStatus === "ACTIVE" &&
                      equipment.data.equipment.status !== "ARCHIVED" &&
                      work.kind === "SERVICE" &&
                      work.status === "COMPLETED" && (
                        <div>
                          <Button asChild variant="outline">
                            <Link
                              href={`${href}/rules?maintenanceId=${encodeURIComponent(work.id)}`}
                              prefetch={false}
                            >
                              {t.rulesAdvance}
                            </Link>
                          </Button>
                        </div>
                      )}
                    {equipment.kind === "allowed" &&
                      equipment.data.equipment.companyStatus === "ACTIVE" && (
                        <div>
                          <Button asChild variant="outline">
                            <Link
                              href={`/documents/maintenance/${work.id}?equipmentId=${encodeURIComponent(equipmentId)}`}
                              prefetch={false}
                            >
                              {t.documentsAttachments}
                            </Link>
                          </Button>
                        </div>
                      )}
                  </li>
                );
              })}
            </ul>
          )}
          {(offset > 0 || access.data.hasMore) && (
            <div className="flex flex-wrap gap-2">
              {offset > 0 && (
                <Button asChild variant="outline">
                  <Link href={`${href}?offset=${offset - 50}`} prefetch={false}>
                    {t.driverPrevious}
                  </Link>
                </Button>
              )}
              {access.data.hasMore && offset < 10000 && (
                <Button asChild variant="outline">
                  <Link href={`${href}?offset=${offset + 50}`} prefetch={false}>
                    {t.driverNext}
                  </Link>
                </Button>
              )}
            </div>
          )}
        </DetailSection>
      ) : (
        <Alert variant="destructive">
          <AlertDescription>
            {access.kind === "denied"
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
