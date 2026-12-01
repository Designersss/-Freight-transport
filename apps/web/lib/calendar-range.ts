import { Temporal } from "temporal-polyfill";

export type CalendarPeriod = "day" | "week" | "month";

function readDate(value: string | string[] | undefined) {
  if (typeof value !== "string" || !/^20\d{2}-\d{2}-\d{2}$/.test(value))
    return null;
  try {
    return Temporal.PlainDate.from(value);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

export function readCalendarRange(
  dateValue: string | string[] | undefined,
  periodValue: string | string[] | undefined,
  timeZone: string,
  now = new Date(),
) {
  const period: CalendarPeriod =
    periodValue === "day" || periodValue === "month" ? periodValue : "week";
  const today = Temporal.Instant.fromEpochMilliseconds(now.getTime())
    .toZonedDateTimeISO(timeZone)
    .toPlainDate();
  const date = readDate(dateValue) ?? today;
  const start =
    period === "month"
      ? date.with({ day: 1 })
      : period === "week"
        ? date.subtract({ days: date.dayOfWeek - 1 })
        : date;
  const move = (amount: number) =>
    period === "month"
      ? start.add({ months: amount })
      : start.add({ days: amount * (period === "week" ? 7 : 1) });
  const end = move(1);
  const instant = (day: Temporal.PlainDate) =>
    day.toZonedDateTime(timeZone).toInstant().toString({
      fractionalSecondDigits: 3,
    });
  return {
    period,
    date: date.toString(),
    today: today.toString(),
    startAt: instant(start),
    endAt: instant(end),
    lastDay: instant(end.subtract({ days: 1 })),
    previous: move(-1).toString(),
    next: end.toString(),
  };
}
