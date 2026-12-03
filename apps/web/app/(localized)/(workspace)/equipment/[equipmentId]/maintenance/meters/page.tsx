import { isLocale, messages } from "@freight/i18n";
import { Alert, AlertDescription, Button } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import {
  DetailField,
  DetailPage,
  DetailSection,
} from "../../../../../../../components/cabinet/detail-page";
import { MeterRecordDialog } from "../../../../../../../components/cabinet/meter-record-dialog";
import {
  readFleetPageOffset,
  readWorkspaceAccess,
  readWorkspaceEquipment,
  readWorkspaceMeters,
} from "../../../../../../../lib/workspace-access";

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
  if (session.kind === "anonymous" || equipment.kind === "anonymous")
    redirect("/login");
  const access =
    equipment.kind === "allowed"
      ? await readWorkspaceMeters(equipmentId, offset)
      : equipment;
  if (access.kind === "anonymous") redirect("/login");
  const backHref = `/equipment/${encodeURIComponent(equipmentId)}/maintenance`;
  const href = `${backHref}/meters`;
  const timeZone =
    session.kind === "allowed" ? session.profile.timeZone : "UTC";
  const dates = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  });
  const numbers = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const formatDate = (value: string | null) =>
    value ? dates.format(new Date(value)) : t.maintenanceNotRecorded;
  const formatValue = (value: string | null) =>
    value === null ? t.maintenanceNotRecorded : numbers.format(Number(value));
  const resourceName =
    equipment.kind === "allowed"
      ? `${equipment.data.equipment.brand} ${equipment.data.equipment.model}`
      : "";
  return (
    <DetailPage
      locale={locale}
      backHref={backHref}
      title={t.metersTitle}
      {...(resourceName ? { subtitle: resourceName } : {})}
    >
      {access.kind === "allowed" && session.kind === "allowed" ? (
        <>
          <DetailSection
            title={t.metersCurrent}
            action={
              equipment.kind === "allowed" &&
              equipment.data.equipment.companyStatus === "ACTIVE" &&
              equipment.data.equipment.status !== "ARCHIVED" ? (
                <MeterRecordDialog
                  locale={locale}
                  equipmentId={equipmentId}
                  resourceName={resourceName}
                  timeZone={timeZone}
                />
              ) : null
            }
          >
            <dl className="grid gap-4 sm:grid-cols-2">
              <DetailField label={t.metersOdometer}>
                <span className="block font-semibold text-lg tabular-nums">
                  {formatValue(access.data.current.odometerKm)}
                </span>
                {access.data.current.odometerMeasuredAt && (
                  <span className="block text-muted-foreground text-xs">
                    {formatDate(access.data.current.odometerMeasuredAt)}
                  </span>
                )}
              </DetailField>
              <DetailField label={t.metersHours}>
                <span className="block font-semibold text-lg tabular-nums">
                  {formatValue(access.data.current.engineHours)}
                </span>
                {access.data.current.engineHoursMeasuredAt && (
                  <span className="block text-muted-foreground text-xs">
                    {formatDate(access.data.current.engineHoursMeasuredAt)}
                  </span>
                )}
              </DetailField>
            </dl>
          </DetailSection>
          <DetailSection title={t.metersHistory}>
            <p className="text-muted-foreground text-xs">
              {t.metersTimeZone} {timeZone}
            </p>
            {access.data.items.length === 0 ? (
              <p className="text-muted-foreground">{t.metersEmpty}</p>
            ) : (
              <ul className="divide-y divide-border">
                {access.data.items.map((reading) => (
                  <li key={reading.id} className="flex flex-col gap-3 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold">
                        {formatDate(reading.measuredAt)}
                      </p>
                      {reading.maintenanceId && (
                        <p className="text-muted-foreground text-xs">
                          {t.metersLinked}
                        </p>
                      )}
                    </div>
                    <dl className="grid gap-3 sm:grid-cols-2">
                      <DetailField label={t.metersOdometer}>
                        {formatValue(reading.odometerKm)}
                      </DetailField>
                      <DetailField label={t.metersHours}>
                        {formatValue(reading.engineHours)}
                      </DetailField>
                    </dl>
                  </li>
                ))}
              </ul>
            )}
            {(offset > 0 || access.data.hasMore) && (
              <div className="flex flex-wrap gap-2">
                {offset > 0 && (
                  <Button asChild variant="outline">
                    <Link
                      href={`${href}?offset=${offset - 50}`}
                      prefetch={false}
                    >
                      {t.driverPrevious}
                    </Link>
                  </Button>
                )}
                {access.data.hasMore && offset < 10000 && (
                  <Button asChild variant="outline">
                    <Link
                      href={`${href}?offset=${offset + 50}`}
                      prefetch={false}
                    >
                      {t.driverNext}
                    </Link>
                  </Button>
                )}
              </div>
            )}
          </DetailSection>
        </>
      ) : (
        <Alert variant="destructive">
          <AlertDescription>
            {access.kind === "denied"
              ? t.companyDenied
              : access.kind === "limited"
                ? messages[locale].auth.limited
                : t.metersFailed}
          </AlertDescription>
        </Alert>
      )}
    </DetailPage>
  );
}
