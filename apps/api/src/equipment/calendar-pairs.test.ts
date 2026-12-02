import {
  type CalendarPair,
  type PairShift,
  solveCalendarPairs,
} from "@freight/database";
import { describe, expect, it } from "vitest";

const pair = (equipmentId: string, driverUserId: string): CalendarPair => ({
  equipmentId,
  driverUserId,
});

function shift(
  placeIndex: number,
  shiftIndex: number,
  start: number,
  end: number,
  candidates: CalendarPair[],
): PairShift {
  const hour = (value: number) => new Date(Date.UTC(2030, 0, 1, value));
  return {
    placeIndex,
    shiftIndex,
    startAt: hour(start),
    endAt: hour(end),
    candidates,
  };
}

describe("Calendar pair planning", () => {
  it("does not count the same driver twice on overlapping shifts", () => {
    expect(
      solveCalendarPairs([
        shift(0, 0, 8, 12, [pair("a", "one")]),
        shift(1, 0, 10, 14, [pair("b", "one")]),
      ]),
    ).toEqual({ outcome: "unavailable" });
  });

  it("does not count a machine twice even with different drivers", () => {
    expect(
      solveCalendarPairs([
        shift(0, 0, 8, 12, [pair("a", "one")]),
        shift(1, 0, 8, 12, [pair("a", "two")]),
      ]),
    ).toEqual({ outcome: "unavailable" });
  });

  it("finds a feasible combination when the first choice fails", () => {
    const result = solveCalendarPairs([
      shift(0, 0, 8, 12, [pair("a", "one"), pair("a", "two")]),
      shift(1, 0, 8, 12, [pair("b", "one"), pair("a", "one")]),
    ]);
    expect(result).toMatchObject({
      outcome: "available",
      pairs: [
        { equipmentId: "a", driverUserId: "two" },
        { equipmentId: "b", driverUserId: "one" },
      ],
    });
  });

  it("allows adjacent shifts but keeps one machine across a place's shifts", () => {
    const result = solveCalendarPairs([
      shift(0, 0, 8, 12, [pair("a", "one"), pair("b", "two")]),
      shift(0, 1, 12, 16, [pair("b", "one")]),
      shift(1, 0, 16, 20, [pair("b", "one")]),
    ]);
    expect(result).toMatchObject({
      outcome: "available",
      pairs: [
        { equipmentId: "b", driverUserId: "two" },
        { equipmentId: "b", driverUserId: "one" },
        { equipmentId: "b", driverUserId: "one" },
      ],
    });
  });

  it("rejects a schedule feasible only by changing machines between shifts", () => {
    expect(
      solveCalendarPairs([
        shift(0, 0, 8, 12, [pair("a", "one")]),
        shift(0, 1, 14, 18, [pair("b", "one")]),
      ]),
    ).toEqual({ outcome: "unavailable" });
  });

  it("reports bounded search exhaustion separately from proven unavailability", () => {
    const candidates = Array.from({ length: 10 }, (_, index) =>
      pair(String(index), String(index)),
    );
    expect(
      solveCalendarPairs(
        Array.from({ length: 11 }, (_, index) =>
          shift(index, 0, 8, 12, candidates),
        ),
      ),
    ).toEqual({ outcome: "limit" });
    expect(solveCalendarPairs([])).toEqual({ outcome: "invalid" });
  });
});
