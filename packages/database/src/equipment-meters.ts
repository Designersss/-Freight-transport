import { Prisma } from "../generated/client/index.js";
import { lockOwnedCompany } from "./company-access.js";
import type { DatabaseClient } from "./index.js";
import { appendOutboxEvent } from "./outbox.js";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const amountPattern = /^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?$/;
const pageSize = 50;

const readingSelect = {
  id: true,
  maintenanceId: true,
  odometerKm: true,
  engineHours: true,
  measuredAt: true,
  createdAt: true,
} satisfies Prisma.EquipmentMeterReadingSelect;

const readingOrder: Prisma.EquipmentMeterReadingOrderByWithRelationInput[] = [
  { measuredAt: "desc" },
  { createdAt: "desc" },
  { id: "desc" },
];

type Reading = Prisma.EquipmentMeterReadingGetPayload<{
  select: typeof readingSelect;
}>;

function serializeReading(reading: Reading) {
  return {
    id: reading.id,
    maintenanceId: reading.maintenanceId,
    odometerKm: reading.odometerKm?.toFixed(2) ?? null,
    engineHours: reading.engineHours?.toFixed(2) ?? null,
    measuredAt: reading.measuredAt.toISOString(),
    createdAt: reading.createdAt.toISOString(),
  };
}

function parseUtcInstant(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    return null;
  }
  const instant = new Date(value);
  return Number.isFinite(+instant) && instant.toISOString() === value
    ? instant
    : null;
}

export interface RecordEquipmentMeterInput {
  id: string;
  measuredAt: string;
  odometerKm?: string;
  engineHours?: string;
  maintenanceId?: string;
}

export async function recordEquipmentMeter(
  database: DatabaseClient,
  ownerUserId: string,
  equipmentId: string,
  input: RecordEquipmentMeterInput,
) {
  const measuredAt = parseUtcInstant(input.measuredAt);
  if (
    !uuidPattern.test(equipmentId) ||
    !uuidPattern.test(input.id) ||
    !measuredAt ||
    (input.maintenanceId !== undefined &&
      !uuidPattern.test(input.maintenanceId)) ||
    (input.odometerKm === undefined && input.engineHours === undefined) ||
    (input.odometerKm !== undefined && !amountPattern.test(input.odometerKm)) ||
    (input.engineHours !== undefined && !amountPattern.test(input.engineHours))
  ) {
    return { outcome: "invalid" as const };
  }
  try {
    return await database.$transaction(async (tx) => {
      const company = await lockOwnedCompany(tx, ownerUserId);
      if (!company) return { outcome: "denied" as const };
      const companyId = company.id;
      const equipment = await tx.companyEquipment.findFirst({
        where: { id: equipmentId, companyId },
        select: { status: true },
      });
      if (!equipment) return { outcome: "not-found" as const };
      if (equipment.status === "ARCHIVED") {
        return { outcome: "archived" as const };
      }
      const [clock] = await tx.$queryRaw<{ now: Date }[]>`
        SELECT clock_timestamp() AS now
      `;
      if (!clock) throw new Error("Missing database clock");
      if (measuredAt > clock.now) return { outcome: "invalid" as const };
      if (input.maintenanceId !== undefined) {
        const work = await tx.equipmentMaintenance.findFirst({
          where: { id: input.maintenanceId, companyId, equipmentId },
          select: { status: true, actualStartAt: true, actualEndAt: true },
        });
        if (!work) return { outcome: "not-found" as const };
        if (
          work.status !== "COMPLETED" ||
          !work.actualStartAt ||
          !work.actualEndAt ||
          measuredAt < work.actualStartAt ||
          measuredAt > work.actualEndAt
        ) {
          return { outcome: "invalid" as const };
        }
      }
      // Append-only observations retain history, including meter replacement
      // or correction. Omitted values never erase the other meter.
      const reading = await tx.equipmentMeterReading.create({
        data: {
          id: input.id,
          companyId,
          equipmentId,
          maintenanceId: input.maintenanceId ?? null,
          odometerKm: input.odometerKm ?? null,
          engineHours: input.engineHours ?? null,
          measuredAt,
          createdAt: clock.now,
        },
        select: readingSelect,
      });
      await appendOutboxEvent(tx, {
        eventType: "maintenance.meter.recorded.v1",
        aggregateId: reading.id,
        payload: {
          companyId,
          equipmentId,
          actorUserId: ownerUserId,
          maintenanceId: reading.maintenanceId,
        },
      });
      return { outcome: "saved" as const, reading: serializeReading(reading) };
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      (error.code === "P2002" || error.code === "P2034")
    ) {
      return { outcome: "conflict" as const };
    }
    throw error;
  }
}

export async function readOwnedEquipmentMeters(
  database: DatabaseClient,
  ownerUserId: string,
  equipmentId: string,
  offset = 0,
) {
  if (
    !uuidPattern.test(equipmentId) ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset > 10_000
  ) {
    return { outcome: "invalid" as const };
  }
  return database.$transaction(
    async (tx) => {
      const company = await tx.company.findFirst({
        where: {
          ownerUserId,
          status: "ACTIVE",
          owner: { role: "COMPANY_OWNER", status: "ACTIVE" },
        },
        select: { id: true },
      });
      if (!company) return { outcome: "denied" as const };
      const where = { companyId: company.id, equipmentId };
      const equipment = await tx.companyEquipment.findFirst({
        where: { companyId: company.id, id: equipmentId },
        select: { id: true },
      });
      if (!equipment) return { outcome: "not-found" as const };
      const odometer = await tx.equipmentMeterReading.findFirst({
        where: { ...where, odometerKm: { not: null } },
        orderBy: readingOrder,
        select: readingSelect,
      });
      const hours = await tx.equipmentMeterReading.findFirst({
        where: { ...where, engineHours: { not: null } },
        orderBy: readingOrder,
        select: readingSelect,
      });
      const readings = await tx.equipmentMeterReading.findMany({
        where,
        orderBy: readingOrder,
        select: readingSelect,
        skip: offset,
        take: pageSize + 1,
      });
      return {
        outcome: "found" as const,
        current: {
          odometerKm: odometer?.odometerKm?.toFixed(2) ?? null,
          odometerMeasuredAt: odometer?.measuredAt.toISOString() ?? null,
          engineHours: hours?.engineHours?.toFixed(2) ?? null,
          engineHoursMeasuredAt: hours?.measuredAt.toISOString() ?? null,
        },
        items: readings.slice(0, pageSize).map(serializeReading),
        hasMore: readings.length > pageSize,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
