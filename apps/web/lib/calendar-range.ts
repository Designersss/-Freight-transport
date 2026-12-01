export type CalendarPeriod = "day" | "week" | "month";

function dayKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function shiftDays(date: Date, amount: number) {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + amount);
  return result;
}

function shiftMonths(date: Date, amount: number) {
  const result = new Date(date);
  result.setUTCMonth(result.getUTCMonth() + amount);
  return result;
}

export function readCalendarRange(
  dateValue: string | string[] | undefined,
  periodValue: string | string[] | undefined,
  now = new Date(),
) {
  const period: CalendarPeriod =
    periodValue === "day" || periodValue === "month" ? periodValue : "week";
  const parsed =
    typeof dateValue === "string" && /^20\d{2}-\d{2}-\d{2}$/.test(dateValue)
      ? new Date(`${dateValue}T00:00:00.000Z`)
      : null;
  const today = new Date(`${dayKey(now)}T00:00:00.000Z`);
  const date =
    parsed && Number.isFinite(+parsed) && dayKey(parsed) === dateValue
      ? parsed
      : today;
  let start = new Date(date);
  if (period === "month") start.setUTCDate(1);
  if (period === "week")
    start = shiftDays(start, -((start.getUTCDay() + 6) % 7));
  const move = (amount: number) =>
    period === "month"
      ? shiftMonths(start, amount)
      : shiftDays(start, amount * (period === "week" ? 7 : 1));
  const end = move(1);
  return {
    period,
    date: dayKey(date),
    today: dayKey(today),
    startAt: start.toISOString(),
    endAt: end.toISOString(),
    lastDay: shiftDays(end, -1).toISOString(),
    previous: dayKey(move(-1)),
    next: dayKey(end),
  };
}
