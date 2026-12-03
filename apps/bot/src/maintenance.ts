import { type FleetCommand, fleetCommandInput } from "@freight/auth/contracts";
import { Temporal } from "temporal-polyfill";
import { z } from "zod";
import { localTimestamp, parseDowntimeMessage } from "./calendar.js";

type Create = Extract<FleetCommand, { action: "maintenance-create" }>;
export type MaintenanceKind = Create["input"]["kind"];
export type MaintenanceMode = Create["input"]["mode"];

export const maintenanceSaved = z.strictObject({
  outcome: z.literal("saved"),
  id: z.uuid(),
  revision: z.number().int().nonnegative(),
});

export function parseMaintenanceMessage(
  equipmentId: string,
  id: string,
  kind: MaintenanceKind,
  mode: MaintenanceMode,
  value: string,
  timeZone: string,
): Create | null {
  const [title, start, end, cost, ...extra] = value
    .split("\n")
    .map((line) => line.trim());
  if (!title || !start || !end || extra.length) return null;
  const period = parseDowntimeMessage(
    equipmentId,
    `${start}\n${end}`,
    timeZone,
  );
  if (!period) return null;
  const parsed = fleetCommandInput.safeParse({
    action: "maintenance-create",
    equipmentId,
    input: {
      id,
      kind,
      mode,
      title,
      startAt: period.startAt,
      endAt: period.endAt,
      timeZone,
      ...(cost ? { costRub: cost.replace(",", ".") } : {}),
    },
  });
  return parsed.success && parsed.data.action === "maintenance-create"
    ? parsed.data
    : null;
}

export function parseMaintenancePeriod(
  equipmentId: string,
  value: string,
  timeZone: string,
  fixedStartAt?: string,
) {
  if (fixedStartAt === undefined) {
    const period = parseDowntimeMessage(equipmentId, value, timeZone);
    if (!period || period.reason !== undefined) return null;
    return { startAt: period.startAt, endAt: period.endAt, timeZone };
  }
  const endAt = localTimestamp(value.trim(), timeZone);
  if (!endAt) return null;
  try {
    // Preserve the reserved instant, including sub-minute precision and DST fold.
    const startAt = Temporal.Instant.from(fixedStartAt)
      .toZonedDateTimeISO(timeZone)
      .toString({
        timeZoneName: "never",
        calendarName: "never",
        fractionalSecondDigits: 3,
      });
    if (Date.parse(startAt) >= Date.parse(endAt)) return null;
    return { startAt, endAt, timeZone };
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}
