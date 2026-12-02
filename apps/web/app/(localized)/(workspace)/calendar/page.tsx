import type {
  FleetCalendarCommand,
  fleetCalendarListOutput,
} from "@freight/auth/contracts";
import { isLocale, type Locale, messages } from "@freight/i18n";
import { Alert, AlertDescription, Button, PageLayout } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import type { z } from "zod";
import { CalendarGrid } from "../../../../components/cabinet/calendar-grid";
import { CalendarMiniMonth } from "../../../../components/cabinet/calendar-mini-month";
import { CalendarResourceFilter } from "../../../../components/cabinet/calendar-resource-filter";
import { CalendarToolbar } from "../../../../components/cabinet/calendar-toolbar";
import {
  CreateUnavailability,
  ReleaseUnavailability,
} from "../../../../components/cabinet/calendar-unavailability";
import { readCalendarRange } from "../../../../lib/calendar-range";
import {
  readFleetPageOffset,
  readWorkspaceAccess,
  readWorkspaceCalendar,
  readWorkspaceCompany,
  readWorkspaceDriver,
  readWorkspaceEquipment,
} from "../../../../lib/workspace-access";

type CalendarEvent = z.infer<typeof fleetCalendarListOutput>["items"][number];

function eventLabel(event: CalendarEvent, locale: Locale) {
  const t = messages[locale].workspace;
  const labels = {
    BOOKING: t.calendarBooking,
    UNAVAILABILITY: t.calendarUnavailability,
    DRIVER_BOOKING: t.calendarDriverBooking,
    DRIVER_BUSY: t.calendarDriverBusy,
    MY_BOOKING: t.calendarMyBooking,
  };
  return labels[event.kind];
}

function eventName(event: CalendarEvent) {
  return "equipment" in event
    ? `${event.equipment.brand} ${event.equipment.model} · ${event.equipment.registrationNumber}`
    : "driver" in event
      ? `${event.driver.firstName} ${event.driver.lastName}`
      : event.companyName;
}

function eventKey(event: CalendarEvent) {
  return "id" in event
    ? event.id
    : `${event.driverUserId}:${event.startAt}:${event.endAt}`;
}

