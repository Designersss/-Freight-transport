import { z } from "zod";

export const ORDER_COMMAND_BODY_LIMIT = 65_536;

const id = z.uuid();
const offset = z.number().int().min(0).max(10_000);
const source = z.enum(["COMPANY", "MARKETPLACE"]);
const status = z.enum(["DRAFT", "SUBMITTED"]);
const revision = z.number().int().min(0).max(2_147_483_646);
const savedRevision = z.number().int().min(0).max(2_147_483_647);
const decimal = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?$/)
  .refine((value) => value === value.trim());
const total = z.string().regex(/^(?:0|[1-9][0-9]{0,21})\.[0-9]{2}$/);
const field = (max: number) =>
  z
    .string()
    .max(max)
    .refine((value) => !!value.trim() && !/\p{Cc}/u.test(value));
const timeZone = z
  .string()
  .max(100)
  .regex(/^[A-Za-z][A-Za-z0-9_+/-]*$/);
const period = z.strictObject({
  startAt: z.iso.datetime({ offset: true, precision: 3 }),
  endAt: z.iso.datetime({ offset: true, precision: 3 }),
  timeZone,
});
const minimumMinutes = z.number().int().min(0).max(527040);
const shiftMinutes = z.number().int().min(1).max(1440);
const tripsPerUnit = z.number().int().min(1).max(100000);
const quantity = z.number().int().min(1).max(1000);
const amounts = {
  rateRub: decimal,
  deliveryRub: decimal.optional(),
  idleHourlyRub: decimal.optional(),
  overtimeHourlyRub: decimal.optional(),
};

export const orderTariffInput = z.discriminatedUnion("unit", [
  z.strictObject({
    unit: z.literal("HOUR"),
    ...amounts,
    minimumMinutes: minimumMinutes.optional(),
  }),
  z.strictObject({
    unit: z.literal("DAY"),
    ...amounts,
    minimumMinutes: minimumMinutes.optional(),
  }),
  z.strictObject({
    unit: z.literal("SHIFT"),
    ...amounts,
    minimumMinutes: minimumMinutes.optional(),
    shiftMinutes: shiftMinutes.optional(),
  }),
  z.strictObject({ unit: z.literal("TRIP"), ...amounts, tripsPerUnit }),
  z.strictObject({ unit: z.literal("FIXED"), ...amounts }),
]);

const position = z.strictObject({
  categoryId: id,
  quantity,
  period,
  tariff: orderTariffInput,
});
export const orderQuoteInput = z.strictObject({
  sharedSchedule: z.boolean(),
  lines: z.array(position).min(1).max(50),
});

// Editing values are not coerced or fully validated as tariffs.
// Match the database guard, including its UTF-16 and UTF-8 limits.
const draftText = (max: number) =>
  z
    .string()
    .max(max)
    .refine((value) => value.length <= max && !/[\p{Cc}\p{Cs}]/u.test(value));
const draftId = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const draftPeriod = z.strictObject({
  start: draftText(32),
  end: draftText(32),
  timeZone,
});
const draftPosition = z.strictObject({
  categoryId: z.union([z.literal(""), draftId]),
  quantity: draftText(4),
  period: draftPeriod,
  unit: z.enum(["HOUR", "DAY", "SHIFT", "TRIP", "FIXED"]),
  rateRub: draftText(13),
  deliveryRub: draftText(13),
  idleHourlyRub: draftText(13),
  overtimeHourlyRub: draftText(13),
  minimumMinutes: draftText(6),
  shiftMinutes: draftText(4),
  tripsPerUnit: draftText(6),
});
export const orderDraftSnapshot = z
  .strictObject({
    version: z.literal(1),
    regionIds: z.array(draftId).max(1),
    address: draftText(500),
    contactName: draftText(200),
    contactPhone: draftText(40),
    contactComment: draftText(1000),
    sharedSchedule: z.boolean(),
    period: draftPeriod,
    lines: z.array(draftPosition).max(50),
  })
  .refine(
    (value) =>
      new TextEncoder().encode(JSON.stringify(value)).byteLength <= 49_152,
  );

const saveFields = {
  id,
  revision,
  submit: z.boolean(),
  regionId: id,
  address: field(500),
  sharedSchedule: z.boolean(),
  lines: z.array(position).min(1).max(50),
};

