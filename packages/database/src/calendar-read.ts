import { Prisma } from "../generated/client/index.js";
import type { DatabaseClient } from "./index.js";

export type CalendarReadInput = {
  startAt: string;
  endAt: string;
  offset: number;
} & (
  | { view: "equipment"; equipmentId?: string | undefined }
  | { view: "drivers"; driverUserId?: string | undefined }
  | { view: "mine" }
);

const pageSize = 50;
const rangeLimit = 62 * 86_400_000;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function calendarPage<T>(items: T[]) {
  return {
    outcome: "found" as const,
    items: items.slice(0, pageSize),
    hasMore: items.length > pageSize,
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
      if (input.view === "mine") {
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
          take: pageSize + 1,
        });
        return calendarPage(
          items.map(({ membership, ...item }) => ({
            ...item,
            kind: "MY_BOOKING" as const,
            companyName: membership.company.name,
          })),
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
      if (input.view === "equipment") {
        if (
          input.equipmentId &&
          !(await tx.companyEquipment.findFirst({
            where: { id: input.equipmentId, companyId: company.id },
            select: { id: true },
          }))
        ) {
          return { outcome: "not-found" as const };
        }
        const items = await tx.equipmentOccupancy.findMany({
          where: {
            ...overlap,
            companyId: company.id,
            ...(input.equipmentId ? { equipmentId: input.equipmentId } : {}),
          },
          select: {
            id: true,
            kind: true,
            startAt: true,
            endAt: true,
            timeZone: true,
            reason: true,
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
          take: pageSize + 1,
        });
        return calendarPage(items);
      }
      const member = { companyId: company.id, endedAt: null };
      if (
        input.driverUserId &&
        !(await tx.companyDriver.findFirst({
          where: { ...member, driverUserId: input.driverUserId },
          select: { driverUserId: true },
        }))
      ) {
        return { outcome: "not-found" as const };
      }
      const items = await tx.driverBooking.findMany({
        where: {
          ...overlap,
          ...(input.driverUserId ? { driverUserId: input.driverUserId } : {}),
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
        take: pageSize + 1,
      });
      // Do not leak foreign booking IDs, company identity, or object timezone.
      return calendarPage(
        items.map(({ companyId, membership, ...item }) => ({
          ...item,
          kind:
            companyId === company.id
              ? ("DRIVER_BOOKING" as const)
              : ("DRIVER_BUSY" as const),
          driver: membership.driver,
        })),
      );
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
