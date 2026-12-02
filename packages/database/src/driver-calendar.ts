import { Prisma } from "../generated/client/index.js";
import {
  type CalendarIntervalInput,
  parseCalendarInterval,
} from "./calendar-interval.js";
import {
  type CalendarPair,
  intervalsOverlap,
  type PairShift,
  type ResourceInterval,
  solveCalendarPairs,
} from "./calendar-pairs.js";
import { overdueMaintenanceOccupancy } from "./equipment-maintenance.js";
import type { DatabaseClient } from "./index.js";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const activeOwner = (ownerUserId: string) => ({
  ownerUserId,
  owner: { role: "COMPANY_OWNER" as const, status: "ACTIVE" as const },
});

export async function readOwnedDriverAvailability(
  database: DatabaseClient,
  ownerUserId: string,
  driverUserId: string,
  input: CalendarIntervalInput,
) {
  const period = parseCalendarInterval(input);
  if (
    !period ||
    !driverUserId ||
    driverUserId.length > 128 ||
    driverUserId.includes("\0")
  ) {
    return { outcome: "invalid" as const };
  }
  return database.$transaction(
    async (tx) => {
      const company = await tx.company.findFirst({
        where: activeOwner(ownerUserId),
        select: { id: true, status: true },
      });
      if (!company) return { outcome: "denied" as const };
      const member = await tx.companyDriver.findUnique({
        where: {
          companyId_driverUserId: { companyId: company.id, driverUserId },
        },
        select: {
          endedAt: true,
          driver: { select: { role: true, status: true } },
        },
      });
      if (!member) return { outcome: "not-found" as const };
      if (
        member.endedAt ||
        member.driver.role !== "DRIVER" ||
        member.driver.status !== "ACTIVE" ||
        company.status !== "ACTIVE"
      ) {
        return {
          outcome: "found" as const,
          available: false,
          reason: "inactive" as const,
        };
      }
      // Intentionally global; return no booking IDs or foreign company data.
      const occupied = await tx.driverBooking.findFirst({
        where: {
          driverUserId,
          releasedAt: null,
          startAt: { lt: period.endAt },
          endAt: { gt: period.startAt },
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

export interface CalendarPlaceInput {
  categoryId: string;
  shifts: readonly CalendarIntervalInput[];
}

interface CandidateShift extends ResourceInterval {
  categoryId: string;
  placeIndex: number;
  shiftIndex: number;
}

function parsePlaces(places: readonly CalendarPlaceInput[]) {
  const shifts: CandidateShift[] = [];
  for (const [placeIndex, place] of places.entries()) {
    if (!uuidPattern.test(place.categoryId) || place.shifts.length === 0) {
      return null;
    }
    const own: CandidateShift[] = [];
    for (const [shiftIndex, input] of place.shifts.entries()) {
      if (shifts.length + own.length >= 100) return null;
      const period = parseCalendarInterval(input);
      if (!period || own.some((other) => intervalsOverlap(other, period))) {
        return null;
      }
      own.push({
        ...period,
        categoryId: place.categoryId,
        placeIndex,
        shiftIndex,
      });
    }
    shifts.push(...own);
  }
  return shifts.length > 0 ? shifts : null;
}

function collectPeriods<T extends ResourceInterval>(
  rows: readonly T[],
  key: (row: T) => string,
) {
  const periods = new Map<string, ResourceInterval[]>();
  for (const row of rows) {
    const id = key(row);
    const existing = periods.get(id);
    if (existing) existing.push(row);
    else periods.set(id, [row]);
  }
  return periods;
}

const candidateLimit = 5_000;
const occupancyLimit = 10_000;

// Read-only planning; an actual acceptance/assignment must repeat checks
// inside its transaction and rely on the PostgreSQL exclusions.
export async function findOwnedCalendarPairs(
  database: DatabaseClient,
  ownerUserId: string,
  places: readonly CalendarPlaceInput[],
) {
  const shifts = parsePlaces(places);
  if (!shifts) return { outcome: "invalid" as const };
  return database.$transaction(
    async (tx) => {
      const company = await tx.company.findFirst({
        where: { ...activeOwner(ownerUserId), status: "ACTIVE" },
        select: { id: true },
      });
      if (!company) return { outcome: "denied" as const };
      const categoryIds = [...new Set(shifts.map((shift) => shift.categoryId))];
      const links = await tx.equipmentDriver.findMany({
        where: {
          companyId: company.id,
          endedAt: null,
          equipment: {
            status: "ACTIVE",
            categoryId: { in: categoryIds },
            category: { active: true },
            occupancies: { none: overdueMaintenanceOccupancy(new Date()) },
          },
          membership: {
            endedAt: null,
            driver: { role: "DRIVER", status: "ACTIVE" },
          },
        },
        select: {
          equipmentId: true,
          driverUserId: true,
          equipment: { select: { categoryId: true } },
          membership: {
            select: {
              rates: {
                where: {
                  categoryId: { in: categoryIds },
                  hourlyRate: { gt: 0 },
                },
                select: { categoryId: true },
              },
            },
          },
        },
        orderBy: [{ equipmentId: "asc" }, { driverUserId: "asc" }],
        take: candidateLimit + 1,
      });
      if (links.length > candidateLimit) return { outcome: "limit" as const };
      const eligible = links.filter((link) =>
        link.membership.rates.some(
          (rate) => rate.categoryId === link.equipment.categoryId,
        ),
      );
      if (eligible.length === 0) return { outcome: "unavailable" as const };
      const overlap = {
        releasedAt: null,
        startAt: { lt: new Date(Math.max(...shifts.map((s) => +s.endAt))) },
        endAt: { gt: new Date(Math.min(...shifts.map((s) => +s.startAt))) },
      };
      const equipmentBusy = await tx.equipmentOccupancy.findMany({
        where: {
          companyId: company.id,
          equipmentId: { in: [...new Set(eligible.map((l) => l.equipmentId))] },
          ...overlap,
        },
        select: { equipmentId: true, startAt: true, endAt: true },
        take: occupancyLimit + 1,
      });
      const driverBusy = await tx.driverBooking.findMany({
        where: {
          driverUserId: {
            in: [...new Set(eligible.map((l) => l.driverUserId))],
          },
          ...overlap,
        },
        select: { driverUserId: true, startAt: true, endAt: true },
        take: occupancyLimit + 1,
      });
      if (
        equipmentBusy.length > occupancyLimit ||
        driverBusy.length > occupancyLimit
      ) {
        return { outcome: "limit" as const };
      }
      const equipmentPeriods = collectPeriods(
        equipmentBusy,
        (r) => r.equipmentId,
      );
      const driverPeriods = collectPeriods(driverBusy, (r) => r.driverUserId);
      const choices: PairShift[] = shifts.map((shift) => {
        const candidates: CalendarPair[] = [];
        for (const link of eligible) {
          if (link.equipment.categoryId !== shift.categoryId) continue;
          if (
            equipmentPeriods
              .get(link.equipmentId)
              ?.some((period) => intervalsOverlap(period, shift)) ||
            driverPeriods
              .get(link.driverUserId)
              ?.some((period) => intervalsOverlap(period, shift))
          ) {
            continue;
          }
          candidates.push({
            equipmentId: link.equipmentId,
            driverUserId: link.driverUserId,
          });
        }
        return { ...shift, candidates };
      });
      return solveCalendarPairs(choices);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