// Marketplace contact fields are not part of this contract.
export const orderSaveInput = z.discriminatedUnion("source", [
  z.strictObject({
    source: z.literal("COMPANY"),
    ...saveFields,
    contactName: field(200).optional(),
    contactPhone: field(40).optional(),
    contactComment: field(1000).optional(),
  }),
  z.strictObject({ source: z.literal("MARKETPLACE"), ...saveFields }),
]);

const labelColor = z.enum(["GRAY", "RED", "AMBER", "GREEN", "BLUE", "PURPLE"]);
const labelName = z
  .string()
  .min(1)
  .max(48)
  .refine((value) => {
    const normalized = value.normalize("NFC").trim();
    return (
      value.length <= 48 &&
      normalized.length > 0 &&
      normalized.length <= 48 &&
      !/[\p{Cc}\p{Cs}]/u.test(value)
    );
  });
const orderLabel = z.strictObject({
  id,
  name: labelName.refine((value) => value === value.normalize("NFC").trim()),
  color: labelColor,
});

const noteBody = z
  .string()
  .min(1)
  .max(2000)
  .refine((value) => {
    const normalized = value.replace(/\r\n?/g, "\n").trim();
    return (
      value.length <= 2000 &&
      normalized.length > 0 &&
      !/[\p{Cc}\p{Cs}]/u.test(normalized.replace(/[\n\t]/g, ""))
    );
  });

const templateName = draftText(100).refine((value) => {
  const name = value.normalize("NFC").trim();
  return name.length > 0 && name.length <= 100;
});

const seriesDate = z.iso.date().refine((value) => value >= "1000-01-01");
const seriesFrequency = z.enum(["DAILY", "WEEKLY", "MONTHLY"]);
const seriesFields = {
  name: templateName,
  frequency: seriesFrequency,
  weekdays: z.array(z.number().int().min(1).max(7)).max(7),
  monthDay: z.number().int().min(1).max(31).nullable(),
  startDate: seriesDate,
  endDate: seriesDate.nullable(),
  leadDays: z.number().int().min(0).max(30),
};
export const orderSeriesSettings = z
  .strictObject(seriesFields)
  .refine((value) => {
    if (
      (value.endDate !== null && value.endDate < value.startDate) ||
      new Set(value.weekdays).size !== value.weekdays.length
    )
      return false;
    switch (value.frequency) {
      case "DAILY":
        return value.weekdays.length === 0 && value.monthDay === null;
      case "WEEKLY":
        return value.weekdays.length > 0 && value.monthDay === null;
      case "MONTHLY":
        return value.weekdays.length === 0 && value.monthDay !== null;
    }
  });
const seriesChange = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("pause") }),
  z.strictObject({ action: z.literal("resume") }),
  z.strictObject({ action: z.literal("stop") }),
  z.strictObject({ action: z.literal("edit"), settings: orderSeriesSettings }),
]);

export const orderCommandInput = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("list"),
    offset,
    status: status.optional(),
    labelId: id.optional(),
    archived: z.boolean().optional(),
  }),
  z.strictObject({ action: z.literal("read"), id }),
  z.strictObject({
    action: z.literal("archive-set"),
    id,
    revision,
    archived: z.boolean(),
  }),
  z.strictObject({ action: z.literal("labels"), id: id.optional() }),
  z.strictObject({
    action: z.literal("label-create"),
    name: labelName,
    color: labelColor,
  }),
  z.strictObject({
    action: z.literal("label-edit"),
    labelId: id,
    expectedName: labelName,
    expectedColor: labelColor,
    name: labelName,
    color: labelColor,
  }),
  z.strictObject({
    action: z.literal("label-delete"),
    labelId: id,
    expectedName: labelName,
    expectedColor: labelColor,
  }),
  z.strictObject({
    action: z.literal("label-set"),
    id,
    labelId: id,
    assigned: z.boolean(),
  }),
  z.strictObject({
    action: z.literal("history"),
    id,
    beforeRevision: savedRevision.optional(),
  }),
  z.strictObject({
    action: z.literal("notes"),
    id,
    beforeId: id.optional(),
  }),
  z.strictObject({
    action: z.literal("note-create"),
    id,
    requestId: id,
    body: noteBody,
  }),
  z.strictObject({
    action: z.literal("note-edit"),
    id,
    noteId: id,
    revision,
    body: noteBody,
  }),
  z.strictObject({
    action: z.literal("note-delete"),
    id,
    noteId: id,
    revision,
  }),
  z.strictObject({ action: z.literal("categories"), regionId: id, offset }),
  z.strictObject({ action: z.literal("quote"), input: orderQuoteInput }),
  z.strictObject({ action: z.literal("create-draft"), requestId: id }),
  z.strictObject({
    action: z.literal("duplicate"),
    id,
    revision: savedRevision,
    requestId: id,
  }),
  z.strictObject({ action: z.literal("templates"), offset }),
  z.strictObject({
    action: z.literal("template-create"),
    requestId: id,
    name: templateName,
    snapshot: orderDraftSnapshot,
  }),
  z.strictObject({
    action: z.literal("template-rename"),
    id,
    revision,
    name: templateName,
  }),
  z.strictObject({ action: z.literal("template-archive"), id, revision }),
  z.strictObject({
    action: z.literal("template-use"),
    id,
    revision: savedRevision,
    requestId: id,
  }),
  z.strictObject({ action: z.literal("series-list"), offset }),
  z.strictObject({ action: z.literal("series-template"), id }),
  z.strictObject({ action: z.literal("series-occurrences"), id, offset }),
  z.strictObject({
    action: z.literal("series-create"),
    requestId: id,
    templateId: id,
    templateRevision: savedRevision,
    settings: orderSeriesSettings,
  }),
  z.strictObject({
    action: z.literal("series-change"),
    id,
    revision,
    change: seriesChange,
  }),
  z.strictObject({ action: z.literal("read-draft"), id }),
  z.strictObject({
    action: z.literal("save-draft"),
    id,
    revision,
    snapshot: orderDraftSnapshot,
  }),
  z.strictObject({ action: z.literal("save"), input: orderSaveInput }),
]);

