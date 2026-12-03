import { Prisma } from "../generated/client/index.js";
import type { DatabaseClient } from "./index.js";

export type CalendarReadInput = {
  startAt: string;
  endAt: string;
  offset: number;
} & (
  | { view: "equipment"; equipmentId?: string | undefined }
  | { view: "drivers"; driverUserId?: string | undefined }
  | { view: "mine" | "overview" }
);

const pageSize = 50;
const overviewLimit = 10000;
const rangeLimit = 62 * 86_400_000;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function calendarPage<T>(items: T[], limit = pageSize) {
  return {
    outcome: "found" as const,
    items: items.slice(0, limit),
    hasMore: items.length > limit,
  };
}

export async function listCalendarEvents(
  database: DatabaseClient,
  userId: string,
  input: CalendarReadInput,
) {
  const start = new Date(input.startAt);
  const end = new Date(input.endAt);
  const duration = +end - +start;
  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > rangeLimit ||
    !Number.isInteger(input.offset) ||
    input.offset < 0 ||
    input.offset > 10000 ||
    (input.view === "overview" && input.offset !== 0) ||
    (input.view === "equipment" &&
      input.equipmentId !== undefined &&
      !uuidPattern.test(input.equipmentId)) ||
    (input.view === "drivers" &&
      input.driverUserId !== undefined &&
      (!input.driverUserId ||
        input.driverUserId.length > 128 ||
        input.driverUserId.includes("\0")))
  ) {
    return { outcome: "invalid" as const };
  }
  const limit = input.view === "overview" ? overviewLimit : pageSize;
  const overlap = {
    releasedAt: null,
    startAt: { lt: end },
    endAt: { gt: start },
  };
  return database.$transaction(
    async (tx) => {
      const profile = await tx.userProfile.findFirst({
        where: { userId, status: "ACTIVE" },
        select: { role: true },
      });
      if (!profile) return { outcome: "denied" as const };
      if (
        input.view === "mine" ||
        (input.view === "overview" && profile.role === "DRIVER")
      ) {
        if (profile.role !== "DRIVER") return { outcome: "denied" as const };
        const items = await tx.driverBooking.findMany({
          where: { ...overlap, driverUserId: userId },
          select: {
            id: true,
            startAt: true,
            endAt: true,
            timeZone: true,
            membership: { select: { company: { select: { name: true } } } },
          },
          orderBy: [{ startAt: "asc" }, { id: "asc" }],
          skip: input.offset,
          take: limit + 1,
        });
        return calendarPage(
          items.map(({ membership, ...item }) => ({
            ...item,
            kind: "MY_BOOKING" as const,
            companyName: membership.company.name,
          })),
          limit,
        );
      }
      if (profile.role !== "COMPANY_OWNER") {
        return { outcome: "denied" as const };
      }
      const company = await tx.company.findUnique({
        where: { ownerUserId: userId },
        select: { id: true, status: true },
      });
      if (!company) return { outcome: "denied" as const };
      const equipmentId =
        input.view === "equipment" ? input.equipmentId : undefined;
      if (input.view === "equipment") {
        if (
          equipmentId &&
          !(await tx.companyEquipment.findFirst({
            where: { id: equipmentId, companyId: company.id },
            select: { id: true },
          }))
        ) {
          return { outcome: "not-found" as const };
        }
      }
      const readEquipmentEvents = async () => {
        const rows = await tx.equipmentOccupancy.findMany({
          where: {
            ...overlap,
            companyId: company.id,
            ...(equipmentId ? { equipmentId } : {}),
          },
          select: {
            id: true,
            kind: true,
            startAt: true,
            endAt: true,
            timeZone: true,
            reason: true,
            maintenanceId: true,
            equipmentId: true,
            equipment: {
              select: {
                brand: true,
                model: true,
                registrationNumber: true,
              },
            },
          },
          orderBy: [{ startAt: "asc" }, { id: "asc" }],
          skip: input.offset,
          take: limit + 1,
        });
        return rows.map(({ maintenanceId, ...event }) => ({
          ...event,
          ...(maintenanceId ? { maintenanceId } : {}),
        }));
      };
      if (input.view === "equipment") {
        return calendarPage(await readEquipmentEvents());
      }
      const member = { companyId: company.id, endedAt: null };
      const driverUserId =
        input.view === "drivers" ? input.driverUserId : undefined;
      if (
        driverUserId &&
        !(await tx.companyDriver.findFirst({
          where: { ...member, driverUserId },
          select: { driverUserId: true },
        }))
      ) {
        return { outcome: "not-found" as const };
      }
      const items = await tx.driverBooking.findMany({
        where: {
          ...overlap,
          ...(driverUserId ? { driverUserId } : {}),
          ...(company.status === "BLOCKED" ? { companyId: company.id } : {}),
          membership: {
            driver: { driverMemberships: { some: member } },
          },
        },
        select: {
          companyId: true,
          driverUserId: true,
          startAt: true,
          endAt: true,
          membership: {
            select: {
              driver: { select: { firstName: true, lastName: true } },
            },
          },
        },
        orderBy: [{ startAt: "asc" }, { id: "asc" }],
        skip: input.offset,
        take: limit + 1,
      });
      // Do not leak foreign booking IDs, company identity, or object timezone.
      const driverEvents = items.map(({ companyId, membership, ...item }) => ({
        ...item,
        kind:
          companyId === company.id
            ? ("DRIVER_BOOKING" as const)
            : ("DRIVER_BUSY" as const),
        driver: membership.driver,
      }));
      if (input.view === "overview") {
        const equipmentEvents = await readEquipmentEvents();
        return calendarPage(
          [...equipmentEvents, ...driverEvents].sort(
            (left, right) => +left.startAt - +right.startAt,
          ),
          limit,
        );
      }
      return calendarPage(driverEvents);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
