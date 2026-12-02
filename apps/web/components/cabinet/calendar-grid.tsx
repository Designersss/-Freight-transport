"use client";

import type { Locale } from "@freight/i18n";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import enGbLocale from "@fullcalendar/react/locales/en-gb";
import ruLocale from "@fullcalendar/react/locales/ru";
import classicTheme from "@fullcalendar/react/themes/classic";
import timeGridPlugin from "@fullcalendar/react/timegrid";
import type { CalendarPeriod } from "../../lib/calendar-range";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/classic/theme.css";
import "@fullcalendar/react/themes/classic/palette.css";
import "./calendar-grid.css";

export interface CalendarGridEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  kind:
    | "BOOKING"
    | "UNAVAILABILITY"
    | "DRIVER_BOOKING"
    | "DRIVER_BUSY"
    | "MY_BOOKING";
}

const eventColors = {
  BOOKING: "var(--orvano-calendar-reservation)",
  UNAVAILABILITY: "var(--orvano-calendar-unavailable)",
  DRIVER_BOOKING: "var(--orvano-calendar-assignment)",
  DRIVER_BUSY: "var(--orvano-calendar-busy)",
  MY_BOOKING: "var(--orvano-calendar-assignment)",
} satisfies Record<CalendarGridEvent["kind"], string>;

const timeFormat = {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
} as const;

const plugins = [classicTheme, dayGridPlugin, timeGridPlugin];
const views = {
  day: "timeGridDay",
  week: "timeGridWeek",
  month: "dayGridMonth",
} as const;

export function CalendarGrid({
  date,
  period,
  locale,
  events,
  label,
  timeZone,
}: {
  date: string;
  period: CalendarPeriod;
  locale: Locale;
  events: CalendarGridEvent[];
  label: string;
  timeZone: string;
}) {
  return (
    <section
      aria-label={label}
      className="movaro-calendar-grid hidden min-w-0 rounded-xl border border-transparent bg-card lg:block"
    >
      <FullCalendar
        key={`${period}:${date}:${locale}:${timeZone}`}
        plugins={plugins}
        initialDate={date}
        initialView={views[period]}
        locale={locale === "ru" ? ruLocale : enGbLocale}
        timeZone={timeZone}
        firstDay={1}
        headerToolbar={false}
        editable={false}
        selectable={false}
        navLinks={false}
        eventInteractive={true}
        eventClass="orvano-calendar-event"
        eventTimeClass="orvano-calendar-event-time"
        eventTitleClass="orvano-calendar-event-title"
        eventTimeFormat={timeFormat}
        displayEventEnd={true}
        nowIndicator={true}
        slotDuration="00:30:00"
        slotHeaderInterval="01:00:00"
        slotHeaderFormat={timeFormat}
        slotMinHeight={26}
        slotEventOverlap={false}
        eventClick={({ event }) => {
          const detail = document.getElementById(`calendar-event-${event.id}`);
          detail?.focus();
          detail?.scrollIntoView({ block: "nearest" });
        }}
        showNonCurrentDates={false}
        fixedWeekCount={false}
        allDaySlot={false}
        dayMaxEvents={3}
        height={640}
        scrollTime="08:00:00"
        events={events.map(({ kind, ...event }) => ({
          ...event,
          allDay: false,
          color: eventColors[kind],
          contrastColor: "var(--foreground)",
        }))}
      />
    </section>
  );
}
