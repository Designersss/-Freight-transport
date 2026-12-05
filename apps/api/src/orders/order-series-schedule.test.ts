import {
  evaluateOrderSeriesOccurrence,
  nextOrderSeriesDate,
  orderSeriesCheckAt,
  orderSeriesDueDate,
  prepareOrderSeriesSnapshot,
} from "@freight/database";
import { describe, expect, it } from "vitest";

describe("Order series schedule", () => {
  it("includes the first eligible daily date and respects the inclusive end", () => {
    const rule = {
      frequency: "DAILY" as const,
      weekdays: [],
      monthDay: null,
      startDate: "2030-01-03",
      endDate: "2030-01-05",
    };
    expect(nextOrderSeriesDate(rule, "2030-01-01")).toEqual({
      outcome: "scheduled",
      date: "2030-01-03",
    });
    expect(nextOrderSeriesDate(rule, "2030-01-05")).toEqual({
      outcome: "scheduled",
      date: "2030-01-05",
    });
    expect(nextOrderSeriesDate(rule, "2030-01-06")).toEqual({
      outcome: "finished",
    });
  });
  it("selects ISO weekdays across week and year boundaries", () => {
    const rule = {
      frequency: "WEEKLY" as const,
      weekdays: [1, 3, 5],
      monthDay: null,
      startDate: "2029-12-29",
      endDate: null,
    };
    expect(nextOrderSeriesDate(rule, "2029-12-29")).toEqual({
      outcome: "scheduled",
      date: "2029-12-31",
    });
    expect(nextOrderSeriesDate(rule, "2030-01-01")).toEqual({
      outcome: "scheduled",
      date: "2030-01-02",
    });
  });
  it("skips missing monthly dates without drifting the schedule", () => {
    const rule = {
      frequency: "MONTHLY" as const,
      weekdays: [],
      monthDay: 31,
      startDate: "2030-01-01",
      endDate: null,
    };
    expect(nextOrderSeriesDate(rule, "2030-02-01")).toEqual({
      outcome: "scheduled",
      date: "2030-03-31",
    });
    expect(nextOrderSeriesDate(rule, "2030-04-01")).toEqual({
      outcome: "scheduled",
      date: "2030-05-31",
    });
    expect(
      nextOrderSeriesDate({ ...rule, monthDay: 29 }, "2028-02-01"),
    ).toEqual({ outcome: "scheduled", date: "2030-01-29" });
    expect(
      nextOrderSeriesDate(
        { ...rule, startDate: "2028-02-01", monthDay: 29 },
        "2028-02-01",
      ),
    ).toEqual({ outcome: "scheduled", date: "2028-02-29" });
  });
  it("rejects malformed, contradictory or duplicate selectors", () => {
    const rule = {
      frequency: "WEEKLY" as const,
      weekdays: [1],
      monthDay: null,
      startDate: "2030-01-01",
      endDate: null,
    };
    for (const invalid of [
      { weekdays: [] },
      { weekdays: [1, 1] },
      { weekdays: [0] },
      { monthDay: 15 },
      { startDate: "2030-02-30" },
      { endDate: "2029-12-31" },
      { frequency: "DAILY" as const },
    ])
      expect(
        nextOrderSeriesDate({ ...rule, ...invalid }, "2030-01-01"),
      ).toEqual({ outcome: "invalid" });
    expect(nextOrderSeriesDate(rule, "2030-02-30")).toEqual({
      outcome: "invalid",
    });
  });
  it("subtracts lead time as calendar days, not elapsed UTC hours", () => {
    expect(orderSeriesDueDate("2028-03-01", 1)).toBe("2028-02-29");
    expect(orderSeriesDueDate("2030-01-01", 1)).toBe("2029-12-31");
    expect(orderSeriesDueDate("2030-01-01", 0)).toBe("2030-01-01");
    for (const lead of [-1, 31, 0.5, Number.NaN])
      expect(orderSeriesDueDate("2030-01-01", lead)).toBeNull();
  });
});

