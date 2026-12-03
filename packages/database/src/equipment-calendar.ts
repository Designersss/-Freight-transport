import { randomUUID } from "node:crypto";
import { Prisma } from "../generated/client/index.js";
import {
  type CalendarIntervalInput,
  parseCalendarInterval,
} from "./calendar-interval.js";
import { lockOwnedCompany } from "./company-access.js";
import { overdueMaintenanceOccupancy } from "./equipment-maintenance.js";
import type { DatabaseClient } from "./index.js";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function overlap(period: { startAt: Date; endAt: Date }) {
  return {
    releasedAt: null,
    startAt: { lt: period.endAt },
    endAt: { gt: period.startAt },
  };
}

function isExclusionConflict(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2010" &&
    error.meta?.code === "23P01"
  );
}

export async function readOwnedEquipmentAvailability(
  database: DatabaseClient,
  ownerUserId: string,
  equipmentId: string,
  input: CalendarIntervalInput,
) {
  const period = parseCalendarInterval(input);
  if (!period || !uuidPattern.test(equipmentId)) {
    return { outcome: "invalid" as const };
  }
  return database.$transaction(
    async (tx) => {
      const company = await tx.company.findFirst({
        where: {
          ownerUserId,
          owner: { role: "COMPANY_OWNER", status: "ACTIVE" },
        },
        select: { id: true, status: true },
      });
      if (!company) return { outcome: "denied" as const };
      const equipment = await tx.companyEquipment.findFirst({
        where: { id: equipmentId, companyId: company.id },
        select: { status: true, category: { select: { active: true } } },
      });
      if (!equipment) return { outcome: "not-found" as const };
      if (
        company.status !== "ACTIVE" ||
        equipment.status !== "ACTIVE" ||
        !equipment.category.active
      ) {
        return {
          outcome: "found" as const,
          available: false,
          reason: "inactive" as const,
        };
      }
      const occupied = await tx.equipmentOccupancy.findFirst({
        where: {
          companyId: company.id,
          equipmentId,
          OR: [overlap(period), overdueMaintenanceOccupancy(new Date())],
        },
        select: { id: true },
      });
      return {
        outcome: "found" as const,
        available: !occupied,
        reason: occupied ? ("occupied" as const) : null,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

// Only equipment unavailability is writable here. Work bookings belong to
// the future order acceptance transaction, never to a free-form owner action.
export async function createEquipmentUnavailability(
  database: DatabaseClient,
  ownerUserId: string,
  equipmentId: string,
  input: CalendarIntervalInput & { reason?: string },
) {
  const period = parseCalendarInterval(input, true);
  const reason = input.reason?.trim() || null;
  if (
    !period ||
    !uuidPattern.test(equipmentId) ||
    (reason !== null && reason.length > 200) ||
    (input.reason !== undefined && /\p{Cc}/u.test(input.reason))
  ) {
    return { outcome: "invalid" as const };
  }
  try {
    return await database.$transaction(async (tx) => {
      const company = await lockOwnedCompany(tx, ownerUserId);
      if (!company) return { outcome: "denied" as const };
      const equipment = await tx.companyEquipment.findFirst({
        where: { id: equipmentId, companyId: company.id },
        select: { status: true },
      });
      if (!equipment) return { outcome: "not-found" as const };
      // lockOwnedCompany holds the owner profile row until commit.
      const profile = await tx.userProfile.findUniqueOrThrow({
        where: { userId: ownerUserId },
        select: { timeZone: true },
      });
      if (profile.timeZone !== period.timeZone) {
        return { outcome: "invalid" as const };
      }
      if (equipment.status === "ARCHIVED") {
        return { outcome: "archived" as const };
      }
      if (period.endAt <= new Date()) return { outcome: "invalid" as const };
      const id = randomUUID();
      await tx.$executeRaw`
        INSERT INTO equipment_occupancies
          (id, company_id, equipment_id, kind, start_at, end_at, time_zone, reason)
        VALUES
          (${id}::uuid, ${company.id}::uuid, ${equipmentId}::uuid,
           'UNAVAILABILITY', ${period.startAt.toISOString()}::timestamptz,
           ${period.endAt.toISOString()}::timestamptz, ${period.timeZone}, ${reason})
      `;
      return { outcome: "saved" as const, id };
    });
  } catch (error) {
    if (isExclusionConflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}

export async function releaseEquipmentUnavailability(
  database: DatabaseClient,
  ownerUserId: string,
  equipmentId: string,
  id: string,
) {
  if (!uuidPattern.test(id) || !uuidPattern.test(equipmentId)) {
    return { outcome: "invalid" as const };
  }
  return database.$transaction(async (tx) => {
    const company = await lockOwnedCompany(tx, ownerUserId);
    if (!company) return { outcome: "denied" as const };
    const period = await tx.equipmentOccupancy.findFirst({
      where: {
        id,
        companyId: company.id,
        equipmentId,
        kind: "UNAVAILABILITY",
        maintenanceId: null,
      },
      select: { releasedAt: true, endAt: true },
    });
    if (!period) return { outcome: "not-found" as const };
    if (period.releasedAt) return { outcome: "saved" as const };
    if (period.endAt <= new Date()) return { outcome: "invalid" as const };
    await tx.$executeRaw`
      UPDATE equipment_occupancies SET released_at = clock_timestamp()
      WHERE id = ${id}::uuid AND company_id = ${company.id}::uuid
        AND equipment_id = ${equipmentId}::uuid AND kind = 'UNAVAILABILITY'
        AND released_at IS NULL AND maintenance_id IS NULL
    `;
    return { outcome: "saved" as const };
  });
}
