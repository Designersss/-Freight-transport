import { randomUUID } from "node:crypto";
import { Prisma } from "../generated/client/index.js";
import { calendarLocalDate } from "./calendar-interval.js";
import type { DatabaseClient, DatabaseTransaction } from "./index.js";
import {
  evaluateOrderSeriesOccurrence,
  nextOrderSeriesDate,
  type OrderSeriesSchedule,
  orderSeriesCalendarDate,
  orderSeriesCheckAt,
  orderSeriesDueDate,
  prepareOrderSeriesSnapshot,
} from "./order-series-schedule.js";
import {
  appendOrderChange,
  isConflict,
  lockOrderScope,
  templateName,
} from "./service-orders.js";
import { appendUserInvalidation } from "./user-events.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dayMs = 86_400_000;
const deferMs = 15 * 60_000;
const seriesSelect = {
  id: true,
  templateId: true,
  templateRevision: true,
  name: true,
  anchorDate: true,
  timeZone: true,
  frequency: true,
  weekdays: true,
  monthDay: true,
  startDate: true,
  endDate: true,
  leadDays: true,
  state: true,
  nextDate: true,
  revision: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ServiceOrderSeriesSelect;
type Series = Prisma.ServiceOrderSeriesGetPayload<{
  select: typeof seriesSelect;
}>;
export type OrderSeriesSettings = OrderSeriesSchedule & {
  name: string;
  leadDays: number;
};
export type CreateOrderSeriesInput = OrderSeriesSettings & {
  requestId: string;
  templateId: string;
  templateRevision: number;
};

function dateValue(value: Date) {
  return value.toISOString().slice(0, 10);
}
function scheduleOf(series: Series): OrderSeriesSchedule {
  return {
    frequency: series.frequency,
    weekdays: series.weekdays,
    monthDay: series.monthDay,
    startDate: dateValue(series.startDate),
    endDate: series.endDate ? dateValue(series.endDate) : null,
  };
}
function dto(series: Series) {
  return {
    ...series,
    ...scheduleOf(series),
    anchorDate: dateValue(series.anchorDate),
    nextDate: series.nextDate ? dateValue(series.nextDate) : null,
    createdAt: series.createdAt.toISOString(),
    updatedAt: series.updatedAt.toISOString(),
  };
}
function validRevision(value: number, max = 2_147_483_646) {
  return Number.isInteger(value) && value >= 0 && value <= max;
}
function validOffset(value: number) {
  return (
    Number.isInteger(value) && value >= 0 && value <= 10000 && value % 50 === 0
  );
}
function settings(input: OrderSeriesSettings) {
  const name = templateName(input.name);
  const startDate = orderSeriesCalendarDate(input.startDate);
  const endDate =
    input.endDate === null ? null : orderSeriesCalendarDate(input.endDate);
  const next = nextOrderSeriesDate(input, input.startDate);
  if (
    !name ||
    !startDate ||
    (input.endDate !== null && !endDate) ||
    next.outcome === "invalid" ||
    !orderSeriesDueDate(input.startDate, input.leadDays)
  )
    return null;
  return {
    name,
    frequency: input.frequency,
    weekdays: [...input.weekdays].sort((a, b) => a - b),
    monthDay: input.monthDay,
    startDate,
    endDate,
    leadDays: input.leadDays,
  };
}
async function databaseClock(database: DatabaseClient | DatabaseTransaction) {
  const [clock] = await database.$queryRaw<
    { now: Date }[]
  >`SELECT clock_timestamp() AS now`;
  if (!clock) throw new Error("Missing database clock");
  return clock.now;
}
// The actual due-day decision is still made under the series scope lock.
function nextCheck(
  date: string,
  leadDays: number,
  timeZone: string,
  now: Date,
) {
  const checkAt = orderSeriesCheckAt(date, leadDays, timeZone, now);
  if (!checkAt) throw new Error("Invalid series due date");
  return checkAt;
}
function nextAfter(date: Date, rule: OrderSeriesSchedule) {
  const following = new Date(+date + dayMs);
  return following.getUTCFullYear() > 9999
    ? { outcome: "finished" as const }
    : nextOrderSeriesDate(rule, dateValue(following));
}

export async function previewServiceOrderSeriesTemplate(
  database: DatabaseClient,
  actorUserId: string,
  templateId: string,
) {
  if (!uuid.test(templateId)) return { outcome: "invalid" as const };
  return database.$transaction(async (tx) => {
    const owned = await lockOrderScope(tx, actorUserId);
    if (!owned) return { outcome: "denied" as const };
    const template = await tx.serviceOrderTemplate.findFirst({
      where: { ...owned, id: templateId.toLowerCase(), archivedAt: null },
      select: { id: true, revision: true, name: true, snapshot: true },
    });
    if (!template) return { outcome: "not-found" as const };
    const prepared = prepareOrderSeriesSnapshot(
      template.snapshot,
      owned.source,
    );
    const metadata = {
      id: template.id,
      revision: template.revision,
      name: template.name,
    };
    if (prepared.outcome !== "prepared")
      return { outcome: "found" as const, template: metadata, schedule: null };
    const today = calendarLocalDate(await databaseClock(tx), prepared.timeZone);
    if (!today) throw new Error("Invalid series zone");
    return {
      outcome: "found" as const,
      template: metadata,
      schedule: {
        anchorDate: prepared.anchorDate,
        timeZone: prepared.timeZone,
        earliestDate:
          today.localeCompare(prepared.anchorDate) >= 0
            ? today
            : prepared.anchorDate,
      },
    };
  });
}

export async function listServiceOrderSeries(
  database: DatabaseClient,
  actorUserId: string,
  offset: number,
) {
  if (!validOffset(offset)) return { outcome: "invalid" as const };
  return database.$transaction(async (tx) => {
    const owned = await lockOrderScope(tx, actorUserId);
    if (!owned) return { outcome: "denied" as const };
    const items = await tx.serviceOrderSeries.findMany({
      where: owned,
      select: seriesSelect,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: offset,
      take: 51,
    });
    return {
      outcome: "found" as const,
      items: items.slice(0, 50).map(dto),
      hasMore: items.length > 50,
    };
  });
}

export async function listServiceOrderOccurrences(
  database: DatabaseClient,
  actorUserId: string,
  id: string,
  offset: number,
) {
  if (!uuid.test(id) || !validOffset(offset))
    return { outcome: "invalid" as const };
  return database.$transaction(async (tx) => {
    const owned = await lockOrderScope(tx, actorUserId);
    if (!owned) return { outcome: "denied" as const };
    const series = await tx.serviceOrderSeries.findFirst({
      where: { ...owned, id: id.toLowerCase() },
      select: seriesSelect,
    });
    if (!series) return { outcome: "not-found" as const };
    const items = await tx.serviceOrderOccurrence.findMany({
      where: {
        seriesId: series.id,
        authorUserId: actorUserId,
        source: owned.source,
      },
      select: {
        id: true,
        occurrenceDate: true,
        state: true,
        reason: true,
        seriesRevision: true,
        createdAt: true,
        orders: { select: { id: true }, take: 1 },
      },
      orderBy: { occurrenceDate: "desc" },
      skip: offset,
      take: 51,
    });
    return {
      outcome: "found" as const,
      series: dto(series),
      items: items
        .slice(0, 50)
        .map(({ orders, occurrenceDate, createdAt, ...item }) => ({
          ...item,
          occurrenceDate: dateValue(occurrenceDate),
          createdAt: createdAt.toISOString(),
          orderId: orders[0]?.id ?? null,
        })),
      hasMore: items.length > 50,
    };
  });
}

export async function createServiceOrderSeries(
  database: DatabaseClient,
  actorUserId: string,
  input: CreateOrderSeriesInput,
) {
  const normalized = settings(input);
  if (
    !normalized ||
    !uuid.test(input.requestId) ||
    !uuid.test(input.templateId) ||
    !validRevision(input.templateRevision, 2_147_483_647)
  )
    return { outcome: "invalid" as const };
  try {
    return await database.$transaction(
      async (tx) => {
        const owned = await lockOrderScope(tx, actorUserId);
        if (!owned) return { outcome: "denied" as const };
        const id = input.requestId.toLowerCase();
        const templateId = input.templateId.toLowerCase();
        const existing = await tx.serviceOrderSeries.findFirst({
          where: { ...owned, id },
          select: seriesSelect,
        });
        if (existing) {
          const same =
            existing.revision === 0 &&
            existing.templateId === templateId &&
            existing.templateRevision === input.templateRevision &&
            existing.name === normalized.name &&
            existing.frequency === normalized.frequency &&
            existing.monthDay === normalized.monthDay &&
            existing.leadDays === normalized.leadDays &&
            +existing.startDate === +normalized.startDate &&
            (existing.endDate ? +existing.endDate : null) ===
              (normalized.endDate ? +normalized.endDate : null) &&
            existing.weekdays.join(",") === normalized.weekdays.join(",");
          return same
            ? { outcome: "created" as const, series: dto(existing) }
            : { outcome: "conflict" as const };
        }
        const template = await tx.serviceOrderTemplate.findFirst({
          where: { ...owned, id: templateId, archivedAt: null },
          select: { revision: true, snapshot: true },
        });
        if (!template) return { outcome: "not-found" as const };
        if (template.revision !== input.templateRevision)
          return { outcome: "conflict" as const };
        const prepared = prepareOrderSeriesSnapshot(
          template.snapshot,
          owned.source,
        );
        if (prepared.outcome !== "prepared")
          return { outcome: "invalid" as const };
        const now = await databaseClock(tx);
        const today = calendarLocalDate(now, prepared.timeZone);
        const anchorDate = orderSeriesCalendarDate(prepared.anchorDate);
        if (
          !today ||
          !anchorDate ||
          input.startDate < today ||
          input.startDate < prepared.anchorDate
        )
          return { outcome: "invalid" as const };
        const next = nextOrderSeriesDate(input, input.startDate);
        if (next.outcome !== "scheduled")
          return { outcome: "invalid" as const };
        const nextDate = orderSeriesCalendarDate(next.date);
        if (!nextDate) throw new Error("Invalid first series date");
        const series = await tx.serviceOrderSeries.create({
          data: {
            ...owned,
            ...normalized,
            id,
            templateId,
            templateRevision: input.templateRevision,
            snapshot: prepared.snapshot,
            anchorDate,
            timeZone: prepared.timeZone,
            nextDate,
            nextCheckAt: nextCheck(
              next.date,
              input.leadDays,
              prepared.timeZone,
              now,
            ),
          },
          select: seriesSelect,
        });
        await appendUserInvalidation(tx, actorUserId);
        return { outcome: "created" as const, series: dto(series) };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  } catch (error) {
    if (isConflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}

export type ChangeOrderSeriesInput = { id: string; revision: number } & (
  | { action: "pause" | "resume" | "stop" }
  | { action: "edit"; settings: OrderSeriesSettings }
);

export async function changeServiceOrderSeries(
  database: DatabaseClient,
  actorUserId: string,
  input: ChangeOrderSeriesInput,
) {
  if (!uuid.test(input.id) || !validRevision(input.revision))
    return { outcome: "invalid" as const };
  const normalized = input.action === "edit" ? settings(input.settings) : null;
  if (input.action === "edit" && !normalized)
    return { outcome: "invalid" as const };
  try {
    return await database.$transaction(
      async (tx) => {
        const owned = await lockOrderScope(tx, actorUserId);
        if (!owned) return { outcome: "denied" as const };
        const scope = { ...owned, id: input.id.toLowerCase() };
        const current = await tx.serviceOrderSeries.findFirst({
          where: scope,
          select: seriesSelect,
        });
        if (!current) return { outcome: "not-found" as const };
        if (
          current.revision !== input.revision ||
          !current.nextDate ||
          (current.state !== "ACTIVE" && current.state !== "PAUSED")
        )
          return { outcome: "conflict" as const };
        const now = await databaseClock(tx);
        let update: Prisma.ServiceOrderSeriesUpdateManyMutationInput;
        if (input.action === "pause" && current.state === "ACTIVE")
          update = { state: "PAUSED", nextCheckAt: null };
        else if (input.action === "resume" && current.state === "PAUSED")
          update = {
            state: "ACTIVE",
            nextCheckAt: nextCheck(
              dateValue(current.nextDate),
              current.leadDays,
              current.timeZone,
              now,
            ),
          };
        else if (input.action === "stop")
          update = { state: "STOPPED", nextDate: null, nextCheckAt: null };
        else if (input.action === "edit" && normalized) {
          const today = calendarLocalDate(now, current.timeZone);
          if (!today || normalized.startDate < current.anchorDate)
            return { outcome: "invalid" as const };
          // Do not silently erase the old schedule's pending missed dates.
          if (dateValue(current.nextDate) < today)
            return { outcome: "conflict" as const };
          const last = await tx.serviceOrderOccurrence.findFirst({
            where: { seriesId: current.id },
            orderBy: { occurrenceDate: "desc" },
            select: { occurrenceDate: true },
          });
          const lower = last ? new Date(+last.occurrenceDate + dayMs) : null;
          const next =
            lower && lower.getUTCFullYear() > 9999
              ? { outcome: "finished" as const }
              : nextOrderSeriesDate(
                  input.settings,
                  lower && dateValue(lower) > today ? dateValue(lower) : today,
                );
          if (next.outcome === "invalid")
            return { outcome: "invalid" as const };
          const nextDate =
            next.outcome === "scheduled"
              ? orderSeriesCalendarDate(next.date)
              : null;
          update = {
            ...normalized,
            state: nextDate ? current.state : "FINISHED",
            nextDate,
            nextCheckAt:
              next.outcome === "scheduled" && current.state === "ACTIVE"
                ? nextCheck(
                    next.date,
                    normalized.leadDays,
                    current.timeZone,
                    now,
                  )
                : null,
          };
        } else return { outcome: "conflict" as const };
        const revision = current.revision + 1;
        const changed = await tx.serviceOrderSeries.updateMany({
          where: { ...scope, revision: current.revision },
          data: { ...update, revision },
        });
        if (changed.count !== 1) return { outcome: "conflict" as const };
        await appendUserInvalidation(tx, actorUserId);
        const series = await tx.serviceOrderSeries.findUniqueOrThrow({
          where: { id: current.id },
          select: seriesSelect,
        });
        return { outcome: "saved" as const, series: dto(series) };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  } catch (error) {
    if (isConflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}

// A candidate is only a hint. Acquire the same profile/company lock as edits,
// then reread its cursor, permissions and database clock inside the transaction.
// A competing worker will either see the advanced cursor or a deferred check.
export async function processServiceOrderSeries(
  database: DatabaseClient,
  id: string,
) {
  if (!uuid.test(id)) return { outcome: "ignored" as const };
  return database.$transaction(
    async (tx) => {
      const candidate = await tx.serviceOrderSeries.findUnique({
        where: { id },
        select: { authorUserId: true, source: true, companyId: true },
      });
      if (!candidate) return { outcome: "ignored" as const };
      const owned = await lockOrderScope(tx, candidate.authorUserId);
      const now = await databaseClock(tx);
      if (
        !owned ||
        owned.source !== candidate.source ||
        owned.companyId !== candidate.companyId
      ) {
        await tx.serviceOrderSeries.updateMany({
          where: { id, state: "ACTIVE", nextCheckAt: { lte: now } },
          data: { nextCheckAt: new Date(+now + deferMs) },
        });
        return { outcome: "ignored" as const };
      }
      const current = await tx.serviceOrderSeries.findFirst({
        where: { ...owned, id, state: "ACTIVE", nextCheckAt: { lte: now } },
        select: { ...seriesSelect, snapshot: true },
      });
      if (!current?.nextDate) return { outcome: "ignored" as const };
      const date = dateValue(current.nextDate);
      const evaluated = evaluateOrderSeriesOccurrence({
        snapshot: current.snapshot,
        source: owned.source,
        anchorDate: dateValue(current.anchorDate),
        timeZone: current.timeZone,
        occurrenceDate: date,
        leadDays: current.leadDays,
        now,
      });
      if (evaluated.outcome === "not-due") {
        await tx.serviceOrderSeries.update({
          where: { id },
          data: { nextCheckAt: new Date(+now + 60_000) },
        });
        return { outcome: "deferred" as const };
      }
      const state =
        evaluated.outcome === "ready"
          ? ("CREATED" as const)
          : evaluated.outcome === "missed"
            ? ("MISSED" as const)
            : ("ATTENTION" as const);
      const reason =
        evaluated.outcome === "ready"
          ? null
          : evaluated.outcome === "missed"
            ? "START_PASSED"
            : evaluated.outcome === "attention"
              ? evaluated.reason
              : "INVALID_PERIOD";
      const occurrence = await tx.serviceOrderOccurrence.create({
        data: {
          id: randomUUID(),
          seriesId: id,
          authorUserId: owned.authorUserId,
          source: owned.source,
          occurrenceDate: current.nextDate,
          seriesRevision: current.revision,
          state,
          reason,
        },
        select: { id: true },
      });
      if (evaluated.outcome === "ready") {
        const snapshot = evaluated.snapshot;
        const selectedRegion = snapshot.regionIds[0];
        const region = selectedRegion
          ? await tx.region.findFirst({
              where: { id: selectedRegion, countryCode: "RU" },
              select: { id: true },
            })
          : null;
        const draft = await tx.serviceOrder.create({
          data: {
            ...owned,
            id: randomUUID(),
            creationRequestId: randomUUID(),
            occurrenceId: occurrence.id,
            draftPayload: snapshot,
            address: snapshot.address.trim() || null,
            regionId: region?.id ?? null,
            sharedSchedule: snapshot.sharedSchedule,
          },
          select: { id: true },
        });
        await appendOrderChange(tx, {
          orderId: draft.id,
          source: owned.source,
          companyId: owned.companyId,
          actorUserId: owned.authorUserId,
          revision: 0,
          kind: "CREATED",
        });
      } else await appendUserInvalidation(tx, owned.authorUserId);
      const next = nextAfter(current.nextDate, scheduleOf(current));
      if (next.outcome === "invalid")
        throw new Error("Invalid stored order recurrence selector");
      const nextDate =
        next.outcome === "scheduled"
          ? orderSeriesCalendarDate(next.date)
          : null;
      await tx.serviceOrderSeries.update({
        where: { id },
        data: {
          state: nextDate ? "ACTIVE" : "FINISHED",
          nextDate,
          nextCheckAt:
            next.outcome === "scheduled"
              ? nextCheck(next.date, current.leadDays, current.timeZone, now)
              : null,
        },
      });
      return { outcome: "processed" as const, state };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
}

export async function scanServiceOrderSeries(
  database: DatabaseClient,
  limit = 10,
) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new Error("Invalid order series batch size");
  const now = await databaseClock(database);
  const rows = await database.serviceOrderSeries.findMany({
    where: { state: "ACTIVE", nextCheckAt: { lte: now } },
    orderBy: [{ nextCheckAt: "asc" }, { id: "asc" }],
    take: limit,
    select: { id: true },
  });
  let processed = 0;
  for (const { id } of rows) {
    const result = await processServiceOrderSeries(database, id);
    if (result.outcome === "processed") processed++;
  }
  return { checked: rows.length, processed };
}
