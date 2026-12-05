import { randomUUID } from "node:crypto";
import { Prisma } from "../generated/client/index.js";
import {
  type CalendarIntervalInput,
  parseCalendarInterval,
} from "./calendar-interval.js";
import { lockOwnedCompany } from "./company-access.js";
import type { DatabaseClient, DatabaseTransaction } from "./index.js";
import {
  calculateOrderPlan,
  type OrderPlanLine,
  type OrderTariff,
} from "./order-pricing.js";
import { appendOutboxEvent } from "./outbox.js";
import { orderCatalogFilter } from "./service-order-catalog.js";
import { validOrderDraftSnapshot } from "./service-order-draft.js";
import { appendUserInvalidation } from "./user-events.js";

type OrderChange = {
  orderId: string;
  actorUserId: string;
  source: "MARKETPLACE" | "COMPANY";
  companyId: string | null;
  revision: number;
  kind: "CREATED" | "UPDATED" | "SUBMITTED" | "ARCHIVED" | "RESTORED";
};

const orderChangeEvents = {
  CREATED: "order.draft.created.v1",
  UPDATED: "order.draft.updated.v1",
  SUBMITTED: "order.submitted.v1",
  ARCHIVED: "order.archived.v1",
  RESTORED: "order.restored.v1",
} as const;

// A persistent audit entry and its delivery event commit with the order.
export async function appendOrderChange(
  tx: DatabaseTransaction,
  change: OrderChange,
) {
  const { orderId, actorUserId, source, companyId, revision, kind } = change;
  await tx.serviceOrderHistory.create({
    data: { orderId, actorUserId, revision, kind },
  });
  await appendOutboxEvent(tx, {
    eventType: orderChangeEvents[kind],
    aggregateId: orderId,
    payload: {
      source,
      companyId,
      actorUserId,
      revision,
      status: kind === "SUBMITTED" ? "SUBMITTED" : "DRAFT",
    },
  });
  await appendUserInvalidation(tx, actorUserId);
}

export interface ServiceOrderPositionInput {
  categoryId: string;
  quantity: number;
  period: CalendarIntervalInput;
  tariff: OrderTariff;
}

// Full, normalized positions only. Creation and incomplete editing are separate operations.
// actorUserId comes from the authenticated server, never from this input.
export interface SaveServiceOrderInput {
  id: string;
  source: "MARKETPLACE" | "COMPANY";
  revision: number;
  submit: boolean;
  regionId: string;
  address: string;
  sharedSchedule: boolean;
  contactName?: string;
  contactPhone?: string;
  contactComment?: string;
  lines: readonly ServiceOrderPositionInput[];
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxDurationMs = 366 * 86_400_000;
const maxMinutes = 527040;

function integerInRange(value: number, min: number, max: number) {
  return Number.isInteger(value) && value >= min && value <= max;
}

function cleanText(value: string, limit: number) {
  const trimmed = value.trim();
  return trimmed && trimmed.length <= limit && !/\p{Cc}/u.test(value)
    ? trimmed
    : null;
}

function normalizePosition(line: ServiceOrderPositionInput, position: number) {
  if (
    !uuidPattern.test(line.categoryId) ||
    !integerInRange(line.quantity, 1, 1000)
  ) {
    return null;
  }
  const period = parseCalendarInterval(line.period, true);
  if (!period) return null;
  const durationMs = +period.endAt - +period.startAt;
  if (durationMs > maxDurationMs) return null;

  const { tariff } = line;
  const minimumMinutes =
    tariff.unit === "HOUR" || tariff.unit === "DAY" || tariff.unit === "SHIFT"
      ? (tariff.minimumMinutes ?? 0)
      : null;
  const shiftMinutes =
    tariff.unit === "SHIFT" ? (tariff.shiftMinutes ?? 480) : null;
  const tripsPerUnit = tariff.unit === "TRIP" ? tariff.tripsPerUnit : null;
  if (
    (minimumMinutes !== null &&
      !integerInRange(minimumMinutes, 0, maxMinutes)) ||
    (shiftMinutes !== null && !integerInRange(shiftMinutes, 1, 1440)) ||
    (tripsPerUnit !== null && !integerInRange(tripsPerUnit, 1, 100000))
  ) {
    return null;
  }

  return {
    period,
    plan: {
      quantity: line.quantity,
      durationMs,
      tariff,
    } satisfies OrderPlanLine,
    row: {
      position,
      categoryId: line.categoryId.toLowerCase(),
      quantity: line.quantity,
      ...period,
      unit: tariff.unit,
      rateRub: tariff.rateRub,
      minimumMinutes,
      shiftMinutes,
      tripsPerUnit,
      deliveryRub: tariff.deliveryRub ?? "0",
      idleHourlyRub: tariff.idleHourlyRub ?? null,
      overtimeHourlyRub: tariff.overtimeHourlyRub ?? null,
    },
  };
}

function normalizePositions(
  input: Pick<SaveServiceOrderInput, "sharedSchedule" | "lines">,
) {
  if (
    typeof input.sharedSchedule !== "boolean" ||
    input.lines.length < 1 ||
    input.lines.length > 50
  ) {
    return null;
  }
  const positions = [];
  for (const [index, line] of input.lines.entries()) {
    const position = normalizePosition(line, index);
    if (!position) return null;
    const first = positions[0]?.period;
    if (
      input.sharedSchedule &&
      first &&
      (+first.startAt !== +position.period.startAt ||
        +first.endAt !== +position.period.endAt ||
        first.timeZone !== position.period.timeZone)
    ) {
      return null;
    }
    positions.push(position);
  }

  const plan = calculateOrderPlan(positions.map((position) => position.plan));
  if (plan.outcome !== "calculated") return null;
  return { positions, plan };
}

// Pure quote: no catalog lookup, persistence, event or reservation.
export function quoteServiceOrder(
  input: Pick<SaveServiceOrderInput, "sharedSchedule" | "lines">,
) {
  const normalized = normalizePositions(input);
  return normalized?.plan ?? { outcome: "invalid" as const };
}

function normalizeOrder(input: SaveServiceOrderInput) {
  const address = cleanText(input.address, 500);
  const contactName =
    input.contactName === undefined ? null : cleanText(input.contactName, 200);
  const contactPhone =
    input.contactPhone === undefined ? null : cleanText(input.contactPhone, 40);
  const contactComment =
    input.contactComment === undefined
      ? null
      : cleanText(input.contactComment, 1000);
  if (
    !uuidPattern.test(input.id) ||
    !uuidPattern.test(input.regionId) ||
    (input.source !== "COMPANY" && input.source !== "MARKETPLACE") ||
    !integerInRange(input.revision, 0, 2_147_483_646) ||
    typeof input.submit !== "boolean" ||
    !address ||
    (input.contactName !== undefined && !contactName) ||
    (input.contactPhone !== undefined && !contactPhone) ||
    (input.contactComment !== undefined && !contactComment) ||
    (input.source === "MARKETPLACE" &&
      (contactName !== null ||
        contactPhone !== null ||
        contactComment !== null))
  ) {
    return null;
  }

  const normalized = normalizePositions(input);
  if (!normalized) return null;
  const { positions, plan } = normalized;
  const id = input.id.toLowerCase();
  const lines = positions.map(({ row }, index) => {
    const plannedTotalRub = plan.lineTotalsRub[index];
    if (plannedTotalRub === undefined) {
      throw new Error("Missing calculated order position");
    }
    return {
      ...row,
      id: randomUUID(),
      orderId: id,
      plannedTotalRub,
    } satisfies Prisma.ServiceOrderLineCreateManyInput;
  });

  return {
    id,
    regionId: input.regionId.toLowerCase(),
    address,
    contactName,
    contactPhone,
    contactComment,
    lines,
    totalRub: plan.totalRub,
  };
}

async function orderCompany(
  tx: DatabaseTransaction,
  actorUserId: string,
  source: SaveServiceOrderInput["source"],
) {
  if (source === "COMPANY") {
    const company = await lockOwnedCompany(tx, actorUserId);
    return company ? { companyId: company.id } : null;
  }
  const [dispatcher] = await tx.$queryRaw<{ user_id: string }[]>`
    SELECT user_id FROM user_profiles
    WHERE user_id = ${actorUserId} AND role = 'DISPATCHER' AND status = 'ACTIVE'
    FOR UPDATE
  `;
  return dispatcher ? { companyId: null } : null;
}

async function validCatalog(
  tx: DatabaseTransaction,
  regionId: string,
  companyId: string | null,
  categoryIds: string[],
) {
  const [region] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM regions
    WHERE id = ${regionId}::uuid AND active AND country_code = 'RU'
    FOR SHARE
  `;
  if (!region) return false;

  const categories = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM equipment_categories
    WHERE active AND id IN (
      ${Prisma.join(categoryIds.map((id) => Prisma.sql`${id}::uuid`))}
    )
    ORDER BY id FOR SHARE
  `;
  if (categories.length !== categoryIds.length) return false;

  // Catalog presence is a snapshot, not an available-slot or capacity promise.
  // Never reserve other companies' equipment while composing an order.
  const available = await tx.equipmentCategory.count({
    where: {
      id: { in: categoryIds },
      ...orderCatalogFilter(regionId, companyId),
    },
  });
  return available === categoryIds.length;
}

export function isConflict(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.code === "P2002" ||
      error.code === "P2034" ||
      (error.code === "P2010" &&
        ["23505", "40P01"].includes(String(error.meta?.code))))
  );
}

