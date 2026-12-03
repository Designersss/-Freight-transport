import {
  calculateOrderPlan,
  type OrderPlanLine,
  type OrderTariff,
  quoteServiceOrder,
} from "@freight/database";
import { describe, expect, it } from "vitest";

const hourMs = 3_600_000;

function line(tariff: OrderTariff, hours = 8, quantity = 1): OrderPlanLine {
  return { tariff, durationMs: hours * hourMs, quantity };
}

function expectPlan(
  lines: OrderPlanLine[],
  totalRub: string,
  lineTotalsRub = [totalRub],
) {
  expect(calculateOrderPlan(lines)).toEqual({
    outcome: "calculated",
    lineTotalsRub,
    totalRub,
  });
}

describe("Order quote", () => {
  const position = {
    categoryId: "e78abed1-e5ec-4ec3-a15a-d80a0db8d3dd",
    quantity: 2,
    period: {
      startAt: "2030-01-15T08:00:00.000+03:00",
      endAt: "2030-01-15T16:00:00.000+03:00",
      timeZone: "Europe/Moscow",
    },
    tariff: { unit: "HOUR", rateRub: "1000.50" } as const,
  };

  it("calculates from validated schedule instants and rates", () => {
    expect(
      quoteServiceOrder({ sharedSchedule: true, lines: [position] }),
    ).toEqual({
      outcome: "calculated",
      lineTotalsRub: ["16008.00"],
      totalRub: "16008.00",
    });
    const second = {
      ...position,
      quantity: 1,
      tariff: { unit: "SHIFT", rateRub: "8000" } as const,
      period: { ...position.period, endAt: "2030-01-15T17:00:00.000+03:00" },
    };
    expect(
      quoteServiceOrder({ sharedSchedule: false, lines: [position, second] }),
    ).toEqual({
      outcome: "calculated",
      lineTotalsRub: ["16008.00", "9000.00"],
      totalRub: "25008.00",
    });
    expect(
      quoteServiceOrder({ sharedSchedule: true, lines: [position, second] }),
    ).toEqual({ outcome: "invalid" });
  });

  it("rejects incorrect offsets and out-of-range quantities", () => {
    const invalid = [
      { ...position, quantity: 1001 },
      { ...position, period: { ...position.period, timeZone: "UTC" } },
      {
        ...position,
        period: {
          startAt: "2030-10-27T02:30:00.000+02:00",
          endAt: "2030-10-27T04:30:00.000+01:00",
          timeZone: "Europe/Amsterdam",
        },
      },
    ];
    for (const line of invalid) {
      expect(quoteServiceOrder({ sharedSchedule: true, lines: [line] })).toEqual(
        { outcome: "invalid" },
      );
    }
  });
});

describe("Order plan pricing", () => {
  it("calculates hourly, shift and daily prices proportionally", () => {
    expectPlan([line({ unit: "HOUR", rateRub: "1500.50" }, 8, 2)], "24008.00");
    expectPlan([line({ unit: "SHIFT", rateRub: "8000" }, 12, 2)], "24000.00");
    expectPlan(
      [line({ unit: "SHIFT", rateRub: "6000", shiftMinutes: 360 }, 3)],
      "3000.00",
    );
    expectPlan([line({ unit: "DAY", rateRub: "24000" }, 30)], "30000.00");
  });

  it("calculates trips per unit and fixed prices independently of duration", () => {
    expectPlan(
      [line({ unit: "TRIP", rateRub: "1000.25", tripsPerUnit: 3 }, 8, 2)],
      "6001.50",
    );
    expectPlan(
      [line({ unit: "FIXED", rateRub: "5000", deliveryRub: "250" }, 2, 3)],
      "15750.00",
    );
  });

  it("applies minimum duration and delivery without billing unknown actual work", () => {
    expectPlan(
      [
        line(
          {
            unit: "HOUR",
            rateRub: "1000",
            minimumMinutes: 180,
            deliveryRub: "250.50",
            idleHourlyRub: "200",
            overtimeHourlyRub: "1500",
          },
          2,
          2,
        ),
      ],
      "6501.00",
    );
    expectPlan(
      [line({ unit: "SHIFT", rateRub: "8000", minimumMinutes: 480 }, 2)],
      "8000.00",
    );
    expectPlan(
      [line({ unit: "DAY", rateRub: "24000", minimumMinutes: 60 }, 2)],
      "2000.00",
    );
  });

  it("rounds each position half-up after multiplying by equipment quantity", () => {
    expectPlan([line({ unit: "HOUR", rateRub: "0.01" }, 0.5, 3)], "0.02");
    expectPlan(
      [
        line({ unit: "HOUR", rateRub: "0.01" }, 0.5),
        line({ unit: "HOUR", rateRub: "0.01" }, 0.5),
      ],
      "0.02",
      ["0.01", "0.01"],
    );
    expectPlan([line({ unit: "HOUR", rateRub: "0.01" }, 0.25)], "0.00");
  });

  it("retains zero prices and exact amounts beyond safe Number precision", () => {
    expectPlan([line({ unit: "FIXED", rateRub: "0" })], "0.00");
    expectPlan(
      [line({ unit: "FIXED", rateRub: "9999999999.99" }, 1, 1_000_000)],
      "9999999999990000.00",
    );
  });

  it("rejects malformed or negative monetary terms", () => {
    for (const rateRub of ["-1", "1e2", "1.001", "1\n", "", "10000000000"]) {
      expect(calculateOrderPlan([line({ unit: "HOUR", rateRub })])).toEqual({
        outcome: "invalid",
        lineIndex: 0,
      });
    }
    const invalid: OrderTariff[] = [
      { unit: "FIXED", rateRub: "1", deliveryRub: "-1" },
      { unit: "FIXED", rateRub: "1", idleHourlyRub: "bad" },
      { unit: "FIXED", rateRub: "1", overtimeHourlyRub: "1.001" },
    ];
    for (const tariff of invalid) {
      expect(calculateOrderPlan([line(tariff)])).toEqual({
        outcome: "invalid",
        lineIndex: 0,
      });
    }
  });

  it("rejects invalid quantities, elapsed durations and unit parameters", () => {
    const valid = line({ unit: "FIXED", rateRub: "1" });
    for (const invalid of [
      { quantity: 0 },
      { quantity: 1.5 },
      { durationMs: 0 },
      { durationMs: -1 },
      { durationMs: Number.NaN },
      { durationMs: Number.POSITIVE_INFINITY },
    ]) {
      expect(calculateOrderPlan([valid, { ...valid, ...invalid }])).toEqual({
        outcome: "invalid",
        lineIndex: 1,
      });
    }
    const invalidTariffs: OrderTariff[] = [
      { unit: "HOUR", rateRub: "1", minimumMinutes: -1 },
      { unit: "SHIFT", rateRub: "1", shiftMinutes: 0 },
      { unit: "TRIP", rateRub: "1", tripsPerUnit: 1.5 },
    ];
    for (const tariff of invalidTariffs) {
      expect(calculateOrderPlan([line(tariff)])).toEqual({
        outcome: "invalid",
        lineIndex: 0,
      });
    }
    expect(calculateOrderPlan([])).toEqual({
      outcome: "invalid",
      lineIndex: null,
    });
  });
});