export type OrderCommand = z.infer<typeof orderCommandInput>;

export function orderCommandAllowed(
  actor: { role: string },
  command: OrderCommand,
) {
  if (actor.role !== "COMPANY_OWNER" && actor.role !== "DISPATCHER") {
    return false;
  }
  return (
    command.action !== "save" ||
    command.input.source ===
      (actor.role === "COMPANY_OWNER" ? "COMPANY" : "MARKETPLACE")
  );
}

export function orderCommandWrites(command: OrderCommand) {
  return (
    command.action === "save" ||
    command.action === "create-draft" ||
    command.action === "duplicate" ||
    command.action === "template-create" ||
    command.action === "template-rename" ||
    command.action === "template-archive" ||
    command.action === "template-use" ||
    command.action === "series-create" ||
    command.action === "series-change" ||
    command.action === "archive-set" ||
    command.action === "note-create" ||
    command.action === "note-edit" ||
    command.action === "note-delete" ||
    command.action === "label-create" ||
    command.action === "label-edit" ||
    command.action === "label-delete" ||
    command.action === "label-set" ||
    command.action === "save-draft"
  );
}

const date = z.iso.datetime();
const category = z.strictObject({
  id,
  nameRu: z.string(),
  nameEn: z.string(),
  active: z.boolean(),
});
const summary = z.strictObject({
  id,
  source,
  status,
  revision: savedRevision,
  region: z
    .strictObject({ id, name: z.string(), active: z.boolean() })
    .nullable(),
  address: z.string().nullable(),
  plannedTotalRub: total.nullable(),
  submittedAt: date.nullable(),
  archivedAt: date.nullable(),
  createdAt: date,
  updatedAt: date,
  lineCount: z.number().int().min(0).max(50),
  labels: z.array(orderLabel).max(10),
});
const line = z.strictObject({
  id,
  position: z.number().int().min(0).max(49),
  category,
  quantity,
  startAt: date,
  endAt: date,
  timeZone,
  unit: z.enum(["HOUR", "DAY", "SHIFT", "TRIP", "FIXED"]),
  rateRub: decimal,
  minimumMinutes: minimumMinutes.nullable(),
  shiftMinutes: shiftMinutes.nullable(),
  tripsPerUnit: tripsPerUnit.nullable(),
  deliveryRub: decimal,
  idleHourlyRub: decimal.nullable(),
  overtimeHourlyRub: decimal.nullable(),
  plannedTotalRub: total,
});
const page = <T extends z.ZodType>(item: T) =>
  z.strictObject({
    outcome: z.literal("found"),
    items: z.array(item).max(50),
    hasMore: z.boolean(),
  });

export const orderListOutput = page(summary);
export const orderCategoriesOutput = page(category);
export const orderLabelsOutput = z
  .strictObject({
    outcome: z.literal("found"),
    items: z.array(orderLabel).max(100),
    assignedIds: z.array(id).max(10),
  })
  .refine(
    ({ items, assignedIds }) =>
      new Set(items.map(({ id }) => id)).size === items.length &&
      new Set(assignedIds).size === assignedIds.length &&
      assignedIds.every((labelId) => items.some(({ id }) => id === labelId)),
  );
