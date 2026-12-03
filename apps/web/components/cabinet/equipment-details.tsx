import type { fleetEquipmentReadOutput } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import { Alert, AlertDescription, Button, WorkspaceIcon } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import type { z } from "zod";
import { readCalendarRange } from "../../lib/calendar-range";
import { CreateUnavailability } from "./calendar-unavailability";
import {
  DetailField,
  DetailPage,
  DetailRelation,
  DetailSection,
  DetailStatus,
} from "./detail-page";
import {
  DriverAssignmentAction,
  EquipmentAssignmentAction,
} from "./driver-fleet-actions";
import { EquipmentStatusActions } from "./equipment-status-actions";

export function EquipmentDetails({
  locale,
  equipment,
  offset,
  timeZone,
}: {
  locale: Locale;
  equipment: z.infer<typeof fleetEquipmentReadOutput>["equipment"];
  offset: number;
  timeZone: string;
}) {
  const t = messages[locale].workspace;
  const blocked = equipment.companyStatus === "BLOCKED";
  const canUnassign = !blocked && equipment.status !== "ARCHIVED";
  const status = {
    ACTIVE: t.driverEquipmentActive,
    MAINTENANCE: t.driverEquipmentMaintenance,
    ARCHIVED: t.driverEquipmentArchived,
  };
  const category =
    locale === "ru" ? equipment.category.nameRu : equipment.category.nameEn;
  return (
    <DetailPage
      locale={locale}
      backHref="/equipment"
      title={`${equipment.brand} ${equipment.model}`}
      subtitle={category}
      emblem={<WorkspaceIcon name="equipment" />}
      status={
        <DetailStatus
          label={status[equipment.status]}
          active={equipment.status === "ACTIVE"}
        />
      }
      actions={
        <>
          {!blocked && equipment.status !== "ARCHIVED" && (
            <Button asChild>
              <Link href={`/equipment/${equipment.id}/edit`} prefetch={false}>
                <WorkspaceIcon name="edit" />
                {t.equipmentEdit}
              </Link>
            </Button>
          )}
          {canUnassign && (
            <CreateUnavailability
              key={`${equipment.id}:${timeZone}`}
              locale={locale}
              date={readCalendarRange(undefined, "day", timeZone).next}
              timeZone={timeZone}
              equipmentId={equipment.id}
              resourceName={`${equipment.brand} ${equipment.model} · ${equipment.registrationNumber}`}
            />
          )}
          <Button asChild variant="secondary">
            <Link
              href={`/equipment/${equipment.id}/maintenance`}
              prefetch={false}
            >
              <WorkspaceIcon name="requests" />
              {t.maintenanceTitle}
            </Link>
          </Button>
          <Button asChild variant="secondary">
            <Link
              href={`/documents/equipment/${equipment.id}`}
              prefetch={false}
            >
              {t.documentsTitle}
            </Link>
          </Button>
          <Button asChild variant="secondary">
            <Link href="/calendar" prefetch={false}>
              <WorkspaceIcon name="calendar" />
              {t.calendarOpen}
            </Link>
          </Button>
          {!blocked && equipment.status !== "ARCHIVED" && (
            <div className="ml-auto">
              <EquipmentStatusActions
                key={equipment.status}
                locale={locale}
                equipmentId={equipment.id}
                status={equipment.status}
                categoryActive={equipment.category.active}
              />
            </div>
          )}
        </>
      }
    >
      {blocked && (
        <Alert variant="destructive">
          <AlertDescription>{t.companyBlockedHint}</AlertDescription>
        </Alert>
      )}
      <DetailSection title={t.detailInformation}>
        <dl className="grid gap-4 sm:grid-cols-2">
          <DetailField label={t.equipmentBrand}>{equipment.brand}</DetailField>
          <DetailField label={t.equipmentModel}>{equipment.model}</DetailField>
          <DetailField label={t.equipmentNumber}>
            {equipment.registrationNumber}
          </DetailField>
          <DetailField label={t.equipmentCategory}>
            {category}
            {!equipment.category.active && (
              <span className="block text-muted-foreground text-xs">
                {t.driverCategoryInactive}
              </span>
            )}
          </DetailField>
        </dl>
      </DetailSection>
      <DetailSection
        title={t.equipmentDrivers}
        action={
          !blocked &&
          equipment.status === "ACTIVE" &&
          equipment.category.active ? (
            <EquipmentAssignmentAction
              locale={locale}
              equipmentId={equipment.id}
              assignedIds={equipment.drivers.items.map(
                (item) => item.driverUserId,
              )}
            />
          ) : null
        }
      >
        {equipment.drivers.items.length === 0 ? (
          <p className="text-muted-foreground">{t.equipmentDriversEmpty}</p>
        ) : (
          <ul className="orvano-detail-relations divide-y divide-border">
            {equipment.drivers.items.map(({ driver, driverUserId }) => (
              <DetailRelation
                key={driverUserId}
                title={`${driver.firstName} ${driver.lastName}`}
                detail={driver.user.username ? `@${driver.user.username}` : "—"}
                emblem={`${Array.from(driver.firstName)[0] ?? ""}${Array.from(driver.lastName)[0] ?? ""}`.toUpperCase()}
                href={`/drivers/${encodeURIComponent(driverUserId)}`}
                status={
                  <DetailStatus
                    label={
                      driver.status === "ACTIVE"
                        ? t.driverActive
                        : t.driverInactive
                    }
                    active={driver.status === "ACTIVE"}
                  />
                }
                action={
                  canUnassign ? (
                    <DriverAssignmentAction
                      locale={locale}
                      driverUserId={driverUserId}
                      equipmentId={equipment.id}
                      assignedIds={[]}
                    />
                  ) : null
                }
              />
            ))}
          </ul>
        )}
        {(offset > 0 || equipment.drivers.hasMore) && (
          <div className="flex flex-wrap gap-2">
            {offset > 0 && (
              <Button asChild variant="outline">
                <Link
                  href={`/equipment/${equipment.id}?offset=${offset - 50}`}
                  prefetch={false}
                >
                  {t.driverPrevious}
                </Link>
              </Button>
            )}
            {equipment.drivers.hasMore && offset < 10000 && (
              <Button asChild variant="outline">
                <Link
                  href={`/equipment/${equipment.id}?offset=${offset + 50}`}
                  prefetch={false}
                >
                  {t.driverNext}
                </Link>
              </Button>
            )}
          </div>
        )}
      </DetailSection>
    </DetailPage>
  );
}
