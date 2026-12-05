import {
  orderQuoteInput,
  type orderTariffInput,
} from "@freight/auth/contracts";
import { Temporal } from "temporal-polyfill";
import type { z } from "zod";
import { localTimestamp } from "./calendar.js";

export type OrderPosition = z.infer<typeof orderQuoteInput>["lines"][number];
export type OrderPeriod = OrderPosition["period"];
export type OrderUnit = z.infer<typeof orderTariffInput>["unit"];

export const botOrderUnits = ["HOUR", "SHIFT", "DAY", "TRIP", "FIXED"] as const;

export function parseOrderPeriod(
  value: string,
  timeZone: string,
): OrderPeriod | null {
  const [start, end, ...extra] = value
    .trim()
    .split("\n")
    .map((line) => line.trim());
  if (!start || extra.length) return null;
  const startAt = localTimestamp(start, timeZone);
  if (!startAt) return null;
  const endAt = end
    ? localTimestamp(end, timeZone)
    : Temporal.Instant.from(startAt)
        .add({ hours: 8 })
        .toZonedDateTimeISO(timeZone)
        .toString({
          timeZoneName: "never",
          calendarName: "never",
          fractionalSecondDigits: 3,
        });
  if (!endAt || Date.parse(startAt) >= Date.parse(endAt)) return null;
  return { startAt, endAt, timeZone };
}

// Parse presentation text only; the shared order contract validates all amounts,
// quantities, tariff-specific fields and periods. Calculation stays on the API.
export function parseOrderPosition(
  categoryId: string,
  period: OrderPeriod,
  unit: OrderUnit,
  value: string,
): OrderPosition | null {
  const [quantity, rate, count, ...extra] = value
    .trim()
    .split("\n")
    .map((line) => line.trim());
  if (!quantity || !rate || extra.length || !/^\d+$/.test(quantity))
    return null;
  if (
    count !== undefined &&
    (!/^\d+$/.test(count) || (unit !== "SHIFT" && unit !== "TRIP"))
  )
    return null;
  if (unit === "TRIP" && count === undefined) return null;
  const tariff = {
    unit,
    rateRub: rate.replace(",", "."),
    ...(unit === "SHIFT"
      ? { shiftMinutes: count === undefined ? 480 : Number(count) }
      : {}),
    ...(unit === "TRIP" ? { tripsPerUnit: Number(count) } : {}),
  };
  const parsed = orderQuoteInput.shape.lines.element.safeParse({
    categoryId,
    period,
    quantity: Number(quantity),
    tariff,
  });
  return parsed.success ? parsed.data : null;
}
