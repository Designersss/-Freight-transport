import { Prisma } from "../generated/client/index.js";
import type { DatabaseClient, DatabaseTransaction } from "./index.js";
import { orderCatalogFilter } from "./service-order-catalog.js";
import { validOrderDraftSnapshot } from "./service-order-draft.js";

const pageSize = 50;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const categorySelect = {
  id: true,
  nameRu: true,
  nameEn: true,
  active: true,
} satisfies Prisma.EquipmentCategorySelect;

const summarySelect = {
  id: true,
  source: true,
  status: true,
  revision: true,
  region: { select: { id: true, name: true, active: true } },
  address: true,
  plannedTotalRub: true,
  submittedAt: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
  labels: {
    select: {
      label: { select: { id: true, name: true, color: true } },
    },
    take: 11,
  },
  _count: { select: { lines: true } },
} satisfies Prisma.ServiceOrderSelect;

const lineSelect = {
  id: true,
  position: true,
  category: { select: categorySelect },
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
} satisfies Prisma.ServiceOrderLineSelect;

type Summary = Prisma.ServiceOrderGetPayload<{
  select: typeof summarySelect;
}>;

type Line = Prisma.ServiceOrderLineGetPayload<{ select: typeof lineSelect }>;

export interface ServiceOrderListInput {
  offset?: number;
  status?: "DRAFT" | "SUBMITTED";
  labelId?: string;
  archived?: boolean;
}

function validOffset(offset: number) {
  return Number.isInteger(offset) && offset >= 0 && offset <= 10_000;
}

function page<T>(items: T[]) {
  return {
    items: items.slice(0, pageSize),
    hasMore: items.length > pageSize,
  };
}

function serializeSummary(order: Summary) {
  if (order.labels.length > 10) {
    throw new Error("Order label limit exceeded");
  }
  return {
    id: order.id,
    source: order.source,
    status: order.status,
    revision: order.revision,
    region: order.region,
    address: order.address,
    plannedTotalRub: order.plannedTotalRub?.toFixed(2) ?? null,
    submittedAt: order.submittedAt?.toISOString() ?? null,
    archivedAt: order.archivedAt?.toISOString() ?? null,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    lineCount: order._count.lines,
    labels: order.labels
      .map(({ label }) => label)
      .sort((left, right) =>
        left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
      ),
  };
}

function serializeLine(line: Line) {
  return {
    ...line,
    startAt: line.startAt.toISOString(),
    endAt: line.endAt.toISOString(),
    rateRub: line.rateRub.toFixed(2),
    deliveryRub: line.deliveryRub.toFixed(2),
    idleHourlyRub: line.idleHourlyRub?.toFixed(2) ?? null,
    overtimeHourlyRub: line.overtimeHourlyRub?.toFixed(2) ?? null,
    plannedTotalRub: line.plannedTotalRub.toFixed(2),
  };
}

// A source and tenant are inferred from the live server principal's profile.
// Use the same snapshot for authorization, summary and related positions.
async function readScope(tx: DatabaseTransaction, actorUserId: string) {
  const profile = await tx.userProfile.findFirst({
    where: { userId: actorUserId, status: "ACTIVE" },
    select: { role: true, company: { select: { id: true, status: true } } },
  });
  if (profile?.role === "DISPATCHER") {
    return {
      authorUserId: actorUserId,
      source: "MARKETPLACE" as const,
      companyId: null,
    };
  }
  if (
    profile?.role === "COMPANY_OWNER" &&
    profile.company?.status === "ACTIVE"
  ) {
    return {
      authorUserId: actorUserId,
      source: "COMPANY" as const,
      companyId: profile.company.id,
    };
  }
  return null;
}

