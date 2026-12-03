import type { fleetMaintenanceReadOutput } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import { Button } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import type { z } from "zod";
import { DetailField } from "./detail-page";
import { MaintenanceActions } from "./maintenance-actions";
import { MeterRecordDialog } from "./meter-record-dialog";

type Work = z.infer<typeof fleetMaintenanceReadOutput>["work"];

export function MaintenanceWorkDetails({
  locale,
  equipmentId,
  work,
  timeZone,
  canWrite,
  canReadFiles,
}: {
  locale: Locale;
  equipmentId: string;
  work: Work;
  timeZone: string;
  canWrite: boolean;
  canReadFiles: boolean;
}) {
  const t = messages[locale].workspace;
  const href = `/equipment/${encodeURIComponent(equipmentId)}/maintenance`;
  const formatter = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: work.timeZone,
  });
  const formatDate = (value: string | null) =>
    value ? formatter.format(new Date(value)) : t.maintenanceNotRecorded;
  return (
    <>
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
      {canWrite && (
          <MaintenanceActions
            key={work.revision}
            locale={locale}
            equipmentId={equipmentId}
            work={work}
            timeZone={timeZone}
          />
        )}
      {canWrite &&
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
      {canWrite &&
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
      {canReadFiles && (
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
    </>
  );
}
