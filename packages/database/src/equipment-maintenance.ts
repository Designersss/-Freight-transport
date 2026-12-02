import { randomUUID } from "node:crypto";
import { Prisma } from "../generated/client/index.js";
import {
  type CalendarIntervalInput,
  parseCalendarInterval,
} from "./calendar-interval.js";
import { lockOwnedCompany } from "./company-access.js";
import type { DatabaseClient, DatabaseTransaction } from "./index.js";
import { appendOutboxEvent } from "./outbox.js";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const amountPattern = /^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?$/;

export interface CreateMaintenanceInput extends CalendarIntervalInput {
  id: string;
  kind: "SERVICE" | "REPAIR";
  mode: "planned" | "historical";
  title: string;
  description?: string;
  costRub?: string;
}

export type MaintenanceAction =
  | {
      action: "edit";
      revision: number;
      kind: "SERVICE" | "REPAIR";
      title: string;
      description: string | null;
      costRub: string | null;
    }
  | { action: "start"; revision: number }
  | { action: "reschedule"; revision: number; period: CalendarIntervalInput }
  | { action: "complete"; revision: number; costRub?: string }
  | { action: "cancel"; revision: number; reason: string };

function cleanText(value: string, limit: number) {
  const trimmed = value.trim();
  return trimmed && trimmed.length <= limit && !/\p{Cc}/u.test(value)
    ? trimmed
    : null;
}

function isConflict(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.code === "P2002" ||
      error.code === "P2034" ||
      (error.code === "P2010" &&
        ["23P01", "40P01", "23505"].includes(String(error.meta?.code))))
  );
}

export function overdueMaintenanceOccupancy(now: Date) {
  return {
    releasedAt: null,
    endAt: { lte: now },
    maintenance: {
      is: { status: { in: ["PLANNED", "IN_PROGRESS"] } },
    },
  } satisfies Prisma.EquipmentOccupancyWhereInput;
}

async function ownedEquipment(
  tx: DatabaseTransaction,
  ownerUserId: string,
  equipmentId: string,
) {
  const company = await lockOwnedCompany(tx, ownerUserId);
  if (!company) return { outcome: "denied" as const };
  const equipment = await tx.companyEquipment.findFirst({
    where: { id: equipmentId, companyId: company.id },
    select: { status: true },
  });
  if (!equipment) return { outcome: "not-found" as const };
  if (equipment.status === "ARCHIVED") return { outcome: "archived" as const };
  const profile = await tx.userProfile.findUniqueOrThrow({
    where: { userId: ownerUserId },
    select: { timeZone: true },
  });
  return {
    outcome: "found" as const,
    companyId: company.id,
    timeZone: profile.timeZone,
  };
}

