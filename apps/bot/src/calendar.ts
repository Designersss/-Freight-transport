import {
  type FleetCalendarCommand,
  fleetCalendarCommandInput,
  type fleetCalendarListOutput,
} from "@freight/auth/contracts";
import { Temporal } from "temporal-polyfill";
import type { z } from "zod";

export type CalendarScope = Extract<
  FleetCalendarCommand,
  { action: "calendar-list" }
>["scope"];
export type CalendarEvent = z.infer<
  typeof fleetCalendarListOutput
>["items"][number];
export type CalendarPeriod = "day" | "week" | "month";

export function calendarRange(
  period: CalendarPeriod,
  timeZone: string,
  date?: string,
  now = new Date(),
) {
  const day = date
    ? Temporal.PlainDate.from(date)
    : Temporal.Instant.fromEpochMilliseconds(now.getTime())
        .toZonedDateTimeISO(timeZone)
        .toPlainDate();
  const start =
    period === "month"
      ? day.with({ day: 1 })
      : period === "week"
        ? day.subtract({ days: day.dayOfWeek - 1 })
        : day;
  const move = (amount: number) =>
    period === "month"
      ? start.add({ months: amount })
      : start.add({ days: amount * (period === "week" ? 7 : 1) });
  const instant = (value: Temporal.PlainDate) =>
    value.toZonedDateTime(timeZone).toInstant().toString({
      fractionalSecondDigits: 3,
    });
  return {
    date: day.toString(),
    startAt: instant(start),
    endAt: instant(move(1)),
    previous: move(-1).toString(),
    next: move(1).toString(),
  };
}

export function localTimestamp(value: string, timeZone: string) {
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$/.test(value)) return null;
  try {
    return Temporal.ZonedDateTime.from(
      `${value.replace(" ", "T")}[${timeZone}]`,
      { disambiguation: "reject", overflow: "reject" },
    ).toString({
      timeZoneName: "never",
      calendarName: "never",
      fractionalSecondDigits: 3,
    });
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

// The server rechecks the supplied zone against the locked account profile.
export function parseDowntimeMessage(
  equipmentId: string,
  value: string,
  timeZone: string,
) {
  const [start, end, ...reasonParts] = value
    .split("\n")
    .map((line) => line.trim());
  if (!start || !end || reasonParts.length > 1) return null;
  const startAt = localTimestamp(start, timeZone);
  const endAt = localTimestamp(end, timeZone);
  if (!startAt || !endAt) return null;
  const reason = reasonParts[0];
  const parsed = fleetCalendarCommandInput.safeParse({
    action: "unavailability-create",
    equipmentId,
    startAt,
    endAt,
    timeZone,
    ...(reason ? { reason } : {}),
  });
  if (!parsed.success || parsed.data.action !== "unavailability-create")
    return null;
  if (Date.parse(parsed.data.startAt) >= Date.parse(parsed.data.endAt))
    return null;
  return parsed.data;
}
