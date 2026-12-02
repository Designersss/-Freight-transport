import { z } from "zod";

const id = z.uuid();
const offset = z.number().int().min(0).max(10_000);
const revision = z.number().int().min(0).max(2_147_483_646);
const decimal = z.string().regex(/^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?$/);
const field = (max: number) =>
  z
    .string()
    .max(max)
    .refine((value) => !!value.trim() && !/\p{Cc}/u.test(value));
const period = z.strictObject({
  startAt: z.iso.datetime({ offset: true, precision: 3 }),
  endAt: z.iso.datetime({ offset: true, precision: 3 }),
  timeZone: z.string().min(1).max(100),
});
const kind = z.enum(["SERVICE", "REPAIR"]);
const status = z.enum(["PLANNED", "IN_PROGRESS", "COMPLETED", "CANCELLED"]);
const mutation = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("edit"),
    revision,
    kind,
    title: field(200),
    description: field(2000).nullable(),
    costRub: decimal.nullable(),
  }),
  z.strictObject({ action: z.literal("start"), revision }),
  z.strictObject({
    action: z.literal("reschedule"),
    revision,
    period,
  }),
  z.strictObject({
    action: z.literal("complete"),
    revision,
    costRub: decimal.optional(),
  }),
  z.strictObject({
    action: z.literal("cancel"),
    revision,
    reason: field(200),
  }),
]);
const meterInput = z
  .strictObject({
    id,
    measuredAt: z.iso.datetime({ precision: 3 }),
    odometerKm: decimal.optional(),
    engineHours: decimal.optional(),
    maintenanceId: id.optional(),
  })
  .refine(
    (value) =>
      value.odometerKm !== undefined || value.engineHours !== undefined,
  );
const dayRule = z.strictObject({
  title: field(200),
  unit: z.literal("DAYS"),
  interval: z.number().int().min(1).max(3650),
  dueDate: z.iso.date(),
  warningDays: z.number().int().min(0).max(3650).optional(),
});
const monthRule = dayRule.extend({
  unit: z.literal("MONTHS"),
  interval: z.number().int().min(1).max(120),
});
const meterRule = z.strictObject({
  title: field(200),
  unit: z.enum(["ODOMETER", "ENGINE_HOURS"]),
  interval: decimal.refine((value) => /[1-9]/.test(value)),
  dueValue: decimal,
  warningValue: decimal,
});
const ruleSettings = z.union([dayRule, monthRule, meterRule]);
const ruleInput = z.union([
  dayRule.extend({ id }),
  monthRule.extend({ id }),
  meterRule.extend({ id }),
]);
const ruleMutation = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("edit"),
    revision,
    settings: ruleSettings,
  }),
  z.strictObject({ action: z.literal("archive"), revision }),
  z.strictObject({
    action: z.literal("advance"),
    revision,
    maintenanceId: id,
  }),
]);

export const fleetMaintenanceCommandInput = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("maintenance-list"),
    equipmentId: id,
    offset,
  }),
  z.strictObject({
    action: z.literal("maintenance-read"),
    equipmentId: id,
    id,
  }),
  z.strictObject({
    action: z.literal("maintenance-create"),
    equipmentId: id,
    input: period.extend({
      id,
      kind,
      mode: z.enum(["planned", "historical"]),
      title: field(200),
      description: field(2000).optional(),
      costRub: decimal.optional(),
    }),
  }),
  z.strictObject({
    action: z.literal("maintenance-change"),
    equipmentId: id,
    id,
    mutation,
  }),
  z.strictObject({
    action: z.literal("maintenance-meters"),
    equipmentId: id,
    offset,
  }),
  z.strictObject({
    action: z.literal("maintenance-meter-record"),
    equipmentId: id,
    input: meterInput,
  }),
  z.strictObject({
    action: z.literal("maintenance-rule-list"),
    equipmentId: id,
    offset,
  }),
  z.strictObject({
    action: z.literal("maintenance-rule-create"),
    equipmentId: id,
    input: ruleInput,
  }),
  z.strictObject({
    action: z.literal("maintenance-rule-change"),
    equipmentId: id,
    id,
    mutation: ruleMutation,
  }),
]);

const date = z.iso.datetime();
const saved = z.strictObject({
  outcome: z.literal("saved"),
  id,
  revision: z.number().int().nonnegative(),
});
const meter = z.strictObject({
  id,
  measuredAt: date,
  odometerKm: decimal.nullable(),
  engineHours: decimal.nullable(),
});
const meterHistory = meter.extend({
  maintenanceId: id.nullable(),
  createdAt: date,
});
const work = z.strictObject({
  id,
  kind,
  status,
  revision: z.number().int().nonnegative(),
  title: z.string(),
  description: z.string().nullable(),
  actualStartAt: date.nullable(),
  actualEndAt: date.nullable(),
  timeZone: z.string(),
  cancelledAt: date.nullable(),
  cancellationReason: z.string().nullable(),
  costRub: decimal.nullable(),
  createdAt: date,
  updatedAt: date,
  reservation: z
    .strictObject({
      startAt: date,
      endAt: date,
      releasedAt: date.nullable(),
    })
    .nullable(),
  overdue: z.boolean(),
  meter: meter.nullable(),
});
const rule = z.strictObject({
  id,
  title: z.string(),
  unit: z.enum(["DAYS", "MONTHS", "ODOMETER", "ENGINE_HOURS"]),
  interval: decimal,
  warning: decimal,
  dueDate: z.iso.date().nullable(),
  dueValue: decimal.nullable(),
  revision: z.number().int().nonnegative(),
  cycle: z.number().int().nonnegative(),
  archivedAt: date.nullable(),
  lastMaintenanceId: id.nullable(),
});
const page = <T extends z.ZodType>(item: T) =>
  z.strictObject({
    outcome: z.literal("found"),
    items: z.array(item).max(50),
    hasMore: z.boolean(),
  });

export const fleetMaintenanceListOutput = page(work);
export const fleetMaintenanceReadOutput = z.strictObject({
  outcome: z.literal("found"),
  work,
});
export const fleetMaintenanceMetersOutput = page(meterHistory).extend({
  current: z.strictObject({
    odometerKm: decimal.nullable(),
    odometerMeasuredAt: date.nullable(),
    engineHours: decimal.nullable(),
    engineHoursMeasuredAt: date.nullable(),
  }),
});
export const fleetMaintenanceRulesOutput = page(rule);
export const fleetMaintenanceCommandOutput = z.union([
  fleetMaintenanceListOutput,
  fleetMaintenanceReadOutput,
  fleetMaintenanceMetersOutput,
  fleetMaintenanceRulesOutput,
  saved,
  saved.extend({ cycle: z.number().int().nonnegative() }),
  z.strictObject({ outcome: z.literal("saved"), reading: meterHistory }),
]);