export async function createCompanyMaintenance(
  database: DatabaseClient,
  ownerUserId: string,
  equipmentId: string,
  input: CreateMaintenanceInput,
) {
  const period = parseCalendarInterval(input, true);
  const title = cleanText(input.title, 200);
  const description =
    input.description === undefined ? null : cleanText(input.description, 2000);
  if (
    !uuidPattern.test(equipmentId) ||
    !uuidPattern.test(input.id) ||
    !period ||
    !title ||
    (input.description !== undefined && !description) ||
    !["SERVICE", "REPAIR"].includes(input.kind) ||
    !["planned", "historical"].includes(input.mode) ||
    (input.costRub !== undefined && !amountPattern.test(input.costRub))
  ) {
    return { outcome: "invalid" as const };
  }
  try {
    return await database.$transaction(async (tx) => {
      const owned = await ownedEquipment(tx, ownerUserId, equipmentId);
      if (owned.outcome !== "found") return owned;
      const { companyId, timeZone } = owned;
      if (period.timeZone !== timeZone) return { outcome: "invalid" as const };
      const now = new Date();
      const historical = input.mode === "historical";
      if (historical ? period.endAt > now : period.endAt <= now) {
        return { outcome: "invalid" as const };
      }
      // A stable caller ID prevents duplicate creation on retry.
      const id = input.id;
      const work = await tx.equipmentMaintenance.create({
        data: {
          id,
          companyId,
          equipmentId,
          kind: input.kind,
          title,
          description,
          timeZone,
          costRub: input.costRub ?? null,
          ...(historical
            ? {
                status: "COMPLETED" as const,
                actualStartAt: period.startAt,
                actualEndAt: period.endAt,
              }
            : {}),
        },
        select: { id: true, revision: true },
      });
      if (!historical) {
        await tx.$executeRaw`
          INSERT INTO equipment_occupancies
            (id, company_id, equipment_id, kind, start_at, end_at, time_zone, reason, maintenance_id)
          VALUES
            (${randomUUID()}::uuid, ${companyId}::uuid, ${equipmentId}::uuid,
             'UNAVAILABILITY', ${period.startAt.toISOString()}::timestamptz,
             ${period.endAt.toISOString()}::timestamptz, ${timeZone},
             ${title}, ${id}::uuid)
        `;
      }
      await appendOutboxEvent(tx, {
        eventType: "maintenance.work.created.v1",
        aggregateId: id,
        payload: {
          companyId,
          equipmentId,
          actorUserId: ownerUserId,
          revision: work.revision,
          status: historical ? "COMPLETED" : "PLANNED",
        },
      });
      return { outcome: "saved" as const, ...work };
    });
  } catch (error) {
    if (isConflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}

export async function changeCompanyMaintenance(
  database: DatabaseClient,
  ownerUserId: string,
  equipmentId: string,
  id: string,
  input: MaintenanceAction,
) {
  if (
    !uuidPattern.test(equipmentId) ||
    !uuidPattern.test(id) ||
    !Number.isInteger(input.revision) ||
    input.revision < 0 ||
    input.revision >= 2_147_483_647
  ) {
    return { outcome: "invalid" as const };
  }
  const period =
    input.action === "reschedule"
      ? parseCalendarInterval(input.period, true)
      : null;
  const reason =
    input.action === "cancel" ? cleanText(input.reason, 200) : null;
  const title = input.action === "edit" ? cleanText(input.title, 200) : null;
  const description =
    input.action === "edit" && input.description !== null
      ? cleanText(input.description, 2000)
      : null;
  if (
    (input.action === "edit" &&
      (!title ||
        !["SERVICE", "REPAIR"].includes(input.kind) ||
        (input.description !== null && !description) ||
        (input.costRub !== null && !amountPattern.test(input.costRub)))) ||
    (input.action === "reschedule" && !period) ||
    (input.action === "cancel" && !reason) ||
    (input.action === "complete" &&
      input.costRub !== undefined &&
      !amountPattern.test(input.costRub))
  ) {
    return { outcome: "invalid" as const };
  }
  try {
    return await database.$transaction(async (tx) => {
      const owned = await ownedEquipment(tx, ownerUserId, equipmentId);
      if (owned.outcome !== "found") return owned;
      const { companyId } = owned;
      const work = await tx.equipmentMaintenance.findFirst({
        where: { id, companyId, equipmentId },
        include: { occupancies: true },
      });
      if (!work) return { outcome: "not-found" as const };
      if (work.revision !== input.revision) {
        return { outcome: "conflict" as const };
      }
      if (work.status === "COMPLETED" || work.status === "CANCELLED") {
        return { outcome: "invalid" as const };
      }
      const reserve = work.occupancies[0];
      if (!reserve || reserve.releasedAt)
        return { outcome: "conflict" as const };
      // The database clock is authoritative for state transitions.
      const [clock] = await tx.$queryRaw<{ now: Date }[]>`
        SELECT clock_timestamp() AS now
      `;
      if (!clock) throw new Error("Missing database clock");
      const now = clock.now;
      const data: Prisma.EquipmentMaintenanceUpdateInput = {
        revision: { increment: 1 },
      };
      if (input.action === "edit") {
        if (
          !title ||
          (work.status === "IN_PROGRESS" && input.kind !== work.kind)
        ) {
          return { outcome: "invalid" as const };
        }
        data.kind = input.kind;
        data.title = title;
        data.description = description;
        data.costRub = input.costRub;
        await tx.equipmentOccupancy.update({
          where: { id: reserve.id, companyId, equipmentId },
          data: { reason: title },
        });
      } else if (input.action === "start") {
        if (work.status !== "PLANNED" || reserve.endAt <= now) {
          return { outcome: "invalid" as const };
        }
        // Starting early extends the occupied interval and may conflict.
        if (now < reserve.startAt) {
          await tx.$executeRaw`
            UPDATE equipment_occupancies SET start_at = ${now.toISOString()}::timestamptz
            WHERE id = ${reserve.id}::uuid AND company_id = ${companyId}::uuid
          `;
        }
        data.status = "IN_PROGRESS";
        data.actualStartAt = now;
      } else if (input.action === "reschedule") {
        if (
          !period ||
          period.endAt <= now ||
          period.timeZone !== owned.timeZone ||
          (work.status === "IN_PROGRESS" &&
            (+period.startAt !== +reserve.startAt ||
              period.timeZone !== work.timeZone))
        ) {
          return { outcome: "invalid" as const };
        }
        await tx.$executeRaw`
          UPDATE equipment_occupancies
          SET start_at = ${period.startAt.toISOString()}::timestamptz,
              end_at = ${period.endAt.toISOString()}::timestamptz,
              time_zone = ${period.timeZone}
          WHERE id = ${reserve.id}::uuid AND company_id = ${companyId}::uuid
        `;
        data.timeZone = period.timeZone;
      } else if (input.action === "complete" || input.action === "cancel") {
        if (input.action === "complete") {
          if (work.status !== "IN_PROGRESS" || !work.actualStartAt) {
            return { outcome: "invalid" as const };
          }
          data.status = "COMPLETED";
          data.actualEndAt = now;
          if (input.costRub !== undefined) data.costRub = input.costRub;
        } else {
          data.status = "CANCELLED";
          data.cancelledAt = now;
          data.cancellationReason = reason;
          if (work.actualStartAt) data.actualEndAt = now;
        }
        await tx.$executeRaw`
          UPDATE equipment_occupancies SET released_at = clock_timestamp()
          WHERE id = ${reserve.id}::uuid AND company_id = ${companyId}::uuid
        `;
      } else {
        return { outcome: "invalid" as const };
      }
      const updated = await tx.equipmentMaintenance.update({
        where: { id, companyId, equipmentId, revision: input.revision },
        data,
        select: { id: true, revision: true, status: true },
      });
      await appendOutboxEvent(tx, {
        eventType: "maintenance.work.changed.v1",
        aggregateId: id,
        payload: {
          companyId,
          equipmentId,
          actorUserId: ownerUserId,
          action: input.action,
          previousStatus: work.status,
          status: updated.status,
          revision: updated.revision,
        },
      });
      return {
        outcome: "saved" as const,
        id: updated.id,
        revision: updated.revision,
      };
    });
  } catch (error) {
    if (isConflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}
