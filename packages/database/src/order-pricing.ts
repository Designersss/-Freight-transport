type TariffAmounts = {
  rateRub: string;
  deliveryRub?: string;
  idleHourlyRub?: string;
  overtimeHourlyRub?: string;
};

export type OrderTariff = TariffAmounts &
  (
    | { unit: "HOUR" | "DAY"; minimumMinutes?: number }
    | { unit: "SHIFT"; shiftMinutes?: number; minimumMinutes?: number }
    | { unit: "TRIP"; tripsPerUnit: number }
    | { unit: "FIXED" }
  );

export type OrderPlanLine = {
  quantity: number;
  // Elapsed milliseconds from the validated schedule, not a user-entered duration.
  durationMs: number;
  tariff: OrderTariff;
};

const moneyPattern = /^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?$/;
const minuteMs = 60_000n;

function moneyInKopecks(value: string): bigint | null {
  if (
    typeof value !== "string" ||
    value.trim() !== value ||
    !moneyPattern.test(value)
  ) {
    return null;
  }
  const [whole = "0", fraction = ""] = value.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}

function formatMoney(value: bigint): string {
  return `${value / 100n}.${String(value % 100n).padStart(2, "0")}`;
}

function positiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function lineKopecks(line: OrderPlanLine): bigint | null {
  if (!positiveInteger(line.quantity) || !positiveInteger(line.durationMs)) {
    return null;
  }
  const { tariff } = line;
  const rate = moneyInKopecks(tariff.rateRub);
  const delivery = moneyInKopecks(tariff.deliveryRub ?? "0");
  if (
    rate === null ||
    delivery === null ||
    moneyInKopecks(tariff.idleHourlyRub ?? "0") === null ||
    moneyInKopecks(tariff.overtimeHourlyRub ?? "0") === null
  ) {
    return null;
  }

  let numerator = 1n;
  let denominator = 1n;
  switch (tariff.unit) {
    case "HOUR":
    case "SHIFT":
    case "DAY": {
      const minimum = tariff.minimumMinutes ?? 0;
      const unitMinutes =
        tariff.unit === "SHIFT"
          ? (tariff.shiftMinutes ?? 480)
          : tariff.unit === "DAY"
            ? 1440
            : 60;
      if (
        !Number.isSafeInteger(minimum) ||
        minimum < 0 ||
        !positiveInteger(unitMinutes)
      ) {
        return null;
      }
      const duration = BigInt(line.durationMs);
      const minimumMs = BigInt(minimum) * minuteMs;
      numerator = duration < minimumMs ? minimumMs : duration;
      denominator = BigInt(unitMinutes) * minuteMs;
      break;
    }
    case "TRIP":
      if (!positiveInteger(tariff.tripsPerUnit)) return null;
      numerator = BigInt(tariff.tripsPerUnit);
      break;
    case "FIXED":
      break;
    default:
      return null;
  }

  const quantity = BigInt(line.quantity);
  // Round the entire position once (half-up), not each unit of equipment.
  const work =
    (2n * rate * numerator * quantity + denominator) / (2n * denominator);
  // Idle and overtime rates are saved terms for later confirmed actual work.
  return work + delivery * quantity;
}

export function calculateOrderPlan(lines: readonly OrderPlanLine[]) {
  if (lines.length === 0) {
    return { outcome: "invalid" as const, lineIndex: null };
  }
  let total = 0n;
  const lineTotalsRub: string[] = [];
  for (const [lineIndex, line] of lines.entries()) {
    const amount = lineKopecks(line);
    if (amount === null) return { outcome: "invalid" as const, lineIndex };
    total += amount;
    lineTotalsRub.push(formatMoney(amount));
  }
  return {
    outcome: "calculated" as const,
    lineTotalsRub,
    totalRub: formatMoney(total),
  };
}
