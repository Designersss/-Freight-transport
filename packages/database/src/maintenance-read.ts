import type { Prisma } from "../generated/client/index.js";
import type { DatabaseClient } from "./index.js";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pageSize = 50;

const workSelect = {
  id: true,
  kind: true,
  status: true,
  revision: true,
  title: true,
  description: true,
  actualStartAt: true,
  actualEndAt: true,
  timeZone: true,
  cancelledAt: true,
  cancellationReason: true,
  costRub: true,
  createdAt: true,
  updatedAt: true,
  occupancies: {
    select: { startAt: true, endAt: true, releasedAt: true },
    take: 1,
  },
  meterReadings: {
    select: {
      id: true,
      measuredAt: true,
      odometerKm: true,
      engineHours: true,
    },
    take: 1,
  },
} satisfies Prisma.EquipmentMaintenanceSelect;

type Work = Prisma.EquipmentMaintenanceGetPayload<{
  select: typeof workSelect;
}>;

function ownedEquipment(ownerUserId: string, equipmentId: string) {
  return {
    id: equipmentId,
    company: {
      ownerUserId,
      status: "ACTIVE",
      owner: { role: "COMPANY_OWNER", status: "ACTIVE" },
    },
  } satisfies Prisma.CompanyEquipmentWhereInput;
}

function serializeWork(work: Work, now: Date) {
  const reserve = work.occupancies[0];
  const meter = work.meterReadings[0];
  return {
    id: work.id,
    kind: work.kind,
    status: work.status,
    revision: work.revision,
    title: work.title,
    description: work.description,
    actualStartAt: work.actualStartAt?.toISOString() ?? null,
    actualEndAt: work.actualEndAt?.toISOString() ?? null,
    timeZone: work.timeZone,
    cancelledAt: work.cancelledAt?.toISOString() ?? null,
    cancellationReason: work.cancellationReason,
    costRub: work.costRub?.toFixed(2) ?? null,
    createdAt: work.createdAt.toISOString(),
    updatedAt: work.updatedAt.toISOString(),
    reservation: reserve
      ? {
          startAt: reserve.startAt.toISOString(),
          endAt: reserve.endAt.toISOString(),
          releasedAt: reserve.releasedAt?.toISOString() ?? null,
        }
      : null,
    overdue: Boolean(
      reserve &&
        !reserve.releasedAt &&
        reserve.endAt <= now &&
        (work.status === "PLANNED" || work.status === "IN_PROGRESS"),
    ),
    meter: meter
      ? {
          id: meter.id,
          measuredAt: meter.measuredAt.toISOString(),
          odometerKm: meter.odometerKm?.toFixed(2) ?? null,
          engineHours: meter.engineHours?.toFixed(2) ?? null,
        }
      : null,
  };
}

export async function listOwnedMaintenance(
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
  const equipment = await database.companyEquipment.findFirst({
    where: ownedEquipment(ownerUserId, equipmentId),
    select: {
      maintenanceRecords: {
        select: workSelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: pageSize + 1,
        skip: offset,
      },
    },
  });
  if (!equipment) return { outcome: "not-found" as const };
  const now = new Date();
  return {
    outcome: "found" as const,
    items: equipment.maintenanceRecords
      .slice(0, pageSize)
      .map((work) => serializeWork(work, now)),
    hasMore: equipment.maintenanceRecords.length > pageSize,
  };
}

export async function readOwnedMaintenance(
  database: DatabaseClient,
  ownerUserId: string,
  equipmentId: string,
  id: string,
) {
  if (!uuidPattern.test(equipmentId) || !uuidPattern.test(id)) {
    return { outcome: "invalid" as const };
  }
  const work = await database.equipmentMaintenance.findFirst({
    where: { id, equipment: ownedEquipment(ownerUserId, equipmentId) },
    select: workSelect,
  });
  return work
    ? { outcome: "found" as const, work: serializeWork(work, new Date()) }
    : { outcome: "not-found" as const };
}
