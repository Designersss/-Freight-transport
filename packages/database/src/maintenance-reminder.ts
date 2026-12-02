import { Prisma } from "../generated/client/index.js";

const decimalPattern = /^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?$/;
const dayMs = 86_400_000;

export type MaintenanceReminderInput =
  | { kind: "date"; dueDate: string; today: string; warningDays?: number }
  | {
      kind: "odometer" | "engineHours";
      dueValue: string;
      currentValue: string | null;
      warningValue: string;
    };

function calendarDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const instant = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(+instant) &&
    instant.toISOString().slice(0, 10) === value
    ? +instant / dayMs
    : null;
}

// The caller supplies the current calendar date in the equipment's zone.
// Missing readings are unknown, not zero. No forecast from incomplete data.
export function evaluateMaintenanceReminder(input: MaintenanceReminderInput) {
  if (input.kind === "date") {
    const due = calendarDay(input.dueDate);
    const today = calendarDay(input.today);
    const warningDays = input.warningDays ?? 7;
    if (
      due === null ||
      today === null ||
      !Number.isInteger(warningDays) ||
      warningDays < 0 ||
      warningDays > 3650
    ) {
      return { outcome: "invalid" as const };
    }
    const remaining = due - today;
    return {
      outcome: "evaluated" as const,
      status:
        remaining <= 0
          ? ("due" as const)
          : remaining <= warningDays
            ? ("upcoming" as const)
            : ("ok" as const),
      remaining: String(remaining),
    };
  }
  if (
    !decimalPattern.test(input.dueValue) ||
    !decimalPattern.test(input.warningValue) ||
    (input.currentValue !== null &&
      !decimalPattern.test(input.currentValue))
  ) {
    return { outcome: "invalid" as const };
  }
  if (input.currentValue === null) {
    return { outcome: "unknown" as const };
  }
  const remaining = new Prisma.Decimal(input.dueValue).minus(
    input.currentValue,
  );
  return {
    outcome: "evaluated" as const,
    status: remaining.lte(0)
      ? ("due" as const)
      : remaining.lte(input.warningValue)
        ? ("upcoming" as const)
        : ("ok" as const),
    remaining: remaining.toFixed(2),
  };
}
