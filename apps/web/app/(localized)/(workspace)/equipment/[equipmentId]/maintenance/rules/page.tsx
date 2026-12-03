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
} from "../../../../../../../components/cabinet/detail-page";
import { MaintenanceRuleDialog } from "../../../../../../../components/cabinet/maintenance-rule-dialog";
import {
  readFleetPageOffset,
  readWorkspaceEquipment,
  readWorkspaceMaintenanceRules,
  readWorkspaceMaintenanceWork,
} from "../../../../../../../lib/workspace-access";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ equipmentId: string }>;
  searchParams: Promise<{
    offset?: string | string[];
    maintenanceId?: string | string[];
  }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const { equipmentId } = await params;
  const query = await searchParams;
  const offset = readFleetPageOffset(query.offset);
  const equipment = await readWorkspaceEquipment(equipmentId);
  if (equipment.kind === "anonymous") redirect("/login");
  const access =
    equipment.kind === "allowed"
      ? await readWorkspaceMaintenanceRules(equipmentId, offset)
      : equipment;
  if (access.kind === "anonymous") redirect("/login");
  const canWrite =
    equipment.kind === "allowed" &&
    equipment.data.equipment.companyStatus === "ACTIVE" &&
    equipment.data.equipment.status !== "ARCHIVED";
  const chosen =
    canWrite &&
    access.kind === "allowed" &&
    typeof query.maintenanceId === "string"
      ? await readWorkspaceMaintenanceWork(equipmentId, query.maintenanceId)
      : null;
  if (chosen?.kind === "anonymous") redirect("/login");
  const selected =
    chosen?.kind === "allowed" &&
    chosen.data.work.kind === "SERVICE" &&
    chosen.data.work.status === "COMPLETED" &&
    chosen.data.work.actualEndAt
      ? chosen.data.work
      : null;
  const backHref = `/equipment/${encodeURIComponent(equipmentId)}/maintenance`;
  const href = `${backHref}/rules`;
  const pageHref = (next: number) =>
    `${href}?offset=${next}${selected ? `&maintenanceId=${encodeURIComponent(selected.id)}` : ""}`;
  const units = {
    DAYS: t.rulesDays,
    MONTHS: t.rulesMonths,
    ODOMETER: t.rulesKm,
    ENGINE_HOURS: t.rulesHours,
  };
  const numbers = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  const formatValue = (value: string) => numbers.format(Number(value));
  return (
    <DetailPage
      locale={locale}
      backHref={backHref}
      title={t.rulesTitle}
      {...(equipment.kind === "allowed"
        ? {
            subtitle: `${equipment.data.equipment.brand} ${equipment.data.equipment.model}`,
          }
        : {})}
    >
      {access.kind === "allowed" ? (
        <>
          {canWrite && (
            <DetailSection title={t.rulesSelectedWork}>
              {selected ? (
                <>
                  <p className="font-semibold [overflow-wrap:anywhere]">
                    {selected.title}
                  </p>
                  {selected.actualEndAt && (
                    <p className="text-muted-foreground text-xs">
                      {new Intl.DateTimeFormat(locale, {
                        dateStyle: "medium",
                        timeStyle: "short",
                        timeZone: selected.timeZone,
                      }).format(new Date(selected.actualEndAt))}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-muted-foreground">
                  {query.maintenanceId
                    ? t.rulesWorkUnavailable
                    : t.rulesChooseWork}
                </p>
              )}
              <div>
                <Button asChild variant="outline">
                  <Link href={backHref} prefetch={false}>
                    {t.rulesChooseAnother}
                  </Link>
                </Button>
              </div>
            </DetailSection>
          )}
          <DetailSection
            title={t.rulesTitle}
            action={
              canWrite ? (
                <MaintenanceRuleDialog
                  locale={locale}
                  equipmentId={equipmentId}
                  action="create"
                  rule={null}
                  selectedWorkId={null}
                />
              ) : null
            }
          >
            {access.data.items.length === 0 ? (
              <p className="text-muted-foreground">{t.rulesEmpty}</p>
            ) : (
              <ul className="divide-y divide-border">
                {access.data.items.map((rule) => {
                  const dateUnit =
                    rule.unit === "DAYS" || rule.unit === "MONTHS";
                  const alreadyUsed =
                    selected !== null && rule.lastMaintenanceId === selected.id;
                  const missingMeter =
                    selected !== null &&
                    ((rule.unit === "ODOMETER" &&
                      selected.meter?.odometerKm == null) ||
                      (rule.unit === "ENGINE_HOURS" &&
                        selected.meter?.engineHours == null));
                  return (
                    <li
                      key={rule.id}
                      className="flex min-w-0 flex-col gap-3 py-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-semibold [overflow-wrap:anywhere]">
                          {rule.title}
                        </p>
                        <DetailStatus
                          label={
                            rule.archivedAt
                              ? t.driverEquipmentArchived
                              : t.driverEquipmentActive
                          }
                          active={!rule.archivedAt}
                        />
                      </div>
                      <dl className="grid gap-3 sm:grid-cols-2">
                        <DetailField label={t.rulesInterval}>
                          {formatValue(rule.interval)} · {units[rule.unit]}
                        </DetailField>
                        <DetailField
                          label={dateUnit ? t.rulesDueDate : t.rulesDueValue}
                        >
                          {dateUnit
                            ? rule.dueDate
                              ? date.format(
                                  new Date(`${rule.dueDate}T00:00:00.000Z`),
                                )
                              : t.maintenanceNotRecorded
                            : rule.dueValue === null
                              ? t.maintenanceNotRecorded
                              : `${formatValue(rule.dueValue)} · ${units[rule.unit]}`}
                        </DetailField>
                        <DetailField label={t.rulesWarningValue}>
                          {formatValue(rule.warning)} ·{" "}
                          {dateUnit ? t.rulesDays : units[rule.unit]}
                        </DetailField>
                        <DetailField label={t.rulesCycle}>
                          {rule.cycle}
                        </DetailField>
                      </dl>
                      {canWrite && !rule.archivedAt && (
                        <div
                          key={rule.revision}
                          className="flex flex-col gap-2"
                        >
                          <div className="flex flex-wrap gap-2">
                            <MaintenanceRuleDialog
                              locale={locale}
                              equipmentId={equipmentId}
                              action="edit"
                              rule={rule}
                              selectedWorkId={null}
                            />
                            {selected && !alreadyUsed && !missingMeter && (
                              <MaintenanceRuleDialog
                                locale={locale}
                                equipmentId={equipmentId}
                                action="advance"
                                rule={rule}
                                selectedWorkId={selected.id}
                              />
                            )}
                            <MaintenanceRuleDialog
                              locale={locale}
                              equipmentId={equipmentId}
                              action="archive"
                              rule={rule}
                              selectedWorkId={null}
                            />
                          </div>
                          {alreadyUsed ? (
                            <p className="text-muted-foreground text-xs">
                              {t.rulesAlreadyUsed}
                            </p>
                          ) : missingMeter ? (
                            <p className="text-muted-foreground text-xs">
                              {t.rulesMissingMeter}
                            </p>
                          ) : null}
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
                    <Link href={pageHref(offset - 50)} prefetch={false}>
                      {t.driverPrevious}
                    </Link>
                  </Button>
                )}
                {access.data.hasMore && offset < 10000 && (
                  <Button asChild variant="outline">
                    <Link href={pageHref(offset + 50)} prefetch={false}>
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
                : t.rulesFailed}
          </AlertDescription>
        </Alert>
      )}
    </DetailPage>
  );
}
