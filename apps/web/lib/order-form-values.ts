import {
  type orderDraftSnapshot,
  orderQuoteInput,
  type orderReadOutput,
  orderSaveInput,
} from "@freight/auth/contracts";
import { Temporal } from "temporal-polyfill";
import type { z } from "zod";

type Order = z.infer<typeof orderReadOutput>["order"];
type Unit = Order["lines"][number]["unit"];
export type OrderPeriod = { start: string; end: string; timeZone: string };
export type PositionValues = {
  categoryId: string;
  quantity: string;
  period: OrderPeriod;
  unit: Unit;
  rateRub: string;
  deliveryRub: string;
  idleHourlyRub: string;
  overtimeHourlyRub: string;
  minimumMinutes: string;
  shiftMinutes: string;
  tripsPerUnit: string;
};

export type OrderFormValues = {
  regionIds: string[];
  address: string;
  contactName: string;
  contactPhone: string;
  contactComment: string;
  sharedSchedule: boolean;
  period: OrderPeriod;
  lines: PositionValues[];
};

export function localOrderTime(instant: string, timeZone: string) {
  return Temporal.Instant.from(instant)
    .toZonedDateTimeISO(timeZone)
    .toPlainDateTime()
    .toString({ fractionalSecondDigits: 3 });
}

export function defaultOrderPeriod(now: string, timeZone: string): OrderPeriod {
  const start = Temporal.Instant.from(now)
    .toZonedDateTimeISO(timeZone)
    .round({ smallestUnit: "hour", roundingMode: "ceil" });
  return {
    start: localOrderTime(start.toInstant().toString(), timeZone),
    end: localOrderTime(
      start.add({ hours: 8 }).toInstant().toString(),
      timeZone,
    ),
    timeZone,
  };
}

export function newOrderPosition(period: OrderPeriod): PositionValues {
  return {
    categoryId: "",
    quantity: "1",
    period: { ...period },
    unit: "HOUR",
    rateRub: "",
    deliveryRub: "",
    idleHourlyRub: "",
    overtimeHourlyRub: "",
    minimumMinutes: "0",
    shiftMinutes: "480",
    tripsPerUnit: "1",
  };
}

export function orderFormValues(
  now: string,
  timeZone: string,
  order?: Order,
): OrderFormValues {
  const initialPeriod = defaultOrderPeriod(now, timeZone);
  const lines =
    order?.lines.map((line) => ({
      categoryId: line.category.id,
      quantity: String(line.quantity),
      period: {
        start: localOrderTime(line.startAt, line.timeZone),
        end: localOrderTime(line.endAt, line.timeZone),
        timeZone: line.timeZone,
      },
      unit: line.unit,
      rateRub: line.rateRub,
      deliveryRub: line.deliveryRub,
      idleHourlyRub: line.idleHourlyRub ?? "",
      overtimeHourlyRub: line.overtimeHourlyRub ?? "",
      minimumMinutes: String(line.minimumMinutes ?? 0),
      shiftMinutes: String(line.shiftMinutes ?? 480),
      tripsPerUnit: String(line.tripsPerUnit ?? 1),
    })) ?? [];
  const period = lines[0]?.period ?? initialPeriod;
  return {
    regionIds: order?.region ? [order.region.id] : [],
    address: order?.address ?? "",
    contactName: order?.contactName ?? "",
    contactPhone: order?.contactPhone ?? "",
    contactComment: order?.contactComment ?? "",
    sharedSchedule: order?.sharedSchedule ?? true,
    period: { ...period },
    lines: lines.length ? lines : [newOrderPosition(period)],
  };
}

export function restoreOrderDraft(
  snapshot: z.infer<typeof orderDraftSnapshot>,
): OrderFormValues {
  return {
    regionIds: snapshot.regionIds,
    address: snapshot.address,
    contactName: snapshot.contactName,
    contactPhone: snapshot.contactPhone,
    contactComment: snapshot.contactComment,
    sharedSchedule: snapshot.sharedSchedule,
    period: snapshot.period,
    lines: snapshot.lines,
  };
}

export function sameOrderPeriod(a: OrderPeriod, b: OrderPeriod) {
  return a.timeZone === b.timeZone && a.start === b.start && a.end === b.end;
}

function instant(local: string, zone: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/.test(local)) {
    return null;
  }
  try {
    return Temporal.ZonedDateTime.from(`${local}[${zone}]`, {
      disambiguation: "reject",
      overflow: "reject",
    }).toString({
      timeZoneName: "never",
      calendarName: "never",
      fractionalSecondDigits: 3,
    });
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function periodInput(period: OrderPeriod) {
  const startAt = instant(period.start, period.timeZone);
  const endAt = instant(period.end, period.timeZone);
  if (!startAt || !endAt) return null;
  const duration = Date.parse(endAt) - Date.parse(startAt);
  if (duration <= 0 || duration > 366 * 86_400_000) return null;
  return { startAt, endAt, timeZone: period.timeZone };
}

function integer(value: string) {
  return /^\d+$/.test(value) ? Number(value) : Number.NaN;
}

function money(value: string) {
  return value.trim().replace(",", ".");
}

function tariff(line: PositionValues) {
  const amounts = {
    rateRub: money(line.rateRub),
    ...(line.deliveryRub.trim()
      ? { deliveryRub: money(line.deliveryRub) }
      : {}),
    ...(line.idleHourlyRub.trim()
      ? { idleHourlyRub: money(line.idleHourlyRub) }
      : {}),
    ...(line.overtimeHourlyRub.trim()
      ? { overtimeHourlyRub: money(line.overtimeHourlyRub) }
      : {}),
  };
  switch (line.unit) {
    case "HOUR":
    case "DAY":
      return {
        ...amounts,
        unit: line.unit,
        minimumMinutes: integer(line.minimumMinutes),
      };
    case "SHIFT":
      return {
        ...amounts,
        unit: line.unit,
        minimumMinutes: integer(line.minimumMinutes),
        shiftMinutes: integer(line.shiftMinutes),
      };
    case "TRIP":
      return {
        ...amounts,
        unit: line.unit,
        tripsPerUnit: integer(line.tripsPerUnit),
      };
    case "FIXED":
      return { ...amounts, unit: line.unit };
  }
}

function orderPositions(values: OrderFormValues) {
  return values.lines.map((line) => ({
    categoryId: line.categoryId,
    quantity: integer(line.quantity),
    period: periodInput(values.sharedSchedule ? values.period : line.period),
    tariff: tariff(line),
  }));
}

export function buildOrderQuote(values: OrderFormValues) {
  return orderQuoteInput.safeParse({
    sharedSchedule: values.sharedSchedule,
    lines: orderPositions(values),
  });
}

export function buildOrderInput(
  values: OrderFormValues,
  identity: { id: string; source: Order["source"]; revision: number | null },
  submit: boolean,
) {
  const lines = orderPositions(values);
  const contacts =
    identity.source === "COMPANY"
      ? {
          ...(values.contactName.trim()
            ? { contactName: values.contactName.trim() }
            : {}),
          ...(values.contactPhone.trim()
            ? { contactPhone: values.contactPhone.trim() }
            : {}),
          ...(values.contactComment.trim()
            ? { contactComment: values.contactComment.trim() }
            : {}),
        }
      : {};
  return orderSaveInput.safeParse({
    ...identity,
    ...contacts,
    submit,
    regionId: values.regionIds.length === 1 ? values.regionIds[0] : undefined,
    address: values.address.trim(),
    sharedSchedule: values.sharedSchedule,
    lines,
  });
}
