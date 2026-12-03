export interface CalendarIntervalInput {
  startAt: string;
  endAt: string;
  timeZone: string;
}

const timestampPattern =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/;

function wallTime(instant: Date, formatter: Intl.DateTimeFormat) {
  const parts = formatter.formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}:${part("second")}`;
}

function parseInstant(
  value: string,
  formatter: Intl.DateTimeFormat,
  rejectAmbiguous: boolean,
) {
  const match = timestampPattern.exec(value);
  const local = match?.[1];
  if (!local) return null;
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) return null;
  // An explicit offset must resolve to the requested wall time in this zone.
  // This rejects DST gaps and accepts either explicit occurrence of a fold.
  if (wallTime(instant, formatter) !== local) return null;
  if (rejectAmbiguous) {
    // Compare the offsets on either side of a nearby IANA clock transition.
    // A second instant with the same wall time is an ambiguous local hour.
    const offset = (date: Date) =>
      Date.parse(`${wallTime(date, formatter)}Z`) -
      Math.floor(date.getTime() / 1000) * 1000;
    const currentOffset = offset(instant);
    if (!Number.isFinite(currentOffset)) return null;
    for (const shift of [-86_400_000, 86_400_000]) {
      const nearbyOffset = offset(new Date(instant.getTime() + shift));
      if (!Number.isFinite(nearbyOffset)) return null;
      if (nearbyOffset === currentOffset) continue;
      const alternative = new Date(
        instant.getTime() + currentOffset - nearbyOffset,
      );
      if (wallTime(alternative, formatter) === local) return null;
    }
  }
  return instant;
}

export function parseCalendarInterval(
  input: CalendarIntervalInput,
  rejectAmbiguous = false,
  fixedStartAt?: Date,
) {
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
  // A stored start already identifies one instant, even in a repeated hour.
  const startAt = parseInstant(
    input.startAt,
    formatter,
    rejectAmbiguous && fixedStartAt === undefined,
  );
  const endAt = parseInstant(input.endAt, formatter, rejectAmbiguous);
  if (
    !startAt ||
    !endAt ||
    startAt >= endAt ||
    (fixedStartAt !== undefined && +startAt !== +fixedStartAt)
  ) {
    return null;
  }
  return { startAt, endAt, timeZone: input.timeZone };
}
