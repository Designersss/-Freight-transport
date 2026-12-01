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
      className="movaro-calendar-grid hidden min-w-0 lg:block"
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
          ...(kind === "UNAVAILABILITY" || kind === "DRIVER_BUSY"
            ? {
                color: "var(--muted)",
                contrastColor: "var(--foreground)",
              }
            : {}),
        }))}
      />
    </section>
  );
}
