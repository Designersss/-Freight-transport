import {
  type FleetCalendarCommand,
  fleetCalendarCommandInput,
  type fleetCalendarListOutput,
} from "@freight/auth/contracts";
import type { z } from "zod";

export type CalendarScope = Extract<
  FleetCalendarCommand,
  { action: "calendar-list" }
>["scope"];
export type CalendarEvent = z.infer<
  typeof fleetCalendarListOutput
>["items"][number];
export type CalendarPeriod = "day" | "week" | "month";

export function calendarRange(period: CalendarPeriod, date = new Date()) {
  const start = new Date(date);
  start.setUTCHours(0, 0, 0, 0);
  if (period === "week")
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  if (period === "month") start.setUTCDate(1);
  function move(amount: number) {
    const next = new Date(start);
    if (period === "month") next.setUTCMonth(next.getUTCMonth() + amount);
    else
      next.setUTCDate(next.getUTCDate() + amount * (period === "week" ? 7 : 1));
    return next;
  }
  return {
    startAt: start.toISOString(),
    endAt: move(1).toISOString(),
    previous: move(-1),
    next: move(1),
  };
}

// The backend verifies that each explicit offset matches the named zone.
export function parseDowntimeMessage(equipmentId: string, value: string) {
  const [start, end, zone, ...reasonParts] = value
    .split("\n")
    .map((line) => line.trim());
  if (!start || !end || !zone || reasonParts.length > 1) return null;
  const timestamp = (text: string) => {
    const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(Z|[+-]\d{2}:\d{2})$/.exec(
      text,
    );
    return match ? `${match[1]}:00.000${match[2]}` : "";
  };
  const reason = reasonParts[0];
  const parsed = fleetCalendarCommandInput.safeParse({
    action: "unavailability-create",
    equipmentId,
    startAt: timestamp(start),
    endAt: timestamp(end),
    timeZone: zone,
    ...(reason ? { reason } : {}),
  });
  if (!parsed.success || parsed.data.action !== "unavailability-create")
    return null;
  if (Date.parse(parsed.data.startAt) >= Date.parse(parsed.data.endAt))
    return null;
  return parsed.data;
}
