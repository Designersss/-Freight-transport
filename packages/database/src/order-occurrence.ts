import { shiftCalendarLocalPeriod } from "./calendar-interval.js";
import {
  type OrderDraftPeriod,
  type OrderDraftPosition,
  type OrderDraftSnapshot,
  validOrderDraftSnapshot,
} from "./service-order-draft.js";

const maxDurationMs = 366 * 86_400_000;

function shiftPeriod(
  period: OrderDraftPeriod,
  calendarDays: number,
  position: number | null,
) {
  const shifted = shiftCalendarLocalPeriod(period, calendarDays);
  if (shifted.outcome !== "shifted")
    return {
      outcome: "unresolved-period" as const,
      phase: shifted.phase,
      position,
      reason: shifted.reason,
    };
  if (
    shifted.sourceDurationMs > maxDurationMs ||
    shifted.targetDurationMs > maxDurationMs
  )
    return {
      outcome: "unresolved-period" as const,
      phase:
        shifted.sourceDurationMs > maxDurationMs
          ? ("source" as const)
          : ("target" as const),
      position,
      reason: "invalid" as const,
    };
  return { outcome: "shifted" as const, period: shifted.period };
}

// A deterministic transformation of an editable snapshot. A scheduler must
// separately decide which calendar dates are due and persist each occurrence.
// This function never computes a price, reserves equipment or writes a draft.
export function prepareOrderOccurrence(input: {
  snapshot: unknown;
  source: "COMPANY" | "MARKETPLACE";
  calendarDays: number;
}) {
  const { snapshot, source, calendarDays } = input;
  if (
    !Number.isSafeInteger(calendarDays) ||
    calendarDays < 0 ||
    !validOrderDraftSnapshot(snapshot, source) ||
    !snapshot.lines.length
  )
    return { outcome: "invalid" as const };
  const lines: OrderDraftPosition[] = [];
  let period: OrderDraftPeriod | undefined;
  if (snapshot.sharedSchedule) {
    const shifted = shiftPeriod(snapshot.period, calendarDays, null);
    if (shifted.outcome !== "shifted") return shifted;
    period = shifted.period;
    for (const line of snapshot.lines)
      lines.push({ ...line, period: { ...period } });
  } else {
    for (const [position, line] of snapshot.lines.entries()) {
      const shifted = shiftPeriod(line.period, calendarDays, position);
      if (shifted.outcome !== "shifted") return shifted;
      lines.push({ ...line, period: shifted.period });
      period ??= shifted.period;
    }
  }
  if (!period) return { outcome: "invalid" as const };
  const prepared: OrderDraftSnapshot = {
    ...snapshot,
    regionIds: [...snapshot.regionIds],
    period: { ...period },
    lines,
  };
  return validOrderDraftSnapshot(prepared, source)
    ? { outcome: "prepared" as const, snapshot: prepared }
    : { outcome: "invalid" as const };
}
