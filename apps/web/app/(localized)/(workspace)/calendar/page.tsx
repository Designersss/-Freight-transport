import type { fleetCalendarListOutput } from "@freight/auth/contracts";
import { isLocale, type Locale, messages } from "@freight/i18n";
import { Alert, AlertDescription, Button, PageLayout } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import type { z } from "zod";
import { CalendarGrid } from "../../../../components/cabinet/calendar-grid";
import { CalendarMiniMonth } from "../../../../components/cabinet/calendar-mini-month";
import { CalendarSidebar } from "../../../../components/cabinet/calendar-sidebar";
import { CalendarToolbar } from "../../../../components/cabinet/calendar-toolbar";
import { ReleaseUnavailability } from "../../../../components/cabinet/calendar-unavailability";
import { readCalendarRange } from "../../../../lib/calendar-range";
import {
  readWorkspaceAccess,
  readWorkspaceCalendar,
  readWorkspaceCompany,
} from "../../../../lib/workspace-access";

type CalendarEvent = z.infer<typeof fleetCalendarListOutput>["items"][number];

function eventLabel(kind: CalendarEvent["kind"], locale: Locale) {
  const t = messages[locale].workspace;
  const labels = {
    BOOKING: t.calendarBooking,
    UNAVAILABILITY: t.calendarUnavailability,
    DRIVER_BOOKING: t.calendarDriverBooking,
    DRIVER_BUSY: t.calendarDriverBusy,
    MY_BOOKING: t.calendarMyBooking,
  };
  return labels[kind];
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
      className="flex min-w-0 scroll-mt-4 flex-col gap-3 rounded-xl border border-transparent bg-card p-3 focus-visible:outline-2 focus-visible:outline-ring sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-4"
    >
      <div className="min-w-0 space-y-1">
        <p className="break-words font-semibold">{eventName(event)}</p>
        <p
          className="orvano-calendar-kind w-fit max-w-full rounded-md px-2 py-1 text-xs font-medium"
          data-event-kind={event.kind}
        >
          {"maintenanceId" in event && event.maintenanceId
            ? messages[locale].workspace.maintenanceTitle
            : eventLabel(event.kind, locale)}
        </p>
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
        {"maintenanceId" in event && event.maintenanceId ? (
          <Button asChild variant="outline">
            <Link
              href={`/equipment/${event.equipmentId}/maintenance/${event.maintenanceId}`}
              prefetch={false}
            >
              {messages[locale].workspace.maintenanceTitle}
            </Link>
          </Button>
        ) : null}
        {canManage &&
          event.kind === "UNAVAILABILITY" &&
          !event.maintenanceId &&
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
  const kinds: CalendarEvent["kind"][] = isOwner
    ? ["BOOKING", "DRIVER_BOOKING", "UNAVAILABILITY", "DRIVER_BUSY"]
    : ["MY_BOOKING"];
  const timeZone = session.profile.timeZone;
  const range = readCalendarRange(query.date, query.period, timeZone);
  const [access, company] = await Promise.all([
    readWorkspaceCalendar({
      action: "calendar-list",
      startAt: range.startAt,
      endAt: range.endAt,
      offset: 0,
      scope: { view: "overview" },
    }),
    isOwner ? readWorkspaceCompany() : null,
  ]);
  if (access.kind === "anonymous") redirect("/login");
  const canManage =
    access.kind === "allowed" &&
    company?.kind === "allowed" &&
    company.company.status === "ACTIVE";
  const href = (date = range.date, period = range.period) =>
    `/calendar?${new URLSearchParams({ date, period })}`;
  const events = access.kind === "allowed" ? access.data.items : [];
  return (
    <PageLayout title={t.calendar}>
      <div className="orvano-calendar flex min-w-0 flex-col gap-4">
        <p className="text-muted-foreground">
          {isOwner ? t.calendarDescription : t.calendarMyDescription}
        </p>
        <CalendarToolbar
          locale={locale}
          range={range}
          href={href}
          timeZone={timeZone}
        />
        <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[248px_minmax(0,1fr)]">
          <CalendarSidebar locale={locale}>
            <section
              aria-label={t.calendarDateNavigation}
              className="min-w-0 rounded-xl border border-transparent bg-card p-3"
            >
              <CalendarMiniMonth
                key={range.date}
                locale={locale}
                date={range.date}
                today={range.today}
                href={href()}
              />
            </section>
          </CalendarSidebar>
          <div className="flex min-w-0 flex-col gap-4">
            <ul
              aria-label={t.calendarLegend}
              className="flex flex-wrap gap-x-4 gap-y-2 text-sm"
            >
              {kinds.map((kind) => (
                <li key={kind} className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="orvano-calendar-kind size-3 shrink-0 rounded-sm"
                    data-event-kind={kind}
                  />
                  {eventLabel(kind, locale)}
                </li>
              ))}
            </ul>
            {access.kind !== "allowed" ? (
              <Alert variant="destructive">
                <AlertDescription>
                  {access.kind === "limited"
                    ? messages[locale].auth.limited
                    : access.kind === "denied"
                      ? t.calendarDenied
                      : t.calendarFailed}
                </AlertDescription>
              </Alert>
            ) : access.data.hasMore ? (
              <Alert>
                <AlertDescription>{t.calendarGridTooMany}</AlertDescription>
              </Alert>
            ) : (
              <>
                <CalendarGrid
                  date={range.date}
                  period={range.period}
                  locale={locale}
                  label={t.calendarGrid}
                  timeZone={timeZone}
                  events={events.map((event) => ({
                    id: eventKey(event),
                    title: `${"maintenanceId" in event && event.maintenanceId ? t.maintenanceTitle : eventLabel(event.kind, locale)} · ${eventName(event)}`,
                    start: event.startAt,
                    end: event.endAt,
                    kind: event.kind,
                  }))}
                />
                {events.length === 0 ? (
                  <div className="movaro-workspace-empty">
                    <p className="font-semibold">{t.calendarEmpty}</p>
                  </div>
                ) : (
                  <ul className="flex min-w-0 flex-col gap-2 [overflow-wrap:anywhere]">
                    {events.map((event) => (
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
              </>
            )}
          </div>
        </div>
      </div>
    </PageLayout>
  );
}