export async function lockOrderScope(
  tx: DatabaseTransaction,
  actorUserId: string,
) {
  const profile = await tx.userProfile.findUnique({
    where: { userId: actorUserId },
    select: { role: true, status: true },
  });
  if (
    profile?.status !== "ACTIVE" ||
    (profile.role !== "COMPANY_OWNER" && profile.role !== "DISPATCHER")
  ) {
    return null;
  }
  const source: SaveServiceOrderInput["source"] =
    profile.role === "COMPANY_OWNER" ? "COMPANY" : "MARKETPLACE";
  const owned = await orderCompany(tx, actorUserId, source);
  return owned ? { source, authorUserId: actorUserId, ...owned } : null;
}

const labelColors = new Set([
  "GRAY",
  "RED",
  "AMBER",
  "GREEN",
  "BLUE",
  "PURPLE",
]);
const labelSelect = {
  id: true,
  name: true,
  color: true,
} satisfies Prisma.ServiceOrderLabelSelect;
const maxLabels = 100;
const maxOrderLabels = 10;

type LabelFields = { name: string; color: string };
type LabelChange =
  | ({ action: "create" } & LabelFields)
  | ({ action: "edit"; labelId: string; expected: LabelFields } & LabelFields)
  | { action: "delete"; labelId: string; expected: LabelFields };

function normalizeLabel(fields: LabelFields) {
  const name = fields.name.normalize("NFC").trim();
  if (
    !name ||
    fields.name.length > 48 ||
    name.length > 48 ||
    /[\p{Cc}\p{Cs}]/u.test(fields.name) ||
    !labelColors.has(fields.color)
  ) {
    return null;
  }
  return { name, color: fields.color };
}

