export interface CalendarIntervalInput {
  startAt: string;
  endAt: string;
  timeZone: string;
}

const timestampPattern =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/;

function parseInstant(value: string, formatter: Intl.DateTimeFormat) {
  const match = timestampPattern.exec(value);
  const local = match?.[1];
  if (!local) return null;
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) return null;
  const parts = formatter.formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value;
  const wall = `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}:${part("second")}`;
  // An explicit offset must resolve to the requested wall time in this zone.
  // This rejects DST gaps and accepts either explicit occurrence of a fold.
  return wall === local ? instant : null;
}

export function parseCalendarInterval(input: CalendarIntervalInput) {
  if (
    input.timeZone.length > 100 ||
    !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(input.timeZone)
  ) {
    return null;
  }
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: input.timeZone,
      calendar: "iso8601",
      numberingSystem: "latn",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
  const startAt = parseInstant(input.startAt, formatter);
  const endAt = parseInstant(input.endAt, formatter);
  if (!startAt || !endAt || startAt >= endAt) return null;
  return { startAt, endAt, timeZone: input.timeZone };
}
