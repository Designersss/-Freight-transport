import {
  type OrderDraftSnapshot,
  prepareOrderOccurrence,
} from "@freight/database";
import { describe, expect, it } from "vitest";

function snapshot(
  period = {
    start: "2030-01-15T22:00",
    end: "2030-01-16T06:00",
    timeZone: "Europe/Moscow",
  },
): OrderDraftSnapshot {
  return {
    version: 1,
    regionIds: [],
    address: "Synthetic recurring work site",
    contactName: "Synthetic contact",
    contactPhone: "",
    contactComment: "",
    sharedSchedule: true,
    period,
    lines: [
      {
        categoryId: "",
        quantity: "2",
        period: { ...period },
        unit: "HOUR",
        rateRub: "1200.50",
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

const prepare = (value: unknown, calendarDays: number) =>
  prepareOrderOccurrence({ snapshot: value, source: "COMPANY", calendarDays });

describe("Order occurrence preparation", () => {
  it("shifts an overnight work period by local calendar days without changing other inputs", () => {
    const original = snapshot();
    const prior = structuredClone(original);
    const result = prepare(original, 7);
    const period = {
      start: "2030-01-22T22:00:00.000",
      end: "2030-01-23T06:00:00.000",
      timeZone: "Europe/Moscow",
    };
    expect(result).toEqual({
      outcome: "prepared",
      snapshot: {
        ...original,
        period,
        lines: original.lines.map((line) => ({ ...line, period })),
      },
    });
    expect(original).toEqual(prior);
  });

  it("uses the effective shared schedule rather than stale per-position values", () => {
    const original = snapshot();
    const value = {
      ...original,
      lines: original.lines.map((line) => ({
        ...line,
        period: { ...line.period, start: "", end: "" },
      })),
    };
    const result = prepare(value, 1);
    expect(result).toMatchObject({
      outcome: "prepared",
      snapshot: {
        period: {
          start: "2030-01-16T22:00:00.000",
          end: "2030-01-17T06:00:00.000",
        },
        lines: [
          {
            period: {
              start: "2030-01-16T22:00:00.000",
              end: "2030-01-17T06:00:00.000",
            },
          },
        ],
      },
    });
  });

  it("preserves separate schedules and their relative dates", () => {
    const original = snapshot();
    const value = {
      ...original,
      sharedSchedule: false,
      period: { ...original.period, start: "", end: "" },
      lines: [
        ...original.lines,
        ...original.lines.map((line) => ({
          ...line,
          period: {
            start: "2030-01-17T09:30:15.125",
            end: "2030-01-17T11:00",
            timeZone: "Europe/Amsterdam",
          },
        })),
      ],
    };
    expect(prepare(value, 7)).toMatchObject({
      outcome: "prepared",
      snapshot: {
        sharedSchedule: false,
        period: { start: "2030-01-22T22:00:00.000" },
        lines: [
          {
            period: {
              start: "2030-01-22T22:00:00.000",
              timeZone: "Europe/Moscow",
            },
          },
          {
            period: {
              start: "2030-01-24T09:30:15.125",
              end: "2030-01-24T11:00:00.000",
              timeZone: "Europe/Amsterdam",
            },
          },
        ],
      },
    });
  });

  it("preserves wall clock times across a change in UTC offset", () => {
    expect(
      prepare(
        snapshot({
          start: "2026-03-28T08:00",
          end: "2026-03-28T16:00",
          timeZone: "Europe/Amsterdam",
        }),
        1,
      ),
    ).toMatchObject({
      outcome: "prepared",
      snapshot: {
        period: {
          start: "2026-03-29T08:00:00.000",
          end: "2026-03-29T16:00:00.000",
        },
      },
    });
  });

  it("reports nonexistent and ambiguous wall times without choosing an occurrence", () => {
    for (const [start, end, zone, reason] of [
      [
        "2026-03-28T02:30",
        "2026-03-28T04:30",
        "Europe/Amsterdam",
        "nonexistent",
      ],
      ["2026-10-24T02:30", "2026-10-24T04:30", "Europe/Amsterdam", "ambiguous"],
      [
        "2026-10-03T02:15",
        "2026-10-03T04:30",
        "Australia/Lord_Howe",
        "nonexistent",
      ],
      ["2011-12-29T08:00", "2011-12-29T16:00", "Pacific/Apia", "nonexistent"],
    ] as const) {
      expect(prepare(snapshot({ start, end, timeZone: zone }), 1)).toEqual({
        outcome: "unresolved-period",
        phase: "target",
        position: null,
        reason,
      });
    }
  });

  it("reports the position of a conflicting separate schedule and returns no partial snapshot", () => {
    const original = snapshot({
      start: "2026-03-28T08:00",
      end: "2026-03-28T16:00",
      timeZone: "Europe/Moscow",
    });
    const value = {
      ...original,
      sharedSchedule: false,
      lines: [
        ...original.lines,
        ...original.lines.map((line) => ({
          ...line,
          period: {
            start: "2026-03-28T02:30",
            end: "2026-03-28T04:30",
            timeZone: "Europe/Amsterdam",
          },
        })),
      ],
    };
    expect(prepare(value, 1)).toEqual({
      outcome: "unresolved-period",
      phase: "target",
      position: 1,
      reason: "nonexistent",
    });
  });

  it("rejects invalid source times, intervals and zones before shifting", () => {
    for (const period of [
      {
        start: "2030-02-30T08:00",
        end: "2030-03-01T10:00",
        timeZone: "Europe/Moscow",
      },
      {
        start: "2030-01-15T24:00",
        end: "2030-01-16T10:00",
        timeZone: "Europe/Moscow",
      },
      {
        start: "2030-01-15T10:00",
        end: "2030-01-15T09:00",
        timeZone: "Europe/Moscow",
      },
      {
        start: "2030-01-15T08:00",
        end: "2032-01-15T09:00",
        timeZone: "Europe/Moscow",
      },
      { start: "2030-01-15T08:00", end: "", timeZone: "Europe/Moscow" },
      {
        start: "2030-01-15T08:00",
        end: "2030-01-15T10:00",
        timeZone: "Not/AZone",
      },
    ])
      expect(prepare(snapshot(period), 1)).toEqual({
        outcome: "unresolved-period",
        phase: "source",
        position: null,
        reason: "invalid",
      });
  });

  it("rejects a DST fold already present in the source", () => {
    expect(
      prepare(
        snapshot({
          start: "2026-10-25T02:30",
          end: "2026-10-25T04:30",
          timeZone: "Europe/Amsterdam",
        }),
        7,
      ),
    ).toEqual({
      outcome: "unresolved-period",
      phase: "source",
      position: null,
      reason: "ambiguous",
    });
  });

  it("handles leap dates and rejects unrepresentable target dates", () => {
    expect(
      prepare(
        snapshot({
          start: "2028-02-28T08:00",
          end: "2028-02-28T16:00",
          timeZone: "Europe/Moscow",
        }),
        1,
      ),
    ).toMatchObject({
      outcome: "prepared",
      snapshot: { period: { start: "2028-02-29T08:00:00.000" } },
    });
    expect(
      prepare(
        snapshot({
          start: "9999-12-30T08:00",
          end: "9999-12-30T16:00",
          timeZone: "UTC",
        }),
        2,
      ),
    ).toEqual({
      outcome: "unresolved-period",
      phase: "target",
      position: null,
      reason: "invalid",
    });
  });

  it("rejects a shifted interval that exceeds the existing order duration limit after a clock change", () => {
    const period = {
      start: "2027-10-28T08:00",
      end: "2028-10-28T08:00",
      timeZone: "Europe/Amsterdam",
    };
    expect(prepare(snapshot(period), 0)).toMatchObject({ outcome: "prepared" });
    expect(prepare(snapshot(period), 1)).toEqual({
      outcome: "unresolved-period",
      phase: "target",
      position: null,
      reason: "invalid",
    });
  });

  it("checks both ends of a period for ambiguity", () => {
    const period = {
      start: "2026-10-23T22:00",
      end: "2026-10-24T02:30",
      timeZone: "Europe/Amsterdam",
    };
    expect(prepare(snapshot(period), 1)).toEqual({
      outcome: "unresolved-period",
      phase: "target",
      position: null,
      reason: "ambiguous",
    });
  });

  it("rejects malformed snapshots, no positions, noninteger shifts and foreign contacts", () => {
    for (const value of [
      null,
      { ...snapshot(), lines: [] },
      { ...snapshot(), extra: true },
    ])
      expect(prepare(value, 1)).toEqual({ outcome: "invalid" });
    for (const days of [-1, 0.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])
      expect(prepare(snapshot(), days)).toEqual({ outcome: "invalid" });
    expect(
      prepareOrderOccurrence({
        snapshot: snapshot(),
        source: "MARKETPLACE",
        calendarDays: 1,
      }),
    ).toEqual({ outcome: "invalid" });
  });
});