// All catalog and assignment writes take the same actor scope lock.
export async function changeServiceOrderLabel(
  database: DatabaseClient,
  actorUserId: string,
  input: LabelChange,
) {
  const fields = input.action === "delete" ? null : normalizeLabel(input);
  const expected =
    input.action === "create" ? null : normalizeLabel(input.expected);
  if (
    (input.action !== "delete" && !fields) ||
    (input.action !== "create" &&
      (!uuidPattern.test(input.labelId) || !expected))
  ) {
    return { outcome: "invalid" as const };
  }
  try {
    return await database.$transaction(
      async (tx) => {
        if (!(await lockOrderScope(tx, actorUserId))) {
          return { outcome: "denied" as const };
        }
        const scope = { authorUserId: actorUserId };
        if (input.action === "create" && fields) {
          const existing = await tx.serviceOrderLabel.findFirst({
            where: { ...scope, name: fields.name },
            select: labelSelect,
          });
          if (existing) {
            return existing.color === fields.color
              ? { outcome: "created" as const, label: existing }
              : { outcome: "conflict" as const };
          }
          if (
            (await tx.serviceOrderLabel.count({ where: scope })) >= maxLabels
          ) {
            return { outcome: "conflict" as const };
          }
          const label = await tx.serviceOrderLabel.create({
            data: { ...scope, ...fields },
            select: labelSelect,
          });
          await appendUserInvalidation(tx, actorUserId);
          return { outcome: "created" as const, label };
        }
        if (input.action === "create" || !expected) {
          return { outcome: "invalid" as const };
        }
        const key = { ...scope, id: input.labelId };
        const current = await tx.serviceOrderLabel.findFirst({
          where: key,
          select: labelSelect,
        });
        if (!current) return { outcome: "not-found" as const };
        if (
          current.name !== expected.name ||
          current.color !== expected.color
        ) {
          return { outcome: "conflict" as const };
        }
        if (input.action === "delete") {
          const archivedLinks = await tx.serviceOrderLabelLink.count({
            where: {
              ...scope,
              labelId: current.id,
              order: { archivedAt: { not: null } },
            },
          });
          if (archivedLinks > 0) return { outcome: "conflict" as const };
          await tx.serviceOrderLabelLink.deleteMany({
            where: { ...scope, labelId: current.id },
          });
          await tx.serviceOrderLabel.delete({
            where: { id: current.id },
          });
          await appendUserInvalidation(tx, actorUserId);
          return { outcome: "deleted" as const, id: current.id };
        }
        if (!fields) return { outcome: "invalid" as const };
        if (current.name === fields.name && current.color === fields.color) {
          return { outcome: "updated" as const, label: current };
        }
        const label = await tx.serviceOrderLabel.update({
          where: { id: current.id },
          data: fields,
          select: labelSelect,
        });
        await appendUserInvalidation(tx, actorUserId);
        return { outcome: "updated" as const, label };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  } catch (error) {
    if (isConflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}

// Explicit desired membership, not a toggle. Neither operation changes
// the draft revision, pricing or the marketplace payload.
export async function setServiceOrderLabel(
  database: DatabaseClient,
  actorUserId: string,
  input: { orderId: string; labelId: string; assigned: boolean },
) {
  if (
    !uuidPattern.test(input.orderId) ||
    !uuidPattern.test(input.labelId) ||
    typeof input.assigned !== "boolean"
  ) {
    return { outcome: "invalid" as const };
  }
  try {
    return await database.$transaction(
      async (tx) => {
        const scope = await lockOrderScope(tx, actorUserId);
        if (!scope) return { outcome: "denied" as const };
        const order = await tx.serviceOrder.findFirst({
          where: { ...scope, id: input.orderId },
          select: { id: true, archivedAt: true },
        });
        const label = await tx.serviceOrderLabel.findFirst({
          where: { id: input.labelId, authorUserId: actorUserId },
          select: { id: true },
        });
        if (!order || !label) return { outcome: "not-found" as const };
        if (order.archivedAt) return { outcome: "conflict" as const };
        const key = {
          orderId: order.id,
          labelId: label.id,
          authorUserId: actorUserId,
        };
        if (input.assigned) {
          const existing = await tx.serviceOrderLabelLink.findFirst({
            where: key,
            select: { labelId: true },
          });
          if (!existing) {
            const count = await tx.serviceOrderLabelLink.count({
              where: { orderId: order.id, authorUserId: actorUserId },
            });
            if (count >= maxOrderLabels)
              return { outcome: "conflict" as const };
            await tx.serviceOrderLabelLink.create({ data: key });
            await appendUserInvalidation(tx, actorUserId);
          }
        } else {
          const removed = await tx.serviceOrderLabelLink.deleteMany({
            where: key,
          });
          if (removed.count) await appendUserInvalidation(tx, actorUserId);
        }
        return {
          outcome: "assigned" as const,
          orderId: order.id,
          labelId: label.id,
          assigned: input.assigned,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  } catch (error) {
    if (isConflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}

function normalizeNoteBody(value: string) {
  const body = value.replace(/\r\n?/g, "\n").trim();
  return body.length > 0 &&
    value.length <= 2000 &&
    !/[\p{Cc}\p{Cs}]/u.test(body.replace(/[\n\t]/g, ""))
    ? body
    : null;
}

// Notes are private to the author in the current order scope. They do not
// mutate the order revision or publish the note body to the event stream.
export async function createServiceOrderNote(
  database: DatabaseClient,
  actorUserId: string,
  input: { orderId: string; requestId: string; body: string },
) {
  const body = normalizeNoteBody(input.body);
  if (
    !uuidPattern.test(input.orderId) ||
    !uuidPattern.test(input.requestId) ||
    body === null
  ) {
    return { outcome: "invalid" as const };
  }
  try {
    return await database.$transaction(
      async (tx) => {
        const scope = await lockOrderScope(tx, actorUserId);
        if (!scope) return { outcome: "denied" as const };
        const order = await tx.serviceOrder.findFirst({
          where: { ...scope, id: input.orderId },
          select: { id: true, archivedAt: true },
        });
        if (!order) return { outcome: "not-found" as const };
        if (order.archivedAt) return { outcome: "conflict" as const };
        const key = {
          orderId: order.id,
          authorUserId: actorUserId,
          requestId: input.requestId.toLowerCase(),
        };
        const select = {
          id: true,
          body: true,
          revision: true,
          createdAt: true,
          editedAt: true,
          author: { select: { firstName: true, lastName: true } },
        } satisfies Prisma.ServiceOrderNoteSelect;
        const existing = await tx.serviceOrderNote.findUnique({
          where: { orderId_authorUserId_requestId: key },
          select,
        });
        if (existing && existing.body !== body) {
          return { outcome: "conflict" as const };
        }
        const note =
          existing ??
          (await tx.serviceOrderNote.create({
            data: { ...key, body },
            select,
          }));
        if (!existing) await appendUserInvalidation(tx, actorUserId);
        return {
          outcome: "created" as const,
          note: {
            ...note,
            createdAt: note.createdAt.toISOString(),
            editedAt: note.editedAt?.toISOString() ?? null,
          },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  } catch (error) {
    if (isConflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}

type NoteChange = {
  orderId: string;
  noteId: string;
  revision: number;
} & ({ action: "edit"; body: string } | { action: "delete" });

// Note revisions are independent from draft revisions. Deleted rows retain
// only the metadata needed to reject stale creation retries and page cursors.
export async function changeServiceOrderNote(
  database: DatabaseClient,
  actorUserId: string,
  input: NoteChange,
) {
  if (
    !uuidPattern.test(input.orderId) ||
    !uuidPattern.test(input.noteId) ||
    !integerInRange(input.revision, 0, 2_147_483_646)
  ) {
    return { outcome: "invalid" as const };
  }
  const body = input.action === "edit" ? normalizeNoteBody(input.body) : "";
  if (body === null) return { outcome: "invalid" as const };
  try {
    return await database.$transaction(
      async (tx) => {
        const scope = await lockOrderScope(tx, actorUserId);
        if (!scope) return { outcome: "denied" as const };
        const order = await tx.serviceOrder.findFirst({
          where: { ...scope, id: input.orderId },
          select: { id: true, archivedAt: true },
        });
        if (!order) return { outcome: "not-found" as const };
        if (order.archivedAt) return { outcome: "conflict" as const };
        const key = {
          id: input.noteId,
          orderId: order.id,
          authorUserId: actorUserId,
        };
        const note = await tx.serviceOrderNote.findFirst({
          where: key,
          select: { id: true, body: true, revision: true, deletedAt: true },
        });
        if (!note) return { outcome: "not-found" as const };
        if (note.deletedAt) {
          return input.action === "delete" &&
            note.revision === input.revision + 1
            ? {
                outcome: "deleted" as const,
                id: note.id,
                revision: note.revision,
              }
            : { outcome: "conflict" as const };
        }
        if (note.revision !== input.revision) {
          return { outcome: "conflict" as const };
        }
        if (input.action === "edit" && body === note.body) {
          return {
            outcome: "updated" as const,
            id: note.id,
            revision: note.revision,
          };
        }
        const now = new Date();
        const changed = await tx.serviceOrderNote.updateMany({
          where: { ...key, revision: input.revision, deletedAt: null },
          data: {
            body,
            revision: { increment: 1 },
            ...(input.action === "edit"
              ? { editedAt: now }
              : { deletedAt: now }),
          },
        });
        if (changed.count !== 1) return { outcome: "conflict" as const };
        await appendUserInvalidation(tx, actorUserId);
        return {
          outcome:
            input.action === "edit"
              ? ("updated" as const)
              : ("deleted" as const),
          id: note.id,
          revision: note.revision + 1,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  } catch (error) {
    if (isConflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}

// The request ID is a retry key scoped to the author, not the order ID.
// The profile/company lock serializes creation with other order mutations.
export async function createServiceOrderDraft(
  database: DatabaseClient,
  actorUserId: string,
  requestId: string,
) {
  if (!uuidPattern.test(requestId)) return { outcome: "invalid" as const };
  const creationRequestId = requestId.toLowerCase();
  try {
    return await database.$transaction(
      async (tx) => {
        const owned = await lockOrderScope(tx, actorUserId);
        if (!owned) return { outcome: "denied" as const };
        const scope = { ...owned, creationRequestId };
        const select = {
          id: true,
          source: true,
          revision: true,
          status: true,
        } satisfies Prisma.ServiceOrderSelect;
        const existing = await tx.serviceOrder.findFirst({
          where: scope,
          select: {
            ...select,
            duplicateSourceId: true,
            templateId: true,
            occurrenceId: true,
          },
        });
        if (existing) {
          if (
            existing.duplicateSourceId !== null ||
            existing.templateId !== null ||
            existing.occurrenceId !== null
          )
            return { outcome: "conflict" as const };
          return {
            outcome: "resolved" as const,
            id: existing.id,
            source: existing.source,
            revision: existing.revision,
            status: existing.status,
          };
        }

        const draft = await tx.serviceOrder.create({
          data: { ...scope, id: randomUUID() },
          select,
        });
        await appendOrderChange(tx, {
          orderId: draft.id,
          source: owned.source,
          companyId: owned.companyId,
          actorUserId,
          revision: draft.revision,
          kind: "CREATED",
        });
        return { outcome: "resolved" as const, ...draft };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  } catch (error) {
    if (isConflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}

// A duplicate is a new private draft, never a publication or reservation.
export async function duplicateServiceOrder(
  database: DatabaseClient,
  actorUserId: string,
  input: { id: string; revision: number; requestId: string },
) {
  if (
    !uuidPattern.test(input.id) ||
    !uuidPattern.test(input.requestId) ||
    !integerInRange(input.revision, 0, 2_147_483_647)
  ) {
    return { outcome: "invalid" as const };
  }
  const duplicateSourceId = input.id.toLowerCase();
  const creationRequestId = input.requestId.toLowerCase();
  try {
    return await database.$transaction(
      async (tx) => {
        const owned = await lockOrderScope(tx, actorUserId);
        if (!owned) return { outcome: "denied" as const };
        const select = {
          id: true,
          source: true,
          revision: true,
          status: true,
        } satisfies Prisma.ServiceOrderSelect;
        const scope = { ...owned, creationRequestId };
        const existing = await tx.serviceOrder.findFirst({
          where: scope,
          select: {
            ...select,
            duplicateSourceId: true,
            duplicateSourceRevision: true,
          },
        });
        if (existing) {
          if (
            existing.duplicateSourceId !== duplicateSourceId ||
            existing.duplicateSourceRevision !== input.revision
          ) {
            return { outcome: "conflict" as const };
          }
          return {
            outcome: "resolved" as const,
            id: existing.id,
            source: existing.source,
            revision: existing.revision,
            status: existing.status,
          };
        }

        const original = await tx.serviceOrder.findFirst({
          where: { ...owned, id: duplicateSourceId },
          select: {
            revision: true,
            regionId: true,
            address: true,
            sharedSchedule: true,
            contactName: true,
            contactPhone: true,
            contactComment: true,
            draftPayload: true,
            lines: {
              orderBy: { position: "asc" },
              take: 51,
              select: {
                position: true,
                categoryId: true,
                quantity: true,
                startAt: true,
                endAt: true,
                timeZone: true,
                unit: true,
                rateRub: true,
                minimumMinutes: true,
                shiftMinutes: true,
                tripsPerUnit: true,
                deliveryRub: true,
                idleHourlyRub: true,
                overtimeHourlyRub: true,
                plannedTotalRub: true,
              },
            },
          },
        });
        if (!original) return { outcome: "not-found" as const };
        if (original.revision !== input.revision)
          return { outcome: "conflict" as const };
        const snapshot = original.draftPayload;
        if (
          original.lines.length > 50 ||
          (snapshot !== null &&
            (!validOrderDraftSnapshot(snapshot, owned.source) ||
              original.lines.length !== 0))
        ) {
          throw new Error("Invalid stored order data");
        }

        const draft = await tx.serviceOrder.create({
          data: {
            ...scope,
            id: randomUUID(),
            duplicateSourceId,
            duplicateSourceRevision: input.revision,
            regionId: original.regionId,
            address: original.address,
            sharedSchedule: original.sharedSchedule,
            contactName: original.contactName,
            contactPhone: original.contactPhone,
            contactComment: original.contactComment,
            draftPayload: snapshot === null ? Prisma.DbNull : snapshot,
          },
          select,
        });
        if (original.lines.length) {
          await tx.serviceOrderLine.createMany({
            data: original.lines.map((line) => ({
              ...line,
              id: randomUUID(),
              orderId: draft.id,
            })),
          });
        }
        await appendOrderChange(tx, {
          orderId: draft.id,
          source: owned.source,
          companyId: owned.companyId,
          actorUserId,
          revision: draft.revision,
          kind: "CREATED",
        });
        return { outcome: "resolved" as const, ...draft };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  } catch (error) {
    if (isConflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}

function templateDto(template: {
  id: string;
  name: string;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    ...template,
    createdAt: template.createdAt.toISOString(),
    updatedAt: template.updatedAt.toISOString(),
  };
}

const templateSelect = {
  id: true,
  name: true,
  revision: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ServiceOrderTemplateSelect;

export function templateName(value: string) {
  const name = value.normalize("NFC").trim();
  return name.length > 0 && name.length <= 100 && !/[\p{Cc}\p{Cs}]/u.test(name)
    ? name
    : null;
}

export async function listServiceOrderTemplates(
  database: DatabaseClient,
  actorUserId: string,
  offset: number,
) {
  if (!integerInRange(offset, 0, 10000) || offset % 50 !== 0)
    return { outcome: "invalid" as const };
  return database.$transaction(async (tx) => {
    const owned = await lockOrderScope(tx, actorUserId);
    if (!owned) return { outcome: "denied" as const };
    const items = await tx.serviceOrderTemplate.findMany({
      where: { ...owned, archivedAt: null },
      select: templateSelect,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: offset,
      take: 51,
    });
    return {
      outcome: "found" as const,
      items: items.slice(0, 50).map(templateDto),
      hasMore: items.length > 50,
    };
  });
}

// The client-generated ID identifies a creation intent, scoped to its author.
export async function createServiceOrderTemplate(
  database: DatabaseClient,
  actorUserId: string,
  input: { requestId: string; name: string; snapshot: unknown },
) {
  const name = templateName(input.name);
  if (!name || !uuidPattern.test(input.requestId))
    return { outcome: "invalid" as const };
  try {
    return await database.$transaction(
      async (tx) => {
        const owned = await lockOrderScope(tx, actorUserId);
        if (!owned) return { outcome: "denied" as const };
        if (!validOrderDraftSnapshot(input.snapshot, owned.source))
          return { outcome: "invalid" as const };
        const id = input.requestId.toLowerCase();
        const scope = { ...owned, id };
        const existing = await tx.serviceOrderTemplate.findFirst({
          where: scope,
          select: { id: true },
        });
        if (existing) {
          const same = await tx.serviceOrderTemplate.findFirst({
            where: {
              ...scope,
              name,
              revision: 0,
              archivedAt: null,
              snapshot: { equals: input.snapshot },
            },
            select: templateSelect,
          });
          return same
            ? { outcome: "created" as const, template: templateDto(same) }
            : { outcome: "conflict" as const };
        }
        const template = await tx.serviceOrderTemplate.create({
          data: { ...scope, name, snapshot: input.snapshot },
          select: templateSelect,
        });
        await appendUserInvalidation(tx, actorUserId);
        return { outcome: "created" as const, template: templateDto(template) };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  } catch (error) {
    if (isConflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}

export async function changeServiceOrderTemplate(
  database: DatabaseClient,
  actorUserId: string,
  input: { id: string; revision: number } & (
    | { action: "rename"; name: string }
    | { action: "archive" }
  ),
) {
  const name = input.action === "rename" ? templateName(input.name) : null;
  if (
    !uuidPattern.test(input.id) ||
    !integerInRange(input.revision, 0, 2_147_483_646) ||
    (input.action === "rename" && !name)
  )
    return { outcome: "invalid" as const };
  try {
    return await database.$transaction(
      async (tx) => {
        const owned = await lockOrderScope(tx, actorUserId);
        if (!owned) return { outcome: "denied" as const };
        const scope = { ...owned, id: input.id.toLowerCase() };
        const existing = await tx.serviceOrderTemplate.findFirst({
          where: scope,
          select: { ...templateSelect, archivedAt: true },
        });
        if (!existing) return { outcome: "not-found" as const };
        if (existing.revision !== input.revision || existing.archivedAt)
          return { outcome: "conflict" as const };
        const revision = input.revision + 1;
        const updated = await tx.serviceOrderTemplate.updateMany({
          where: { ...scope, revision: input.revision, archivedAt: null },
          data:
            input.action === "rename" && name
              ? { name, revision }
              : { archivedAt: new Date(), revision },
        });
        if (updated.count !== 1) return { outcome: "conflict" as const };
        await appendUserInvalidation(tx, actorUserId);
        return { outcome: "saved" as const, id: scope.id, revision };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  } catch (error) {
    if (isConflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}

// A template can only materialize a new incomplete draft, never a submission.
export async function createServiceOrderFromTemplate(
  database: DatabaseClient,
  actorUserId: string,
  input: { id: string; revision: number; requestId: string },
) {
  if (
    !uuidPattern.test(input.id) ||
    !uuidPattern.test(input.requestId) ||
    !integerInRange(input.revision, 0, 2_147_483_647)
  )
    return { outcome: "invalid" as const };
  const templateId = input.id.toLowerCase();
  try {
    return await database.$transaction(
      async (tx) => {
        const owned = await lockOrderScope(tx, actorUserId);
        if (!owned) return { outcome: "denied" as const };
        const scope = {
          ...owned,
          creationRequestId: input.requestId.toLowerCase(),
        };
        const select = {
          id: true,
          source: true,
          revision: true,
          status: true,
        } satisfies Prisma.ServiceOrderSelect;
        const existing = await tx.serviceOrder.findFirst({
          where: scope,
          select: { ...select, templateId: true, templateRevision: true },
        });
        if (existing) {
          if (
            existing.templateId !== templateId ||
            existing.templateRevision !== input.revision
          )
            return { outcome: "conflict" as const };
          return {
            outcome: "resolved" as const,
            id: existing.id,
            source: existing.source,
            revision: existing.revision,
            status: existing.status,
          };
        }
        const template = await tx.serviceOrderTemplate.findFirst({
          where: { ...owned, id: templateId, archivedAt: null },
          select: { revision: true, snapshot: true },
        });
        if (!template) return { outcome: "not-found" as const };
        if (template.revision !== input.revision)
          return { outcome: "conflict" as const };
        const snapshot = template.snapshot;
        if (!validOrderDraftSnapshot(snapshot, owned.source))
          throw new Error("Invalid stored order template");
        const selectedRegion = snapshot.regionIds[0];
        const region = selectedRegion
          ? await tx.region.findFirst({
              where: { id: selectedRegion, countryCode: "RU" },
              select: { id: true },
            })
          : null;
        const draft = await tx.serviceOrder.create({
          data: {
            ...scope,
            id: randomUUID(),
            templateId,
            templateRevision: input.revision,
            draftPayload: snapshot,
            address: snapshot.address.trim() || null,
            regionId: region?.id ?? null,
            sharedSchedule: snapshot.sharedSchedule,
          },
          select,
        });
        await appendOrderChange(tx, {
          orderId: draft.id,
          source: owned.source,
          companyId: owned.companyId,
          actorUserId,
          revision: 0,
          kind: "CREATED",
        });
        return { outcome: "resolved" as const, ...draft };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  } catch (error) {
    if (isConflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}

export async function saveServiceOrderDraft(
  database: DatabaseClient,
  actorUserId: string,
  input: { id: string; revision: number; snapshot: unknown },
) {
  if (
    !uuidPattern.test(input.id) ||
    !integerInRange(input.revision, 0, 2_147_483_646)
  ) {
    return { outcome: "invalid" as const };
  }
  try {
    return await database.$transaction(
      async (tx) => {
        const owned = await lockOrderScope(tx, actorUserId);
        if (!owned) return { outcome: "denied" as const };
        const scope = { ...owned, id: input.id.toLowerCase() };
        const existing = await tx.serviceOrder.findFirst({
          where: scope,
          select: { revision: true, status: true, archivedAt: true },
        });
        if (!existing) return { outcome: "not-found" as const };
        if (
          existing.status !== "DRAFT" ||
          existing.archivedAt ||
          existing.revision !== input.revision
        ) {
          return { outcome: "conflict" as const };
        }

        if (!validOrderDraftSnapshot(input.snapshot, owned.source)) {
          return { outcome: "invalid" as const };
        }
        const snapshot = input.snapshot;
        // JSONB equality ignores object key order, but preserves array order.
        const unchanged = await tx.serviceOrder.findFirst({
          where: {
            ...scope,
            status: "DRAFT",
            revision: input.revision,
            draftPayload: { equals: snapshot },
          },
          select: { id: true },
        });
        if (unchanged) {
          return {
            outcome: "saved" as const,
            id: unchanged.id,
            revision: input.revision,
            status: "DRAFT" as const,
            plannedTotalRub: null,
          };
        }

        // A summary may reference a real region, but unfinished selection
        // is preserved in the snapshot even if the catalog changes.
        const selectedRegion = snapshot.regionIds[0];
        const region = selectedRegion
          ? await tx.region.findFirst({
              where: { id: selectedRegion, countryCode: "RU" },
              select: { id: true },
            })
          : null;
        const revision = input.revision + 1;
        const updated = await tx.serviceOrder.updateMany({
          where: {
            ...scope,
            status: "DRAFT",
            archivedAt: null,
            revision: input.revision,
          },
          data: {
            draftPayload: snapshot,
            address: snapshot.address.trim() || null,
            regionId: region?.id ?? null,
            sharedSchedule: snapshot.sharedSchedule,
            contactName: null,
            contactPhone: null,
            contactComment: null,
            revision,
          },
        });
        if (updated.count !== 1) return { outcome: "conflict" as const };
        // Do not leave a previous validated position set next to new raw input.
        await tx.serviceOrderLine.deleteMany({ where: { orderId: scope.id } });
        await appendOrderChange(tx, {
          orderId: scope.id,
          source: owned.source,
          companyId: owned.companyId,
          actorUserId,
          revision,
          kind: "UPDATED",
        });
        return {
          outcome: "saved" as const,
          id: scope.id,
          revision,
          status: "DRAFT" as const,
          plannedTotalRub: null,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  } catch (error) {
    if (isConflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}

export async function saveServiceOrder(
  database: DatabaseClient,
  actorUserId: string,
  input: SaveServiceOrderInput,
) {
  const normalized = normalizeOrder(input);
  if (!normalized) return { outcome: "invalid" as const };

  try {
    return await database.$transaction(async (tx) => {
      const owned = await orderCompany(tx, actorUserId, input.source);
      if (!owned) return { outcome: "denied" as const };
      const { companyId } = owned;
      const scope = {
        id: normalized.id,
        source: input.source,
        authorUserId: actorUserId,
        companyId,
      };

      const existing = await tx.serviceOrder.findFirst({
        where: scope,
        select: { revision: true, status: true, archivedAt: true },
      });
      if (!existing) return { outcome: "not-found" as const };
      if (
        existing.status !== "DRAFT" ||
        existing.archivedAt ||
        existing.revision !== input.revision
      ) {
        return { outcome: "conflict" as const };
      }

      const categoryIds = [
        ...new Set(normalized.lines.map((line) => line.categoryId)),
      ].sort();
      if (
        !(await validCatalog(tx, normalized.regionId, companyId, categoryIds))
      ) {
        return { outcome: "invalid-catalog" as const };
      }

      const [clock] = await tx.$queryRaw<{ now: Date }[]>`
        SELECT date_trunc('milliseconds', clock_timestamp()) AS now
      `;
      if (!clock) throw new Error("Database clock unavailable");

      const status = input.submit ? ("SUBMITTED" as const) : ("DRAFT" as const);
      const revision = input.revision + 1;
      const plannedTotalRub = input.submit ? normalized.totalRub : null;
      const data = {
        regionId: normalized.regionId,
        address: normalized.address,
        sharedSchedule: input.sharedSchedule,
        contactName: normalized.contactName,
        contactPhone: normalized.contactPhone,
        contactComment: normalized.contactComment,
        status,
        revision,
        plannedTotalRub,
        draftPayload: Prisma.DbNull,
        submittedAt: input.submit ? clock.now : null,
      };

      const updated = await tx.serviceOrder.updateMany({
        where: {
          ...scope,
          status: "DRAFT",
          archivedAt: null,
          revision: input.revision,
        },
        data,
      });
      if (updated.count !== 1) return { outcome: "conflict" as const };
      await tx.serviceOrderLine.deleteMany({
        where: { orderId: normalized.id },
      });
      await tx.serviceOrderLine.createMany({ data: normalized.lines });
      await appendOrderChange(tx, {
        orderId: normalized.id,
        source: input.source,
        companyId,
        actorUserId,
        revision,
        kind: input.submit ? "SUBMITTED" : "UPDATED",
      });
      return {
        outcome: "saved" as const,
        id: normalized.id,
        revision,
        status,
        plannedTotalRub,
      };
    });
  } catch (error) {
    if (isConflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}

const attachmentTypes = new Set(["application/pdf", "image/jpeg", "image/png"]);
const maxAttachments = 10;

export async function reserveServiceOrderAttachment(
  database: DatabaseClient,
  actorUserId: string,
  input: {
    orderId: string;
    id: string;
    fileName: string;
    contentType: string;
    byteSize: number;
  },
) {
  const fileName = input.fileName.normalize("NFC").trim();
  if (
    !uuidPattern.test(input.orderId) ||
    !uuidPattern.test(input.id) ||
    !fileName ||
    input.fileName.length > 200 ||
    fileName.length > 200 ||
    /[\\/\p{Cc}\p{Cf}\p{Cs}]/u.test(fileName) ||
    !attachmentTypes.has(input.contentType) ||
    !integerInRange(input.byteSize, 1, 10 * 1024 * 1024)
  ) {
    return { outcome: "invalid" as const };
  }
  try {
    return await database.$transaction(
      async (tx) => {
        const scope = await lockOrderScope(tx, actorUserId);
        if (!scope) return { outcome: "denied" as const };
        const order = await tx.serviceOrder.findFirst({
          where: { ...scope, id: input.orderId },
          select: { id: true, archivedAt: true },
        });
        if (!order) return { outcome: "not-found" as const };
        if (order.archivedAt) return { outcome: "conflict" as const };
        const key = { orderId: order.id, authorUserId: actorUserId };
        const count = await tx.serviceOrderAttachment.count({
          where: { ...key, removedAt: null },
        });
        if (count >= maxAttachments) return { outcome: "conflict" as const };
        const reserved = await tx.serviceOrderAttachment.create({
          data: {
            ...key,
            id: input.id.toLowerCase(),
            fileName,
            contentType: input.contentType,
            byteSize: input.byteSize,
            storageKey: `files/${randomUUID()}`,
          },
          select: { id: true, storageKey: true, cleanupAfter: true },
        });
        return {
          outcome: "reserved" as const,
          id: reserved.id,
          storageKey: reserved.storageKey,
          expiresAt: reserved.cleanupAfter.toISOString(),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  } catch (error) {
    if (isConflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}

// Only the trusted storage adapter's successful write may call publication.
export async function publishServiceOrderAttachment(
  database: DatabaseClient,
  actorUserId: string,
  input: {
    orderId: string;
    id: string;
    storageKey: string;
    contentType: string;
    byteSize: number;
  },
) {
  if (!uuidPattern.test(input.orderId) || !uuidPattern.test(input.id)) {
    return { outcome: "invalid" as const };
  }
  return database.$transaction(
    async (tx) => {
      const scope = await lockOrderScope(tx, actorUserId);
      if (!scope) return { outcome: "denied" as const };
      const order = await tx.serviceOrder.findFirst({
        where: { ...scope, id: input.orderId },
        select: { id: true, archivedAt: true },
      });
      if (!order) return { outcome: "not-found" as const };
      if (order.archivedAt) return { outcome: "conflict" as const };
      const key = {
        id: input.id,
        orderId: order.id,
        authorUserId: actorUserId,
      };
      const row = await tx.serviceOrderAttachment.findFirst({ where: key });
      if (!row) return { outcome: "not-found" as const };
      if (
        row.removedAt ||
        row.storageKey !== input.storageKey ||
        row.contentType !== input.contentType ||
        row.byteSize !== input.byteSize
      ) {
        return { outcome: "conflict" as const };
      }
      if (!row.readyAt) {
        const changed = await tx.$executeRaw`
          UPDATE service_order_attachments SET ready_at = clock_timestamp()
          WHERE id = ${row.id}::uuid AND ready_at IS NULL
            AND removed_at IS NULL AND cleanup_after > clock_timestamp()
        `;
        if (changed !== 1) return { outcome: "conflict" as const };
        await appendUserInvalidation(tx, actorUserId);
      }
      return { outcome: "saved" as const, id: row.id };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
}

export async function removeServiceOrderAttachment(
  database: DatabaseClient,
  actorUserId: string,
  orderId: string,
  id: string,
) {
  if (!uuidPattern.test(orderId) || !uuidPattern.test(id)) {
    return { outcome: "invalid" as const };
  }
  return database.$transaction(
    async (tx) => {
      const scope = await lockOrderScope(tx, actorUserId);
      if (!scope) return { outcome: "denied" as const };
      const order = await tx.serviceOrder.findFirst({
        where: { ...scope, id: orderId },
        select: { id: true, archivedAt: true },
      });
      if (!order) return { outcome: "not-found" as const };
      if (order.archivedAt) return { outcome: "conflict" as const };
      const key = { id, orderId: order.id, authorUserId: actorUserId };
      const row = await tx.serviceOrderAttachment.findFirst({ where: key });
      if (!row) return { outcome: "not-found" as const };
      if (row.removedAt) return { outcome: "removed" as const, id: row.id };
      if (!row.readyAt) return { outcome: "conflict" as const };
      const changed = await tx.$executeRaw`
        UPDATE service_order_attachments
        SET removed_at = clock_timestamp(), cleanup_after = clock_timestamp()
        WHERE id = ${row.id}::uuid AND removed_at IS NULL AND ready_at IS NOT NULL
      `;
      if (changed !== 1) return { outcome: "conflict" as const };
      await appendUserInvalidation(tx, actorUserId);
      return { outcome: "removed" as const, id: row.id };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
}

// Archive is a private draft transition, not cancellation or reservation release.
// The actor scope lock serializes it with saves and private child mutations.
export async function changeServiceOrderArchive(
  database: DatabaseClient,
  actorUserId: string,
  input: { id: string; revision: number; archived: boolean },
) {
  if (
    !uuidPattern.test(input.id) ||
    !integerInRange(input.revision, 0, 2_147_483_646) ||
    typeof input.archived !== "boolean"
  ) {
    return { outcome: "invalid" as const };
  }
  try {
    return await database.$transaction(
      async (tx) => {
        const owned = await lockOrderScope(tx, actorUserId);
        if (!owned) return { outcome: "denied" as const };
        const scope = { ...owned, id: input.id.toLowerCase() };
        const order = await tx.serviceOrder.findFirst({
          where: scope,
          select: { revision: true, status: true, archivedAt: true },
        });
        if (!order) return { outcome: "not-found" as const };
        if (order.status !== "DRAFT") return { outcome: "conflict" as const };

        const kind = input.archived ? "ARCHIVED" : "RESTORED";
        if (Boolean(order.archivedAt) === input.archived) {
          if (order.revision !== input.revision) {
            if (order.revision !== input.revision + 1)
              return { outcome: "conflict" as const };
            const history = await tx.serviceOrderHistory.findUnique({
              where: {
                orderId_revision: {
                  orderId: scope.id,
                  revision: order.revision,
                },
              },
              select: { kind: true, actorUserId: true },
            });
            if (history?.kind !== kind || history.actorUserId !== actorUserId)
              return { outcome: "conflict" as const };
          }
          return {
            outcome: "saved" as const,
            id: scope.id,
            revision: order.revision,
            archivedAt: order.archivedAt?.toISOString() ?? null,
          };
        }
        if (order.revision !== input.revision)
          return { outcome: "conflict" as const };

        const [clock] = await tx.$queryRaw<{ now: Date }[]>`
          SELECT date_trunc('milliseconds', clock_timestamp()) AS now
        `;
        if (!clock) throw new Error("Database clock unavailable");
        const archivedAt = input.archived ? clock.now : null;
        const revision = input.revision + 1;
        const changed = await tx.serviceOrder.updateMany({
          where: {
            ...scope,
            status: "DRAFT",
            revision: input.revision,
            archivedAt: input.archived ? null : { not: null },
          },
          data: { archivedAt, revision },
        });
        if (changed.count !== 1) return { outcome: "conflict" as const };

        if (input.archived) {
          // Fence unfinished uploads even if the draft is restored before PUT ends.
          await tx.$executeRaw`
            UPDATE service_order_attachments
            SET removed_at = clock_timestamp(), cleanup_after = clock_timestamp()
            WHERE order_id = ${scope.id}::uuid
              AND author_user_id = ${actorUserId}
              AND ready_at IS NULL AND removed_at IS NULL
          `;
        }
        await appendOrderChange(tx, {
          orderId: scope.id,
          actorUserId,
          source: owned.source,
          companyId: owned.companyId,
          revision,
          kind,
        });
        return {
          outcome: "saved" as const,
          id: scope.id,
          revision,
          archivedAt: archivedAt?.toISOString() ?? null,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  } catch (error) {
    if (isConflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}
