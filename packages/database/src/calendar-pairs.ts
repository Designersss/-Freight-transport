export interface ResourceInterval {
  startAt: Date;
  endAt: Date;
}

export interface CalendarPair {
  equipmentId: string;
  driverUserId: string;
}

export interface PairShift extends ResourceInterval {
  placeIndex: number;
  shiftIndex: number;
  candidates: readonly CalendarPair[];
}

export interface SelectedPair extends CalendarPair, ResourceInterval {
  placeIndex: number;
  shiftIndex: number;
}

export function intervalsOverlap(a: ResourceInterval, b: ResourceInterval) {
  return a.startAt < b.endAt && b.startAt < a.endAt;
}

// Search the whole schedule, not independent time slices. A place keeps
// the same machine across shifts; different shifts may use different drivers.
export function solveCalendarPairs(shifts: readonly PairShift[]) {
  const maxAttempts = 100_000;
  const ordered = [...shifts].sort(
    (a, b) => a.candidates.length - b.candidates.length,
  );
  const chosen: SelectedPair[] = [];
  let attempts = 0;
  let exhausted = false;

  function visit(index: number): boolean {
    const shift = ordered[index];
    if (!shift) return true;
    for (const pair of shift.candidates) {
      attempts++;
      if (attempts > maxAttempts) {
        exhausted = true;
        return false;
      }
      const conflicts = chosen.some(
        (other) =>
          (other.placeIndex === shift.placeIndex &&
            other.equipmentId !== pair.equipmentId) ||
          (intervalsOverlap(other, shift) &&
            (other.equipmentId === pair.equipmentId ||
              other.driverUserId === pair.driverUserId)),
      );
      if (conflicts) continue;
      chosen.push({
        ...pair,
        placeIndex: shift.placeIndex,
        shiftIndex: shift.shiftIndex,
        startAt: shift.startAt,
        endAt: shift.endAt,
      });
      if (visit(index + 1)) return true;
      chosen.pop();
      if (exhausted) return false;
    }
    return false;
  }

  if (shifts.length === 0 || shifts.length > 100) {
    return { outcome: "invalid" as const };
  }
  if (!visit(0)) {
    return {
      outcome: exhausted ? ("limit" as const) : ("unavailable" as const),
    };
  }
  return {
    outcome: "available" as const,
    pairs: chosen.sort(
      (a, b) => a.placeIndex - b.placeIndex || a.shiftIndex - b.shiftIndex,
    ),
  };
}
