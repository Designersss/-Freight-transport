import type { fleetDriverReadOutput } from "@freight/auth/contracts";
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
} from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import type { z } from "zod";
import {
  DriverAssignmentAction,
  DriverRateAction,
} from "./driver-fleet-actions";
import { EndDriverMembership } from "./end-driver-membership";

type Driver = z.infer<typeof fleetDriverReadOutput>["driver"];

export function DriverDetails({
  locale,
  driver,
  mode,
}: {
  locale: Locale;
  driver: Driver;
  mode: "owner" | "driver";
}) {
  const t = messages[locale].workspace;
  const profile = driver.driver;
  const canEdit =
    mode === "owner" &&
    driver.endedAt === null &&
    driver.company.status === "ACTIVE";
  const canAssign = canEdit && profile.status === "ACTIVE";
  const initials = (
    (Array.from(profile.firstName)[0] ?? "") +
    (Array.from(profile.lastName)[0] ?? "")
  ).toUpperCase();
  const formatter = new Intl.DateTimeFormat(
    locale === "ru" ? "ru-RU" : "en-GB",
    { dateStyle: "medium", timeZone: "UTC" },
  );
  function categoryName(category: { nameRu: string; nameEn: string }) {
    return locale === "ru" ? category.nameRu : category.nameEn;
  }
  const equipmentStatus = {
    ACTIVE: t.driverEquipmentActive,
    MAINTENANCE: t.driverEquipmentMaintenance,
    ARCHIVED: t.driverEquipmentArchived,
  };

  return (
    <>
      {driver.company.status === "BLOCKED" && (
        <Alert variant="destructive">
          <AlertDescription>{t.companyBlockedHint}</AlertDescription>
        </Alert>
      )}
      <Card className="min-w-0 border-0">
        <CardHeader>
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <span
              className="movaro-workspace-avatar movaro-workspace-profile-avatar"
              aria-hidden="true"
            >
              {initials}
            </span>
            <div className="min-w-0">
              <h2 className="break-words font-semibold text-lg">
                {profile.firstName} {profile.lastName}
              </h2>
              <p className="break-words text-muted-foreground text-xs">
                {profile.user.username ? `@${profile.user.username}` : "—"}
              </p>
            </div>
            <Badge variant={driver.endedAt ? "outline" : "secondary"}>
              {driver.endedAt
                ? t.driverFormer
                : profile.status === "ACTIVE"
                  ? t.driverActive
                  : t.driverInactive}
            </Badge>
            {mode === "owner" && !driver.endedAt && (
              <Button asChild variant="outline" className="sm:ml-auto">
                <Link href="/calendar" prefetch={false}>
                  {t.calendarOpen}
                </Link>
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="min-w-0">
          <dl className="grid gap-3 sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground text-xs">{t.company}</dt>
              <dd className="break-words">{driver.company.name}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground text-xs">
                {t.driverJoined}
              </dt>
              <dd>{formatter.format(new Date(driver.joinedAt))}</dd>
            </div>
            {driver.endedAt && (
              <div>
                <dt className="text-muted-foreground text-xs">
                  {t.driverEnded}
                </dt>
                <dd>{formatter.format(new Date(driver.endedAt))}</dd>
              </div>
            )}
          </dl>
          {canEdit && (
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <EndDriverMembership
                locale={locale}
                driverUserId={driver.driverUserId}
              />
            </div>
          )}
        </CardContent>
      </Card>
      <section className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold text-base">{t.driverEquipment}</h2>
          {canAssign && (
            <DriverAssignmentAction
              locale={locale}
              driverUserId={driver.driverUserId}
              assignedIds={driver.equipment.map((item) => item.id)}
            />
          )}
        </div>
        <div className="min-w-0">
          {driver.equipment.length === 0 ? (
            <p className="text-muted-foreground">{t.driverEquipmentEmpty}</p>
          ) : (
            <Table className="movaro-workspace-flat-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{t.driverEquipmentName}</TableHead>
                  <TableHead>{t.driverCategory}</TableHead>
                  <TableHead>{t.driverRegistrationNumber}</TableHead>
                  <TableHead>{t.driverStatus}</TableHead>
                  {canEdit && <TableHead />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {driver.equipment.map((item) => (
                  <TableRow
                    key={item.id}
                    data-row-link={mode === "owner" ? "" : undefined}
                  >
                    <TableCell className="font-semibold">
                      {mode === "owner" ? (
                        <Link
                          href={`/equipment/${item.id}`}
                          prefetch={false}
                          data-row-link-target=""
                        >
                          {item.brand} {item.model}
                        </Link>
                      ) : (
                        <span>
                          {item.brand} {item.model}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      {categoryName(item.category)}
                      {!item.category.active && (
                        <p className="text-muted-foreground text-xs">
                          {t.driverCategoryInactive}
                        </p>
                      )}
                    </TableCell>
                    <TableCell>{item.registrationNumber}</TableCell>
                    <TableCell>
                      <Badge variant="outline">
                        {equipmentStatus[item.status]}
                      </Badge>
                    </TableCell>
                    {canEdit && (
                      <TableCell className="text-right" data-row-actions="">
                        <DriverAssignmentAction
                          locale={locale}
                          driverUserId={driver.driverUserId}
                          equipmentId={item.id}
                          assignedIds={[]}
                        />
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </section>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <section className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-semibold text-base">{t.driverRates}</h2>
            {canAssign && (
              <DriverRateAction
                locale={locale}
                driverUserId={driver.driverUserId}
                rates={driver.rates.map(({ category, hourlyRate }) => ({
                  categoryId: category.id,
                  hourlyRate,
                }))}
              />
            )}
          </div>
          <div className="min-w-0">
            {driver.rates.length === 0 ? (
              <p className="text-muted-foreground">{t.driverRatesEmpty}</p>
            ) : (
              <Table className="movaro-workspace-flat-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>{t.driverCategory}</TableHead>
                    <TableHead>{t.driverRate}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {driver.rates.map(({ category, hourlyRate }) => (
                    <TableRow key={category.id}>
                      <TableCell>{categoryName(category)}</TableCell>
                      <TableCell className="tabular-nums">
                        {locale === "ru"
                          ? hourlyRate.replace(".", ",")
                          : hourlyRate}{" "}
                        {t.driverRateUnit}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        </section>
        <Card className="min-w-0 border-0">
          <CardHeader>
            <h2 className="font-semibold">{t.driverEligibility}</h2>
            <p className="text-muted-foreground text-xs">
              {t.driverEligibilityHint}
            </p>
          </CardHeader>
          <CardContent className="min-w-0">
            {driver.eligibleCategories.length === 0 ? (
              <p className="text-muted-foreground">
                {t.driverEligibilityEmpty}
              </p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {driver.eligibleCategories.map((category) => (
                  <li key={category.id} className="min-w-0 max-w-full">
                    <Badge
                      variant="secondary"
                      className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
                    >
                      {categoryName(category)}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
