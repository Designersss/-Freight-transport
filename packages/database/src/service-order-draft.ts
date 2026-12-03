// An editable snapshot is not a calculated order or a reservation.
// Preserve incomplete input as bounded strings until full validation on submit.
export type OrderDraftPeriod = {
  start: string;
  end: string;
  timeZone: string;
};

export type OrderDraftPosition = {
  categoryId: string;
  quantity: string;
  period: OrderDraftPeriod;
  unit: "HOUR" | "DAY" | "SHIFT" | "TRIP" | "FIXED";
  rateRub: string;
  deliveryRub: string;
  idleHourlyRub: string;
  overtimeHourlyRub: string;
  minimumMinutes: string;
  shiftMinutes: string;
  tripsPerUnit: string;
};

export type OrderDraftSnapshot = {
  version: 1;
  regionIds: string[];
  address: string;
  contactName: string;
  contactPhone: string;
  contactComment: string;
  sharedSchedule: boolean;
  period: OrderDraftPeriod;
  lines: OrderDraftPosition[];
};

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function exactObject(
  value: unknown,
  keys: readonly string[],
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function text(value: unknown, max: number): value is string {
  return (
    typeof value === "string" &&
    value.length <= max &&
    !/[\p{Cc}\p{Cs}]/u.test(value)
  );
}

function validPeriod(value: unknown): value is OrderDraftPeriod {
  return (
    exactObject(value, ["start", "end", "timeZone"]) &&
    text(value.start, 32) &&
    text(value.end, 32) &&
    text(value.timeZone, 100) &&
    /^[A-Za-z][A-Za-z0-9_+/-]*$/.test(value.timeZone)
  );
}

function validPosition(value: unknown): value is OrderDraftPosition {
  return (
    exactObject(value, [
      "categoryId",
      "quantity",
      "period",
      "unit",
      "rateRub",
      "deliveryRub",
      "idleHourlyRub",
      "overtimeHourlyRub",
      "minimumMinutes",
      "shiftMinutes",
      "tripsPerUnit",
    ]) &&
    typeof value.categoryId === "string" &&
    (value.categoryId === "" || uuid.test(value.categoryId)) &&
    text(value.quantity, 4) &&
    validPeriod(value.period) &&
    (value.unit === "HOUR" ||
      value.unit === "DAY" ||
      value.unit === "SHIFT" ||
      value.unit === "TRIP" ||
      value.unit === "FIXED") &&
    text(value.rateRub, 13) &&
    text(value.deliveryRub, 13) &&
    text(value.idleHourlyRub, 13) &&
    text(value.overtimeHourlyRub, 13) &&
    text(value.minimumMinutes, 6) &&
    text(value.shiftMinutes, 4) &&
    text(value.tripsPerUnit, 6)
  );
}

export function validOrderDraftSnapshot(
  value: unknown,
  source: "COMPANY" | "MARKETPLACE",
): value is OrderDraftSnapshot {
  if (
    !exactObject(value, [
      "version",
      "regionIds",
      "address",
      "contactName",
      "contactPhone",
      "contactComment",
      "sharedSchedule",
      "period",
      "lines",
    ]) ||
    value.version !== 1 ||
    !Array.isArray(value.regionIds) ||
    value.regionIds.length > 1 ||
    !Array.from(value.regionIds).every(
      (id: unknown) => typeof id === "string" && uuid.test(id),
    ) ||
    !text(value.address, 500) ||
    !text(value.contactName, 200) ||
    !text(value.contactPhone, 40) ||
    !text(value.contactComment, 1000) ||
    (source === "MARKETPLACE" &&
      (value.contactName !== "" ||
        value.contactPhone !== "" ||
        value.contactComment !== "")) ||
    typeof value.sharedSchedule !== "boolean" ||
    !validPeriod(value.period) ||
    !Array.isArray(value.lines) ||
    value.lines.length > 50 ||
    !Array.from(value.lines).every(validPosition)
  ) {
    return false;
  }
  return new TextEncoder().encode(JSON.stringify(value)).byteLength <= 49_152;
}
