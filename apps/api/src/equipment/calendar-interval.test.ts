import { parseCalendarInterval } from "@freight/database";
import { describe, expect, it } from "vitest";

describe("Calendar local time", () => {
  it("preserves the instants of a night shift in the object timezone", () => {
    const result = parseCalendarInterval({
      startAt: "2030-01-04T22:00:00+03:00",
      endAt: "2030-01-05T06:00:00+03:00",
      timeZone: "Europe/Moscow",
    });
    expect(result).toEqual({
      startAt: new Date("2030-01-04T19:00:00Z"),
      endAt: new Date("2030-01-05T03:00:00Z"),
      timeZone: "Europe/Moscow",
    });
  });

  it("rejects nonexistent DST times and accepts explicitly selected folds", () => {
    expect(
      parseCalendarInterval({
        startAt: "2026-03-29T02:30:00+01:00",
        endAt: "2026-03-29T04:30:00+02:00",
        timeZone: "Europe/Amsterdam",
      }),
    ).toBeNull();
    expect(
      parseCalendarInterval({
        startAt: "2026-10-25T02:30:00+02:00",
        endAt: "2026-10-25T02:30:00+01:00",
        timeZone: "Europe/Amsterdam",
      }),
    ).toEqual({
      startAt: new Date("2026-10-25T00:30:00Z"),
      endAt: new Date("2026-10-25T01:30:00Z"),
      timeZone: "Europe/Amsterdam",
    });
  });

  it("rejects both occurrences of an ambiguous local hour for account scheduling", () => {
    for (const offset of ["+02:00", "+01:00"]) {
      expect(
        parseCalendarInterval(
          {
            startAt: `2026-10-25T02:30:00${offset}`,
            endAt: "2026-10-25T04:30:00+01:00",
            timeZone: "Europe/Amsterdam",
          },
          true,
        ),
      ).toBeNull();
    }
    expect(
      parseCalendarInterval(
        {
          startAt: "2026-10-25T03:30:00+01:00",
          endAt: "2026-10-25T04:30:00+01:00",
          timeZone: "Europe/Amsterdam",
        },
        true,
      ),
    ).not.toBeNull();
  });

  it("permits only the stored occurrence of a repeated hour when extending work", () => {
    const first = "2026-10-25T02:30:00.123+02:00";
    const second = "2026-10-25T02:30:00.123+01:00";
    const period = {
      startAt: first,
      endAt: "2026-10-25T04:30:00+01:00",
      timeZone: "Europe/Amsterdam",
    };
    for (const [startAt, other] of [
      [first, second],
      [second, first],
    ] as const) {
      const fixed = new Date(startAt);
      expect(
        parseCalendarInterval({ ...period, startAt }, true, fixed),
      ).toEqual({
        startAt: fixed,
        endAt: new Date(period.endAt),
        timeZone: period.timeZone,
      });
      expect(
        parseCalendarInterval({ ...period, startAt: other }, true, fixed),
      ).toBeNull();
      expect(parseCalendarInterval({ ...period, startAt }, true)).toBeNull();
    }
    expect(
      parseCalendarInterval(
        { ...period, endAt: second },
        true,
        new Date(first),
      ),
    ).toBeNull();
  });

  it("rejects wrong offsets, invalid dates and empty or reversed intervals", () => {
    const valid = {
      startAt: "2030-01-04T08:00:00+03:00",
      endAt: "2030-01-04T16:00:00+03:00",
      timeZone: "Europe/Moscow",
    };
    for (const invalid of [
      { startAt: "2030-01-04T08:00:00Z" },
      { startAt: "2030-01-04T08:00:00" },
      { startAt: "2030-02-30T08:00:00+03:00" },
      { startAt: "2030-01-04T24:00:00+03:00" },
      { timeZone: "Not/AZone" },
      { timeZone: "+03:00" },
      { endAt: valid.startAt },
      { endAt: "2030-01-04T07:00:00+03:00" },
    ]) {
      expect(parseCalendarInterval({ ...valid, ...invalid })).toBeNull();
    }
  });
});