export const orderLabelCreatedOutput = z.strictObject({
  outcome: z.literal("created"),
  label: orderLabel,
});
export const orderLabelUpdatedOutput = z.strictObject({
  outcome: z.literal("updated"),
  label: orderLabel,
});
export const orderLabelDeletedOutput = z.strictObject({
  outcome: z.literal("deleted"),
  id,
});
export const orderLabelAssignmentOutput = z.strictObject({
  outcome: z.literal("assigned"),
  orderId: id,
  labelId: id,
  assigned: z.boolean(),
});
export const orderHistoryOutput = page(
  z.strictObject({
    revision: savedRevision,
    kind: z.enum(["CREATED", "UPDATED", "SUBMITTED", "ARCHIVED", "RESTORED"]),
    createdAt: date,
    actor: z.strictObject({ firstName: z.string(), lastName: z.string() }),
  }),
)
  .extend({ nextBeforeRevision: savedRevision.nullable() })
  .refine(({ items, hasMore, nextBeforeRevision }) => {
    if (
      items.some(
        (item, index) =>
          (item.kind === "CREATED") !== (item.revision === 0) ||
          (index > 0 && (items[index - 1]?.revision ?? 0) <= item.revision),
      )
    ) {
      return false;
    }
    return hasMore
      ? items.length === 50 &&
          nextBeforeRevision !== null &&
          nextBeforeRevision > 0 &&
          nextBeforeRevision === items.at(-1)?.revision
      : nextBeforeRevision === null;
  });
const note = z
  .strictObject({
    id,
    body: noteBody,
    revision: savedRevision,
    createdAt: z.iso.datetime({ precision: 3 }),
    editedAt: z.iso.datetime({ precision: 3 }).nullable(),
    author: z.strictObject({ firstName: z.string(), lastName: z.string() }),
  })
  .refine(({ revision, editedAt }) => (revision === 0) === (editedAt === null));
export const orderNotesOutput = page(note)
  .extend({ nextBeforeId: id.nullable() })
  .refine(({ items, hasMore, nextBeforeId }) => {
    if (
      new Set(items.map((item) => item.id)).size !== items.length ||
      items.some((item, index) => {
        const previous = items[index - 1];
        return (
          previous !== undefined &&
          (previous.createdAt < item.createdAt ||
            (previous.createdAt === item.createdAt && previous.id <= item.id))
        );
      })
    ) {
      return false;
    }
    return hasMore
      ? items.length === 50 && nextBeforeId === items.at(-1)?.id
      : nextBeforeId === null;
  });
export const orderNoteCreatedOutput = z.strictObject({
  outcome: z.literal("created"),
  note,
});

export const orderNoteUpdatedOutput = z.strictObject({
  outcome: z.literal("updated"),
  id,
  revision: savedRevision,
});
export const orderNoteDeletedOutput = z.strictObject({
  outcome: z.literal("deleted"),
  id,
  revision: savedRevision.min(1),
});

export const orderReadOutput = z.strictObject({
  outcome: z.literal("found"),
  order: summary.extend({
    sharedSchedule: z.boolean(),
    contactName: z.string().nullable(),
    contactPhone: z.string().nullable(),
    contactComment: z.string().nullable(),
    lines: z.array(line).max(50),
  }),
});
export const orderArchiveSavedOutput = z.strictObject({
  outcome: z.literal("saved"),
  id,
  revision: savedRevision,
  archivedAt: date.nullable(),
});
export const orderSavedOutput = z.strictObject({
  outcome: z.literal("saved"),
  id,
  revision: savedRevision,
  status,
  plannedTotalRub: total.nullable(),
});
export const orderQuoteOutput = z.strictObject({
  outcome: z.literal("calculated"),
  lineTotalsRub: z.array(total).min(1).max(50),
  totalRub: total,
});
export const orderDraftCreatedOutput = z.strictObject({
  outcome: z.literal("resolved"),
  id,
  source,
  revision: savedRevision,
  status,
});
export const orderDraftReadOutput = z
  .strictObject({
    outcome: z.literal("found"),
    id,
    source,
    revision: savedRevision,
    snapshot: orderDraftSnapshot.nullable(),
  })
  .refine(
    ({ source, snapshot }) =>
      source === "COMPANY" ||
      snapshot === null ||
      (snapshot.contactName === "" &&
        snapshot.contactPhone === "" &&
        snapshot.contactComment === ""),
  );
