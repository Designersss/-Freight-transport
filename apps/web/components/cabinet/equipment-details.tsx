import type { fleetEquipmentReadOutput } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkspaceIcon,
} from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import type { z } from "zod";
import {
  DriverAssignmentAction,
  EquipmentAssignmentAction,
} from "./driver-fleet-actions";
import { EquipmentStatusActions } from "./equipment-status-actions";

export function EquipmentDetails({
  locale,
  equipment,
  offset,
}: {
  locale: Locale;
  equipment: z.infer<typeof fleetEquipmentReadOutput>["equipment"];
  offset: number;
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
    <>
      {blocked && (
        <Alert variant="destructive">
          <AlertDescription>{t.companyBlockedHint}</AlertDescription>
        </Alert>
      )}
      <Card className="min-w-0 border-0">
        <CardHeader>
          <div className="flex flex-wrap items-center gap-3">
            <span className="movaro-workspace-avatar movaro-workspace-profile-avatar">
              <WorkspaceIcon name="equipment" />
            </span>
            <h2 className="min-w-0 font-semibold text-lg [overflow-wrap:anywhere]">
              {equipment.brand} {equipment.model}
            </h2>
            <Badge variant="outline">{status[equipment.status]}</Badge>
            <Button asChild variant="outline" className="sm:ml-auto">
              <Link
                href={`/calendar?view=equipment&resource=${encodeURIComponent(equipment.id)}`}
                prefetch={false}
              >
                {t.calendarOpen}
              </Link>
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-3 sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground text-xs">
                {t.equipmentCategory}
              </dt>
              <dd className="break-words [overflow-wrap:anywhere]">
                {category}
              </dd>
              {!equipment.category.active && (
                <dd className="text-muted-foreground text-xs">
                  {t.driverCategoryInactive}
                </dd>
              )}
            </div>
            <div>
              <dt className="text-muted-foreground text-xs">
                {t.equipmentNumber}
              </dt>
              <dd className="break-words [overflow-wrap:anywhere]">
                {equipment.registrationNumber}
              </dd>
            </div>
          </dl>
          {!blocked && equipment.status !== "ARCHIVED" && (
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <Button asChild variant="outline">
                <Link href={`/equipment/${equipment.id}/edit`} prefetch={false}>
                  {t.equipmentEdit}
                </Link>
              </Button>
              <EquipmentStatusActions
                key={equipment.status}
                locale={locale}
                equipmentId={equipment.id}
                status={equipment.status}
                categoryActive={equipment.category.active}
              />
            </div>
          )}
        </CardContent>
      </Card>
      <section className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold text-base">{t.equipmentDrivers}</h2>
          {!blocked &&
            equipment.status === "ACTIVE" &&
            equipment.category.active && (
              <EquipmentAssignmentAction
                locale={locale}
                equipmentId={equipment.id}
                assignedIds={equipment.drivers.items.map(
                  (item) => item.driverUserId,
                )}
              />
            )}
        </div>
        {equipment.drivers.items.length === 0 ? (
          <p className="text-muted-foreground">{t.equipmentDriversEmpty}</p>
        ) : (
          <Table className="movaro-workspace-flat-table">
            <TableHeader>
              <TableRow>
                <TableHead>{t.driverName}</TableHead>
                <TableHead>{t.driverUsername}</TableHead>
                <TableHead>{t.driverStatus}</TableHead>
                {canUnassign && <TableHead />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {equipment.drivers.items.map(({ driver, driverUserId }) => (
                <TableRow key={driverUserId}>
                  <TableCell>
                    <Link
                      href={`/drivers/${encodeURIComponent(driverUserId)}`}
                      prefetch={false}
                      className="font-semibold hover:underline"
                    >
                      {driver.firstName} {driver.lastName}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {driver.user.username ? `@${driver.user.username}` : "—"}
                  </TableCell>
                  <TableCell>
                    {driver.status === "ACTIVE"
                      ? t.driverActive
                      : t.driverInactive}
                  </TableCell>
                  {canUnassign && (
                    <TableCell className="text-right">
                      <DriverAssignmentAction
                        locale={locale}
                        driverUserId={driverUserId}
                        equipmentId={equipment.id}
                        assignedIds={[]}
                      />
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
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
      </section>
    </>
  );
}
