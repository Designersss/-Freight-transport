import { describe, expect, it } from "vitest";
import { parseOrderPeriod, parseOrderPosition } from "./order-entry.js";

const id = "00000000-0000-4000-8000-000000000001";
const period = {
  startAt: "2030-01-15T08:00:00.000+03:00",
  endAt: "2030-01-15T16:00:00.000+03:00",
  timeZone: "Europe/Moscow",
};

describe("order input", () => {
  it("uses eight elapsed hours by default and accepts explicit bounds", () => {
    expect(parseOrderPeriod("2030-01-15 08:00", period.timeZone)).toEqual(
      period,
    );
    expect(
      parseOrderPeriod("2030-01-15 08:00\n2030-01-15 16:00", period.timeZone),
    ).toEqual(period);
  });
  it.each([
    "2030-03-31 02:30",
    "2030-10-27 02:30",
    "2030-02-30 10:00",
    "2030-01-15 08:00\n2030-01-15 07:00",
  ])("rejects invalid or ambiguous local periods: %s", (value) => {
    expect(parseOrderPeriod(value, "Europe/Berlin")).toBeNull();
  });
  it.each(["HOUR", "DAY", "FIXED"] as const)(
    "parses %s using the shared contract",
    (unit) => {
      expect(parseOrderPosition(id, period, unit, "2\n1000,50")).toMatchObject({
        quantity: 2,
        tariff: { unit, rateRub: "1000.50" },
      });
    },
  );
  it("handles shift duration and requires trip count", () => {
    expect(
      parseOrderPosition(id, period, "SHIFT", "1\n1000")?.tariff,
    ).toMatchObject({ shiftMinutes: 480 });
    expect(
      parseOrderPosition(id, period, "SHIFT", "1\n1000\n600")?.tariff,
    ).toMatchObject({ shiftMinutes: 600 });
    expect(
      parseOrderPosition(id, period, "TRIP", "1\n1000\n3")?.tariff,
    ).toMatchObject({ tripsPerUnit: 3 });
    expect(parseOrderPosition(id, period, "TRIP", "1\n1000")).toBeNull();
  });
  it.each(["0\n100", "1.5\n100", "1\n-1", "1\n1e4", "1\n100\n2", "1\n100.001"])(
    "rejects malformed or out-of-range tariff %s",
    (value) => {
      expect(parseOrderPosition(id, period, "HOUR", value)).toBeNull();
    },
  );
});