function EventRow({
  event,
  locale,
  canManage,
  timeZone,
}: {
  event: CalendarEvent;
  locale: Locale;
  canManage: boolean;
  timeZone: string;
}) {
  const formatter = new Intl.DateTimeFormat(
    locale === "ru" ? "ru-RU" : "en-GB",
    { dateStyle: "medium", timeStyle: "short", timeZone },
  );
  return (
    <li
      id={`calendar-event-${eventKey(event)}`}
      tabIndex={-1}
      className="flex min-w-0 scroll-mt-4 flex-col gap-2 border-b py-3 last:border-b-0 sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-4"
    >
      <div className="min-w-0 space-y-1">
        <p className="break-words font-semibold">{eventName(event)}</p>
        <p className="text-muted-foreground">{eventLabel(event, locale)}</p>
        {"reason" in event && event.reason && (
          <p className="break-words text-muted-foreground">{event.reason}</p>
        )}
      </div>
      <div className="space-y-1 tabular-nums">
        <p>
          <time dateTime={event.startAt}>
            {formatter.format(new Date(event.startAt))}
          </time>
          {" — "}
          <time dateTime={event.endAt}>
            {formatter.format(new Date(event.endAt))}
          </time>
        </p>
        <p className="text-muted-foreground text-xs">{timeZone}</p>
        {canManage &&
          event.kind === "UNAVAILABILITY" &&
          Date.parse(event.endAt) > Date.now() && (
            <ReleaseUnavailability
              locale={locale}
              equipmentId={event.equipmentId}
              id={event.id}
              resourceName={eventName(event)}
            />
          )}
      </div>
    </li>
  );
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    date?: string | string[];
    period?: string | string[];
    view?: string | string[];
    offset?: string | string[];
    resource?: string | string[];
  }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const session = await readWorkspaceAccess();
  if (session.kind === "anonymous") redirect("/login");
  if (session.kind !== "allowed" || session.profile.role === "DISPATCHER") {
    return (
      <PageLayout title={t.calendar}>
        <Alert variant="destructive">
          <AlertDescription>
            {session.kind === "allowed" || session.kind === "denied"
              ? t.calendarDenied
              : t.calendarFailed}
          </AlertDescription>
        </Alert>
      </PageLayout>
    );
  }
  const query = await searchParams;
  const isOwner = session.profile.role === "COMPANY_OWNER";
  const view = isOwner
    ? query.view === "drivers"
      ? "drivers"
      : "equipment"
    : "mine";
  const timeZone = session.profile.timeZone;
  const range = readCalendarRange(query.date, query.period, timeZone);
  const offset = readFleetPageOffset(query.offset);
  const resource =
    isOwner && typeof query.resource === "string" ? query.resource : "";
  const scope: Extract<
    FleetCalendarCommand,
    { action: "calendar-list" }
  >["scope"] =
    view === "equipment"
      ? { view, ...(resource ? { equipmentId: resource } : {}) }
      : view === "drivers"
        ? { view, ...(resource ? { driverUserId: resource } : {}) }
        : { view };
  const [access, company, equipment, driver] = await Promise.all([
    readWorkspaceCalendar({
      action: "calendar-list",
      startAt: range.startAt,
      endAt: range.endAt,
      offset,
      scope,
    }),
    view === "equipment" ? readWorkspaceCompany() : null,
    view === "equipment" && resource ? readWorkspaceEquipment(resource) : null,
    view === "drivers" && resource ? readWorkspaceDriver(resource) : null,
  ]);
  const machine =
    equipment?.kind === "allowed" ? equipment.data.equipment : null;
  const member = driver?.kind === "allowed" ? driver.driver.driver : null;
  const resourceName = machine
    ? `${machine.brand} ${machine.model} · ${machine.registrationNumber}`
    : member
      ? `${member.firstName} ${member.lastName}`
      : resource
        ? t.calendarResourceMissing
        : "";
  const canManage =
    access.kind === "allowed" &&
    company?.kind === "allowed" &&
    company.company.status === "ACTIVE";
  if (access.kind === "anonymous") redirect("/login");
  const href = (
    date = range.date,
    period = range.period,
    nextView = view,
    page = 0,
    nextResource = nextView === view ? resource : "",
  ) =>
    `/calendar?date=${date}&period=${period}&view=${nextView}&offset=${page}${nextResource ? `&resource=${encodeURIComponent(nextResource)}` : ""}`;
  return (
    <PageLayout title={t.calendar}>
      <div className="flex min-w-0 flex-col gap-4">
        <p className="-mt-2 text-muted-foreground">
          {isOwner ? t.calendarDescription : t.calendarMyDescription}
        </p>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          {isOwner && (
            <div className="flex flex-wrap gap-2">
              {(["equipment", "drivers"] as const).map((item) => (
                <Button
                  asChild
                  key={item}
                  variant={view === item ? "default" : "outline"}
                >
                  <Link
                    href={href(range.date, range.period, item)}
                    prefetch={false}
                    aria-current={view === item ? "page" : undefined}
                  >
                    {item === "equipment"
                      ? t.calendarEquipment
                      : t.calendarDrivers}
                  </Link>
                </Button>
              ))}
            </div>
          )}
          {view !== "mine" && (
            <div className="grid min-w-0 grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center">
              <CalendarResourceFilter
                key={view}
                locale={locale}
                view={view}
                selected={resource}
                label={resourceName}
                href={href(range.date, range.period, view, 0, "")}
              />
              {resource && (
                <Button asChild variant="outline">
                  <Link
                    href={href(range.date, range.period, view, 0, "")}
                    prefetch={false}
                  >
                    {t.calendarClearFilter}
                  </Link>
                </Button>
              )}
              {canManage && machine && machine.status !== "ARCHIVED" && (
                <CreateUnavailability
                  key={`${machine.id}:${range.date}:${timeZone}`}
                  locale={locale}
                  equipmentId={machine.id}
                  resourceName={resourceName}
                  date={range.date}
                  timeZone={timeZone}
                />
              )}
            </div>
          )}
        </div>
        <CalendarToolbar
          locale={locale}
          range={range}
          href={href}
          timeZone={timeZone}
        />
        <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[224px_minmax(0,1fr)]">
          <section
            aria-label={t.calendarDateNavigation}
            className="min-w-0 rounded-xl border bg-card p-3"
          >
            <CalendarMiniMonth
              key={range.date}
              locale={locale}
              date={range.date}
              today={range.today}
              href={href()}
            />
          </section>
          <div className="flex min-w-0 flex-col gap-4">
            {access.kind !== "allowed" ? (
              <Alert variant="destructive">
                <AlertDescription>
                  {access.kind === "limited"
                    ? messages[locale].auth.limited
                    : access.kind === "denied"
                      ? t.calendarDenied
                      : access.kind === "missing"
                        ? t.calendarResourceMissing
                        : t.calendarFailed}
                </AlertDescription>
              </Alert>
            ) : (
              <>
                {offset === 0 && !access.data.hasMore ? (
                  <CalendarGrid
                    date={range.date}
                    period={range.period}
                    locale={locale}
                    label={t.calendarGrid}
                    timeZone={timeZone}
                    events={access.data.items.map((event) => ({
                      id: eventKey(event),
                      title: `${eventLabel(event, locale)} · ${eventName(event)}`,
                      start: event.startAt,
                      end: event.endAt,
                      kind: event.kind,
                    }))}
                  />
                ) : (
                  <p className="hidden text-muted-foreground lg:block">
                    {t.calendarGridTooMany}
                  </p>
                )}
                {access.data.items.length === 0 ? (
                  <div className="movaro-workspace-empty">
                    <p className="font-semibold">{t.calendarEmpty}</p>
                  </div>
                ) : (
                  <ul className="min-w-0 [overflow-wrap:anywhere]">
                    {access.data.items.map((event) => (
                      <EventRow
                        key={eventKey(event)}
                        locale={locale}
                        event={event}
                        canManage={canManage}
                        timeZone={timeZone}
                      />
                    ))}
                  </ul>
                )}
                {(offset > 0 || access.data.hasMore) && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-muted-foreground text-xs">
                      {t.driverPage} {offset / 50 + 1}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {offset > 0 && (
                        <Button asChild variant="outline">
                          <Link
                            href={href(
                              range.date,
                              range.period,
                              view,
                              offset - 50,
                            )}
                            prefetch={false}
                          >
                            {t.driverPrevious}
                          </Link>
                        </Button>
                      )}
                      {access.data.hasMore && offset < 10000 && (
                        <Button asChild variant="outline">
                          <Link
                            href={href(
                              range.date,
                              range.period,
                              view,
                              offset + 50,
                            )}
                            prefetch={false}
                          >
                            {t.driverNext}
                          </Link>
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </PageLayout>
  );
}