export async function listServiceOrderLabels(
  database: DatabaseClient,
  actorUserId: string,
  orderId?: string,
) {
  if (orderId !== undefined && !uuidPattern.test(orderId)) {
    return { outcome: "invalid" as const };
  }
  return database.$transaction(
    async (tx) => {
      const scope = await readScope(tx, actorUserId);
      if (!scope) return { outcome: "denied" as const };
      const order =
        orderId === undefined
          ? null
          : await tx.serviceOrder.findFirst({
              where: { ...scope, id: orderId },
              select: { id: true },
            });
      if (orderId !== undefined && !order) {
        return { outcome: "not-found" as const };
      }
      const labels = await tx.serviceOrderLabel.findMany({
        where: { authorUserId: actorUserId },
        select: { id: true, name: true, color: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: 101,
      });
      const links = order
        ? await tx.serviceOrderLabelLink.findMany({
            where: { orderId: order.id, authorUserId: actorUserId },
            select: { labelId: true },
            orderBy: { labelId: "asc" },
            take: 11,
          })
        : [];
      if (labels.length > 100 || links.length > 10) {
        throw new Error("Order label limit exceeded");
      }
      return {
        outcome: "found" as const,
        items: labels,
        assignedIds: links.map(({ labelId }) => labelId),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

export async function listServiceOrders(
  database: DatabaseClient,
  actorUserId: string,
  input: ServiceOrderListInput = {},
) {
  const offset = input.offset ?? 0;
  if (
    !validOffset(offset) ||
    (input.archived !== undefined && typeof input.archived !== "boolean") ||
    (input.status !== undefined &&
      input.status !== "DRAFT" &&
      input.status !== "SUBMITTED") ||
    (input.labelId !== undefined && !uuidPattern.test(input.labelId))
  ) {
    return { outcome: "invalid" as const };
  }
  return database.$transaction(
    async (tx) => {
      const scope = await readScope(tx, actorUserId);
      if (!scope) return { outcome: "denied" as const };
      if (input.labelId !== undefined) {
        const label = await tx.serviceOrderLabel.findFirst({
          where: {
            id: input.labelId,
            authorUserId: actorUserId,
          },
          select: { id: true },
        });
        if (!label) return { outcome: "not-found" as const };
      }
      const orders = await tx.serviceOrder.findMany({
        where: {
          ...scope,
          archivedAt: input.archived ? { not: null } : null,
          ...(input.status === undefined ? {} : { status: input.status }),
          ...(input.labelId === undefined
            ? {}
            : {
                labels: {
                  some: {
                    labelId: input.labelId,
                    authorUserId: actorUserId,
                  },
                },
              }),
        },
        select: summarySelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: offset,
        take: pageSize + 1,
      });
      return {
        outcome: "found" as const,
        ...page(orders.map(serializeSummary)),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

export async function readServiceOrder(
  database: DatabaseClient,
  actorUserId: string,
  orderId: string,
) {
  if (!uuidPattern.test(orderId)) return { outcome: "invalid" as const };
  return database.$transaction(
    async (tx) => {
      const scope = await readScope(tx, actorUserId);
      if (!scope) return { outcome: "denied" as const };
      const order = await tx.serviceOrder.findFirst({
        where: { ...scope, id: orderId },
        select: {
          ...summarySelect,
          sharedSchedule: true,
          contactName: true,
          contactPhone: true,
          contactComment: true,
          lines: { select: lineSelect, orderBy: { position: "asc" } },
        },
      });
      if (!order) return { outcome: "not-found" as const };
      return {
        outcome: "found" as const,
        order: {
          ...serializeSummary(order),
          sharedSchedule: order.sharedSchedule,
          contactName: order.contactName,
          contactPhone: order.contactPhone,
          contactComment: order.contactComment,
          lines: order.lines.map(serializeLine),
        },
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

// A revision boundary is stable even if new events appear between requests.
export async function listServiceOrderHistory(
  database: DatabaseClient,
  actorUserId: string,
  orderId: string,
  beforeRevision?: number,
) {
  if (
    !uuidPattern.test(orderId) ||
    (beforeRevision !== undefined &&
      (!Number.isInteger(beforeRevision) ||
        beforeRevision < 0 ||
        beforeRevision > 2_147_483_647))
  ) {
    return { outcome: "invalid" as const };
  }
  return database.$transaction(
    async (tx) => {
      const scope = await readScope(tx, actorUserId);
      if (!scope) return { outcome: "denied" as const };
      const order = await tx.serviceOrder.findFirst({
        where: { ...scope, id: orderId },
        select: { id: true },
      });
      if (!order) return { outcome: "not-found" as const };
      const history = await tx.serviceOrderHistory.findMany({
        where: {
          orderId: order.id,
          ...(beforeRevision === undefined
            ? {}
            : { revision: { lt: beforeRevision } }),
        },
        select: {
          revision: true,
          kind: true,
          createdAt: true,
          actor: { select: { firstName: true, lastName: true } },
        },
        orderBy: { revision: "desc" },
        take: pageSize + 1,
      });
      const result = page(
        history.map(({ revision, kind, createdAt, actor }) => {
          if (
            kind !== "CREATED" &&
            kind !== "UPDATED" &&
            kind !== "SUBMITTED" &&
            kind !== "ARCHIVED" &&
            kind !== "RESTORED"
          ) {
            throw new Error("Unsupported order history action");
          }
          return {
            revision,
            kind,
            createdAt: createdAt.toISOString(),
            actor,
          };
        }),
      );
      return {
        outcome: "found" as const,
        ...result,
        nextBeforeRevision: result.hasMore
          ? (result.items.at(-1)?.revision ?? null)
          : null,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

// Resolve the cursor inside the same private scope as the returned notes.
export async function listServiceOrderNotes(
  database: DatabaseClient,
  actorUserId: string,
  orderId: string,
  beforeId?: string,
) {
  if (
    !uuidPattern.test(orderId) ||
    (beforeId !== undefined && !uuidPattern.test(beforeId))
  ) {
    return { outcome: "invalid" as const };
  }
  return database.$transaction(
    async (tx) => {
      const scope = await readScope(tx, actorUserId);
      if (!scope) return { outcome: "denied" as const };
      const order = await tx.serviceOrder.findFirst({
        where: { ...scope, id: orderId },
        select: { id: true },
      });
      if (!order) return { outcome: "not-found" as const };
      const owner = { orderId: order.id, authorUserId: actorUserId };
      const before =
        beforeId === undefined
          ? null
          : await tx.serviceOrderNote.findFirst({
              where: { ...owner, id: beforeId },
              select: { id: true, createdAt: true },
            });
      if (beforeId !== undefined && !before) {
        return { outcome: "not-found" as const };
      }
      const notes = await tx.serviceOrderNote.findMany({
        where: {
          ...owner,
          deletedAt: null,
          ...(before
            ? {
                OR: [
                  { createdAt: { lt: before.createdAt } },
                  { createdAt: before.createdAt, id: { lt: before.id } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          body: true,
          revision: true,
          createdAt: true,
          editedAt: true,
          author: { select: { firstName: true, lastName: true } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: pageSize + 1,
      });
      const result = page(
        notes.map((note) => ({
          ...note,
          createdAt: note.createdAt.toISOString(),
          editedAt: note.editedAt?.toISOString() ?? null,
        })),
      );
      return {
        outcome: "found" as const,
        ...result,
        nextBeforeId: result.hasMore ? (result.items.at(-1)?.id ?? null) : null,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

// Raw editing data is returned only by this author-scoped draft read.
export async function readServiceOrderDraft(
  database: DatabaseClient,
  actorUserId: string,
  orderId: string,
) {
  if (!uuidPattern.test(orderId)) return { outcome: "invalid" as const };
  return database.$transaction(
    async (tx) => {
      const scope = await readScope(tx, actorUserId);
      if (!scope) return { outcome: "denied" as const };
      const order = await tx.serviceOrder.findFirst({
        where: { ...scope, id: orderId },
        select: {
          id: true,
          source: true,
          status: true,
          revision: true,
          archivedAt: true,
          draftPayload: true,
        },
      });
      if (!order) return { outcome: "not-found" as const };
      if (order.status !== "DRAFT" || order.archivedAt)
        return { outcome: "conflict" as const };
      const snapshot = order.draftPayload;
      if (
        snapshot !== null &&
        !validOrderDraftSnapshot(snapshot, order.source)
      ) {
        throw new Error("Invalid stored order draft");
      }
      return {
        outcome: "found" as const,
        id: order.id,
        source: order.source,
        revision: order.revision,
        snapshot,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

export async function listServiceOrderCategories(
  database: DatabaseClient,
  actorUserId: string,
  regionId: string,
  offset = 0,
) {
  if (!uuidPattern.test(regionId) || !validOffset(offset)) {
    return { outcome: "invalid" as const };
  }
  return database.$transaction(
    async (tx) => {
      const scope = await readScope(tx, actorUserId);
      if (!scope) return { outcome: "denied" as const };
      const region = await tx.region.findFirst({
        where: { id: regionId, active: true, countryCode: "RU" },
        select: { id: true },
      });
      if (!region) return { outcome: "invalid-catalog" as const };
      const categories = await tx.equipmentCategory.findMany({
        where: orderCatalogFilter(region.id, scope.companyId),
        select: categorySelect,
        orderBy: [{ nameRu: "asc" }, { id: "asc" }],
        skip: offset,
        take: pageSize + 1,
      });
      return { outcome: "found" as const, ...page(categories) };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

const attachmentSelect = {
  id: true,
  fileName: true,
  contentType: true,
  byteSize: true,
  readyAt: true,
} satisfies Prisma.ServiceOrderAttachmentSelect;

type Attachment = Prisma.ServiceOrderAttachmentGetPayload<{
  select: typeof attachmentSelect;
}>;

function serializeAttachment(row: Attachment) {
  if (!row.readyAt) throw new Error("Unpublished order attachment");
  return {
    id: row.id,
    fileName: row.fileName,
    contentType: row.contentType,
    byteSize: row.byteSize,
    readyAt: row.readyAt.toISOString(),
  };
}

export async function listServiceOrderAttachments(
  database: DatabaseClient,
  actorUserId: string,
  orderId: string,
) {
  if (!uuidPattern.test(orderId)) return { outcome: "invalid" as const };
  return database.$transaction(
    async (tx) => {
      const scope = await readScope(tx, actorUserId);
      if (!scope) return { outcome: "denied" as const };
      const order = await tx.serviceOrder.findFirst({
        where: { ...scope, id: orderId },
        select: { id: true },
      });
      if (!order) return { outcome: "not-found" as const };
      const rows = await tx.serviceOrderAttachment.findMany({
        where: {
          orderId: order.id,
          authorUserId: actorUserId,
          readyAt: { not: null },
          removedAt: null,
        },
        select: attachmentSelect,
        orderBy: [{ readyAt: "desc" }, { id: "desc" }],
        take: 11,
      });
      if (rows.length > 10) throw new Error("Order attachment limit exceeded");
      return {
        outcome: "found" as const,
        items: rows.map(serializeAttachment),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

// Internal result for the download adapter, never a public DTO.
export async function readServiceOrderAttachmentFile(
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
      const scope = await readScope(tx, actorUserId);
      if (!scope) return { outcome: "denied" as const };
      const row = await tx.serviceOrderAttachment.findFirst({
        where: {
          id,
          orderId,
          authorUserId: actorUserId,
          order: scope,
          readyAt: { not: null },
          removedAt: null,
        },
        select: { ...attachmentSelect, storageKey: true },
      });
      if (!row) return { outcome: "not-found" as const };
      return {
        outcome: "found" as const,
        storageKey: row.storageKey,
        attachment: serializeAttachment(row),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