export const orderDraftSavedOutput = orderSavedOutput.extend({
  status: z.literal("DRAFT"),
  plannedTotalRub: z.null(),
});
const templateSummary = z.strictObject({
  id,
  name: templateName,
  revision: savedRevision,
  createdAt: date,
  updatedAt: date,
});
export const orderTemplatesOutput = z.strictObject({
  outcome: z.literal("found"),
  items: z.array(templateSummary).max(50),
  hasMore: z.boolean(),
});
export const orderTemplateCreatedOutput = z.strictObject({
  outcome: z.literal("created"),
  template: templateSummary,
});
export const orderTemplateChangedOutput = z.strictObject({
  outcome: z.literal("saved"),
  id,
  revision: savedRevision,
});
export const orderSeriesSummary = z
  .strictObject({
    id,
    templateId: id,
    templateRevision: savedRevision,
    ...seriesFields,
    anchorDate: seriesDate,
    timeZone,
    state: z.enum(["ACTIVE", "PAUSED", "STOPPED", "FINISHED"]),
    nextDate: seriesDate.nullable(),
    revision: savedRevision,
    createdAt: date,
    updatedAt: date,
  })
  .refine(
    (value) =>
      (value.state === "ACTIVE" || value.state === "PAUSED") ===
      (value.nextDate !== null),
  );
const orderOccurrenceSummary = z
  .strictObject({
    id,
    occurrenceDate: seriesDate,
    seriesRevision: savedRevision,
    state: z.enum(["CREATED", "MISSED", "ATTENTION"]),
    reason: z
      .enum(["START_PASSED", "INVALID_PERIOD", "AMBIGUOUS", "NONEXISTENT"])
      .nullable(),
    orderId: id.nullable(),
    createdAt: date,
  })
  .refine((value) =>
    value.state === "CREATED"
      ? value.reason === null && value.orderId !== null
      : value.orderId === null &&
        (value.state === "MISSED"
          ? value.reason === "START_PASSED"
          : value.reason !== null && value.reason !== "START_PASSED"),
  );
export const orderSeriesTemplateOutput = z.strictObject({
  outcome: z.literal("found"),
  template: z.strictObject({ id, name: templateName, revision: savedRevision }),
  schedule: z
    .strictObject({
      anchorDate: seriesDate,
      earliestDate: seriesDate,
      timeZone,
    })
    .nullable(),
});
export const orderSeriesListOutput = z.strictObject({
  outcome: z.literal("found"),
  items: z.array(orderSeriesSummary).max(50),
  hasMore: z.boolean(),
});
export const orderOccurrencesOutput = z.strictObject({
  outcome: z.literal("found"),
  series: orderSeriesSummary,
  items: z.array(orderOccurrenceSummary).max(50),
  hasMore: z.boolean(),
});
export const orderSeriesCreatedOutput = z.strictObject({
  outcome: z.literal("created"),
  series: orderSeriesSummary,
});
export const orderSeriesChangedOutput = z.strictObject({
  outcome: z.literal("saved"),
  series: orderSeriesSummary,
});
export const orderCommandOutput = z.union([
  orderSeriesListOutput,
  orderSeriesTemplateOutput,
  orderOccurrencesOutput,
  orderSeriesCreatedOutput,
  orderSeriesChangedOutput,
  orderTemplatesOutput,
  orderTemplateCreatedOutput,
  orderTemplateChangedOutput,
  orderListOutput,
  orderCategoriesOutput,
  orderLabelsOutput,
  orderLabelCreatedOutput,
  orderLabelUpdatedOutput,
  orderLabelDeletedOutput,
  orderLabelAssignmentOutput,
  orderHistoryOutput,
  orderNotesOutput,
  orderNoteCreatedOutput,
  orderNoteUpdatedOutput,
  orderNoteDeletedOutput,
  orderReadOutput,
  orderArchiveSavedOutput,
  orderSavedOutput,
  orderQuoteOutput,
  orderDraftCreatedOutput,
  orderDraftReadOutput,
]);

export type OrderFailure =
  | "invalid"
  | "invalid-catalog"
  | "denied"
  | "not-found"
  | "conflict";

export interface OrderDirectory {
  executeOrder(
    actor: { userId: string; role: string },
    command: OrderCommand,
  ): Promise<unknown>;
}