function seriesSnapshot(timeZone = "Europe/Amsterdam") {
  const period = {
    start: "2026-03-28T02:30",
    end: "2026-03-28T04:30",
    timeZone,
  };
  return {
    version: 1,
    regionIds: [],
    address: "Synthetic site",
    contactName: "",
    contactPhone: "",
    contactComment: "",
    sharedSchedule: true,
    period,
    lines: [
      {
        categoryId: "",
        quantity: "1",
        period,
        unit: "HOUR",
        rateRub: "1000",
        deliveryRub: "",
        idleHourlyRub: "",
        overtimeHourlyRub: "",
        minimumMinutes: "0",
        shiftMinutes: "480",
        tripsPerUnit: "1",
      },
    ],
  };
}

describe("Order series occurrence evaluation", () => {
  const base = {
    snapshot: seriesSnapshot(),
    source: "COMPANY" as const,
    anchorDate: "2026-03-28",
    timeZone: "Europe/Amsterdam",
    occurrenceDate: "2026-03-30",
    leadDays: 1,
  };
  it("uses local due day rather than UTC date and rejects already started work", () => {
    expect(
      evaluateOrderSeriesOccurrence({
        ...base,
        now: new Date("2026-03-28T22:59:59Z"),
      }),
    ).toEqual({ outcome: "not-due" });
    expect(
      evaluateOrderSeriesOccurrence({
        ...base,
        now: new Date("2026-03-28T23:00:00Z"),
      }),
    ).toMatchObject({
      outcome: "ready",
      snapshot: { period: { start: "2026-03-30T02:30:00.000" } },
    });
    expect(
      evaluateOrderSeriesOccurrence({
        ...base,
        now: new Date("2026-03-30T00:29:59Z"),
      }),
    ).toMatchObject({ outcome: "ready" });
    expect(
      evaluateOrderSeriesOccurrence({
        ...base,
        now: new Date("2026-03-30T00:30:00Z"),
      }),
    ).toEqual({ outcome: "missed" });
    expect(
      evaluateOrderSeriesOccurrence({
        ...base,
        now: new Date("2026-03-31T00:00:00Z"),
      }),
    ).toEqual({ outcome: "missed" });
  });
  it("reports a DST gap without manufacturing a draft", () => {
    expect(
      evaluateOrderSeriesOccurrence({
        ...base,
        occurrenceDate: "2026-03-29",
        now: new Date("2026-03-28T00:00:00Z"),
      }),
    ).toEqual({ outcome: "attention", reason: "NONEXISTENT" });
  });
  it("anchors the series to the earliest effective local start and rejects mixed zones", () => {
    const source = seriesSnapshot();
    const second = {
      ...source.lines[0],
      period: {
        start: "2026-03-27T09:00",
        end: "2026-03-27T10:00",
        timeZone: "Europe/Amsterdam",
      },
    };
    const value = {
      ...source,
      sharedSchedule: false,
      lines: [...source.lines, second],
    };
    expect(prepareOrderSeriesSnapshot(value, "COMPANY")).toMatchObject({
      outcome: "prepared",
      anchorDate: "2026-03-27",
      timeZone: "Europe/Amsterdam",
    });
    expect(
      prepareOrderSeriesSnapshot(
        {
          ...value,
          lines: [
            ...source.lines,
            {
              ...second,
              period: { ...second.period, timeZone: "Europe/Moscow" },
            },
          ],
        },
        "COMPANY",
      ),
    ).toEqual({ outcome: "invalid" });
  });
});

it("wakes at the local due-day boundary instead of repeatedly polling a future date", () => {
  const now = new Date("2026-03-20T00:00:00Z");
  expect(orderSeriesCheckAt("2026-03-30", 1, "Europe/Amsterdam", now)).toEqual(
    new Date("2026-03-28T23:00:00Z"),
  );
  expect(orderSeriesCheckAt("2026-03-31", 1, "Europe/Amsterdam", now)).toEqual(
    new Date("2026-03-29T22:00:00Z"),
  );
  expect(orderSeriesCheckAt("2026-03-21", 1, "Europe/Moscow", now)).toEqual(
    now,
  );
  expect(
    orderSeriesCheckAt(
      "2011-12-30",
      0,
      "Pacific/Apia",
      new Date("2011-12-20T00:00:00Z"),
    ),
  ).toEqual(new Date("2011-12-29T00:00:00Z"));
  expect(orderSeriesCheckAt("2026-03-30", 1, "Not/AZone", now)).toBeNull();
});
