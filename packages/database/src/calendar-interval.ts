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

function wallOffset(instant: Date, formatter: Intl.DateTimeFormat) {
  return (
    Date.parse(`${wallTime(instant, formatter)}Z`) -
    Math.floor(+instant / 1000) * 1000
  );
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
    const currentOffset = wallOffset(instant, formatter);
    if (!Number.isFinite(currentOffset)) return null;
    for (const shift of [-86_400_000, 86_400_000]) {
      const nearbyOffset = wallOffset(
        new Date(instant.getTime() + shift),
        formatter,
      );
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

function calendarFormatter(timeZone: string) {
  if (timeZone.length > 100 || !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(timeZone)) {
    return null;
  }
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone,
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
}

export function parseCalendarInterval(
  input: CalendarIntervalInput,
  rejectAmbiguous = false,
  fixedStartAt?: Date,
) {
  const formatter = calendarFormatter(input.timeZone);
  if (!formatter) return null;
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

const dayMs = 86_400_000;
const localTimePattern =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;

type WallTimeFailure = "invalid" | "ambiguous" | "nonexistent";

// UTC is only a coordinate for calendar arithmetic here, not the work instant.
function localCoordinate(value: string) {
  const match = localTimePattern.exec(value);
  if (!match?.[1]) return null;
  const normalized = `${match[1]}:${match[2] ?? "00"}.${(match[3] ?? "").padEnd(3, "0")}Z`;
  const date = new Date(normalized);
  return Number.isFinite(+date) &&
    date.toISOString() === normalized &&
    date.getUTCFullYear() >= 1000
    ? date
    : null;
}

function resolveWallTime(local: Date, formatter: Intl.DateTimeFormat) {
  const expected = local.toISOString().slice(0, 19);
  // Sample the nearby IANA offsets on both sides of a clock transition,
  // including non-hour and whole-date transitions. Never guess a fold side.
  const offsets = new Set<number>();
  for (const days of [-2, -1, 0, 1, 2]) {
    const offset = wallOffset(new Date(+local + days * dayMs), formatter);
    if (Number.isFinite(offset)) offsets.add(offset);
  }
  if (!offsets.size) return { outcome: "invalid" as const };
  const candidates = [...offsets]
    .map((offset) => new Date(+local - offset))
    .filter((instant) => wallTime(instant, formatter) === expected);
  if (!candidates.length) return { outcome: "nonexistent" as const };
  if (candidates.length > 1) return { outcome: "ambiguous" as const };
  const instant = candidates[0];
  if (!instant) return { outcome: "invalid" as const };
  // The existing order interval wire contract represents offsets in minutes.
  if ((+local - +instant) % 60_000 !== 0)
    return { outcome: "invalid" as const };
  return { outcome: "resolved" as const, instant };
}

function unresolved(phase: "source" | "target", reason: WallTimeFailure) {
  return { outcome: "unresolved" as const, phase, reason };
}

function resolvePeriod(
  start: Date,
  end: Date,
  formatter: Intl.DateTimeFormat,
  phase: "source" | "target",
) {
  const first = resolveWallTime(start, formatter);
  if (first.outcome !== "resolved") return unresolved(phase, first.outcome);
  const last = resolveWallTime(end, formatter);
  if (last.outcome !== "resolved") return unresolved(phase, last.outcome);
  const durationMs = +last.instant - +first.instant;
  return durationMs > 0
    ? { outcome: "resolved" as const, durationMs, startAt: first.instant }
    : unresolved(phase, "invalid");
}

// The caller chooses the calendar day offset; this helper does not schedule
// jobs, move nonexistent times, or select a side of an ambiguous local hour.
export function shiftCalendarLocalPeriod(
  period: { start: string; end: string; timeZone: string },
  calendarDays: number,
) {
  const formatter = calendarFormatter(period.timeZone);
  const start = localCoordinate(period.start);
  const end = localCoordinate(period.end);
  if (
    !formatter ||
    !start ||
    !end ||
    !Number.isSafeInteger(calendarDays) ||
    calendarDays < 0
  )
    return unresolved("source", "invalid");
  const source = resolvePeriod(start, end, formatter, "source");
  if (source.outcome !== "resolved") return source;
  const targetStart = new Date(+start + calendarDays * dayMs);
  const targetEnd = new Date(+end + calendarDays * dayMs);
  if (
    ![targetStart, targetEnd].every(
      (date) => Number.isFinite(+date) && date.getUTCFullYear() <= 9999,
    )
  )
    return unresolved("target", "invalid");
  const target = resolvePeriod(targetStart, targetEnd, formatter, "target");
  if (target.outcome !== "resolved") return target;
  return {
    outcome: "shifted" as const,
    period: {
      start: targetStart.toISOString().slice(0, -1),
      end: targetEnd.toISOString().slice(0, -1),
      timeZone: period.timeZone,
    },
    sourceDurationMs: source.durationMs,
    targetDurationMs: target.durationMs,
    targetStartAt: target.startAt,
  };
}

export function calendarLocalDate(instant: Date, timeZone: string) {
  const formatter = calendarFormatter(timeZone);
  return formatter && Number.isFinite(+instant)
    ? wallTime(instant, formatter).slice(0, 10)
    : null;
}

// A unique local midnight is an exact wake-up instant for a calendar day.
// A midnight affected by a gap/fold is handled by the scheduler's conservative
// fallback rather than silently selecting a side of the transition.
export function calendarLocalMidnight(date: string, timeZone: string) {
  const formatter = calendarFormatter(timeZone);
  const local = localCoordinate(`${date}T00:00`);
  if (!formatter || !local) return null;
  const resolved = resolveWallTime(local, formatter);
  return resolved.outcome === "resolved" ? resolved.instant : null;
}
