import type { fleetDriverReadOutput } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  WorkspaceIcon,
} from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import type { z } from "zod";
import {
  DetailField,
  DetailPage,
  DetailRelation,
  DetailSection,
  DetailStatus,
} from "./detail-page";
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

  const name = `${profile.firstName} ${profile.lastName}`;
  const username = profile.user.username ? `@${profile.user.username}` : "—";
  return (
    <DetailPage
      locale={locale}
      backHref={mode === "owner" ? "/drivers" : "/companies"}
      title={mode === "owner" ? name : driver.company.name}
      subtitle={mode === "owner" ? username : name}
      emblem={mode === "owner" ? initials : <WorkspaceIcon name="company" />}
      status={
        <DetailStatus
          label={
            driver.endedAt
              ? t.driverFormer
              : profile.status === "ACTIVE"
                ? t.driverActive
                : t.driverInactive
          }
          active={!driver.endedAt && profile.status === "ACTIVE"}
        />
      }
      actions={
        <>
          {driver.company.status === "ACTIVE" && (
            <Button asChild variant="secondary">
              <Link
                href={
                  mode === "owner"
                    ? `/documents/driver/${encodeURIComponent(driver.driverUserId)}`
                    : `/documents/driver/${encodeURIComponent(driver.driverUserId)}?companyId=${encodeURIComponent(driver.company.id)}`
                }
                prefetch={false}
              >
                {t.documentsTitle}
              </Link>
            </Button>
          )}
          {mode === "owner" && !driver.endedAt && (
            <>
              <Button asChild variant="secondary">
                <Link href="/calendar" prefetch={false}>
                  <WorkspaceIcon name="calendar" />
                  {t.calendarOpen}
                </Link>
              </Button>
              {canEdit && (
                <div className="ml-auto">
                  <EndDriverMembership
                    locale={locale}
                    driverUserId={driver.driverUserId}
                  />
                </div>
              )}
            </>
          )}
        </>
      }
    >
      {driver.company.status === "BLOCKED" && (
        <Alert variant="destructive">
          <AlertDescription>{t.companyBlockedHint}</AlertDescription>
        </Alert>
      )}
      <DetailSection title={t.detailInformation}>
        <dl className="grid gap-4 sm:grid-cols-2">
          {mode === "owner" ? (
            <DetailField label={t.company}>{driver.company.name}</DetailField>
          ) : (
            <DetailField label={t.driverUsername}>{username}</DetailField>
          )}
          <DetailField label={t.driverJoined}>
            {formatter.format(new Date(driver.joinedAt))}
          </DetailField>
          {driver.endedAt && (
            <DetailField label={t.driverEnded}>
              {formatter.format(new Date(driver.endedAt))}
            </DetailField>
          )}
        </dl>
      </DetailSection>
      <DetailSection
        title={t.driverEquipment}
        action={
          canAssign ? (
            <DriverAssignmentAction
              locale={locale}
              driverUserId={driver.driverUserId}
              assignedIds={driver.equipment.map((item) => item.id)}
            />
          ) : null
        }
      >
        {driver.equipment.length === 0 ? (
          <p className="text-muted-foreground">{t.driverEquipmentEmpty}</p>
        ) : (
          <ul className="orvano-detail-relations divide-y divide-border">
            {driver.equipment.map((item) => (
              <DetailRelation
                key={item.id}
                title={`${item.brand} ${item.model}`}
                emblem={<WorkspaceIcon name="equipment" />}
                detail={
                  <>
                    <span>{item.registrationNumber}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{categoryName(item.category)}</span>
                    {!item.category.active && (
                      <span className="block">{t.driverCategoryInactive}</span>
                    )}
                  </>
                }
                {...(mode === "owner"
                  ? { href: `/equipment/${item.id}` }
                  : driver.company.status === "ACTIVE" &&
                      item.status !== "ARCHIVED"
                    ? {
                        href: `/documents/equipment/${item.id}?companyId=${encodeURIComponent(driver.company.id)}`,
                      }
                    : {})}
                status={
                  <DetailStatus
                    label={equipmentStatus[item.status]}
                    active={item.status === "ACTIVE"}
                  />
                }
                action={
                  canEdit ? (
                    <DriverAssignmentAction
                      locale={locale}
                      driverUserId={driver.driverUserId}
                      equipmentId={item.id}
                      assignedIds={[]}
                    />
                  ) : null
                }
              />
            ))}
          </ul>
        )}
      </DetailSection>
      <DetailSection
        title={t.driverRates}
        action={
          canAssign ? (
            <DriverRateAction
              locale={locale}
              driverUserId={driver.driverUserId}
              rates={driver.rates.map(({ category, hourlyRate }) => ({
                categoryId: category.id,
                hourlyRate,
              }))}
            />
          ) : null
        }
      >
        {driver.rates.length === 0 ? (
          <p className="text-muted-foreground">{t.driverRatesEmpty}</p>
        ) : (
          <dl className="divide-y divide-border">
            {driver.rates.map(({ category, hourlyRate }) => (
              <div
                key={category.id}
                className="flex flex-wrap items-baseline justify-between gap-2 py-2"
              >
                <dt className="min-w-0 [overflow-wrap:anywhere]">
                  {categoryName(category)}
                </dt>
                <dd className="font-medium tabular-nums">
                  {locale === "ru" ? hourlyRate.replace(".", ",") : hourlyRate}{" "}
                  {t.driverRateUnit}
                </dd>
              </div>
            ))}
          </dl>
        )}
        <div className="flex min-w-0 flex-col gap-2 border-border border-t pt-3">
          <h3 className="font-medium text-sm">{t.driverEligibility}</h3>
          <p className="text-muted-foreground text-xs">
            {t.driverEligibilityHint}
          </p>
          {driver.eligibleCategories.length === 0 ? (
            <p className="text-muted-foreground">{t.driverEligibilityEmpty}</p>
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
        </div>
      </DetailSection>
    </DetailPage>
  );
}
