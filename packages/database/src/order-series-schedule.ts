import {
  calendarLocalDate,
  calendarLocalMidnight,
  shiftCalendarLocalPeriod,
} from "./calendar-interval.js";
import { prepareOrderOccurrence } from "./order-occurrence.js";
import type { OrderDraftSnapshot } from "./service-order-draft.js";

export type OrderSeriesSchedule = {
  frequency: "DAILY" | "WEEKLY" | "MONTHLY";
  weekdays: readonly number[];
  monthDay: number | null;
  startDate: string;
  endDate: string | null;
};

const dayMs = 86_400_000;

export function orderSeriesCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(+date) &&
    date.getUTCFullYear() >= 1000 &&
    date.toISOString().slice(0, 10) === value
    ? date
    : null;
}

function dateString(date: Date) {
  return Number.isFinite(+date) &&
    date.getUTCFullYear() >= 1000 &&
    date.getUTCFullYear() <= 9999
    ? date.toISOString().slice(0, 10)
    : null;
}

export function nextOrderSeriesDate(
  rule: OrderSeriesSchedule,
  onOrAfter: string,
) {
  const start = orderSeriesCalendarDate(rule.startDate);
  const lower = orderSeriesCalendarDate(onOrAfter);
  const end =
    rule.endDate === null ? null : orderSeriesCalendarDate(rule.endDate);
  if (!start || !lower || (rule.endDate !== null && (!end || end < start)))
    return { outcome: "invalid" as const };
  if (
    !Array.isArray(rule.weekdays) ||
    rule.weekdays.some((day) => !Number.isInteger(day) || day < 1 || day > 7) ||
    new Set(rule.weekdays).size !== rule.weekdays.length
  )
    return { outcome: "invalid" as const };
  if (
    rule.frequency === "WEEKLY"
      ? !rule.weekdays.length || rule.monthDay !== null
      : rule.frequency === "MONTHLY"
        ? rule.weekdays.length !== 0 ||
          rule.monthDay === null ||
          !Number.isInteger(rule.monthDay) ||
          rule.monthDay < 1 ||
          rule.monthDay > 31
        : rule.frequency !== "DAILY" ||
          rule.weekdays.length !== 0 ||
          rule.monthDay !== null
  )
    return { outcome: "invalid" as const };
  const date = new Date(Math.max(+start, +lower));
  // Every valid selector has a matching day within 62 calendar days.
  for (
    let checked = 0;
    checked < 62;
    checked++, date.setUTCDate(date.getUTCDate() + 1)
  ) {
    const value = dateString(date);
    if (!value || (end && date > end)) return { outcome: "finished" as const };
    if (
      rule.frequency === "DAILY" ||
      (rule.frequency === "WEEKLY" &&
        rule.weekdays.includes(date.getUTCDay() || 7)) ||
      (rule.frequency === "MONTHLY" && date.getUTCDate() === rule.monthDay)
    )
      return { outcome: "scheduled" as const, date: value };
  }
  throw new Error("Unreachable recurrence selector");
}

export function orderSeriesDueDate(occurrenceDate: string, leadDays: number) {
  const date = orderSeriesCalendarDate(occurrenceDate);
  if (!date || !Number.isInteger(leadDays) || leadDays < 0 || leadDays > 30)
    return null;
  return dateString(new Date(+date - leadDays * dayMs));
}

export function orderSeriesCheckAt(
  date: string,
  leadDays: number,
  timeZone: string,
  now: Date,
) {
  const due = orderSeriesDueDate(date, leadDays);
  const coordinate = due ? orderSeriesCalendarDate(due) : null;
  if (
    !coordinate ||
    !due ||
    !Number.isFinite(+now) ||
    !calendarLocalDate(now, timeZone)
  )
    return null;
  const midnight = calendarLocalMidnight(due, timeZone);
  return new Date(Math.max(+now, midnight ? +midnight : +coordinate - dayMs));
}

function earliestPeriod(snapshot: OrderDraftSnapshot) {
  if (snapshot.sharedSchedule) return snapshot.period;
  return snapshot.lines.reduce<OrderDraftSnapshot["period"] | undefined>(
    (earliest, line) =>
      !earliest || line.period.start < earliest.start ? line.period : earliest,
    undefined,
  );
}

export function prepareOrderSeriesSnapshot(
  snapshot: unknown,
  source: "COMPANY" | "MARKETPLACE",
) {
  const prepared = prepareOrderOccurrence({
    snapshot,
    source,
    calendarDays: 0,
  });
  if (prepared.outcome !== "prepared") return { outcome: "invalid" as const };
  const period = earliestPeriod(prepared.snapshot);
  if (
    !period ||
    prepared.snapshot.lines.some(
      (line) => line.period.timeZone !== period.timeZone,
    )
  )
    return { outcome: "invalid" as const };
  return {
    outcome: "prepared" as const,
    snapshot: prepared.snapshot,
    timeZone: period.timeZone,
    anchorDate: period.start.slice(0, 10),
  };
}

export function evaluateOrderSeriesOccurrence(input: {
  snapshot: unknown;
  source: "COMPANY" | "MARKETPLACE";
  anchorDate: string;
  timeZone: string;
  occurrenceDate: string;
  leadDays: number;
  now: Date;
}) {
  const anchor = orderSeriesCalendarDate(input.anchorDate);
  const occurrence = orderSeriesCalendarDate(input.occurrenceDate);
  const due = orderSeriesDueDate(input.occurrenceDate, input.leadDays);
  const today = calendarLocalDate(input.now, input.timeZone);
  if (!anchor || !occurrence || !due || !today || occurrence < anchor)
    return { outcome: "invalid" as const };
  if (today < due) return { outcome: "not-due" as const };
  if (today > input.occurrenceDate) return { outcome: "missed" as const };
  const shifted = prepareOrderOccurrence({
    snapshot: input.snapshot,
    source: input.source,
    calendarDays: (+occurrence - +anchor) / dayMs,
  });
  if (shifted.outcome === "invalid")
    return { outcome: "attention" as const, reason: "INVALID_PERIOD" as const };
  if (shifted.outcome === "unresolved-period")
    return {
      outcome: "attention" as const,
      reason:
        shifted.reason === "ambiguous"
          ? ("AMBIGUOUS" as const)
          : shifted.reason === "nonexistent"
            ? ("NONEXISTENT" as const)
            : ("INVALID_PERIOD" as const),
    };
  const first = earliestPeriod(shifted.snapshot);
  if (
    !first ||
    first.timeZone !== input.timeZone ||
    shifted.snapshot.lines.some(
      (line) => line.period.timeZone !== input.timeZone,
    ) ||
    first.start.slice(0, 10) !== input.occurrenceDate
  )
    return { outcome: "attention" as const, reason: "INVALID_PERIOD" as const };
  const period = shiftCalendarLocalPeriod(first, 0);
  if (period.outcome !== "shifted")
    return { outcome: "attention" as const, reason: "INVALID_PERIOD" as const };
  return input.now >= period.targetStartAt
    ? { outcome: "missed" as const }
    : { outcome: "ready" as const, snapshot: shifted.snapshot };
}
