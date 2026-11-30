import { Prisma } from "../generated/client/index.js";
import type { DatabaseClient } from "./index.js";

const pageSize = 50;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const categorySelect = {
  id: true,
  nameRu: true,
  nameEn: true,
  active: true,
} satisfies Prisma.EquipmentCategorySelect;

const driverSelect = {
  userId: true,
  firstName: true,
  lastName: true,
  status: true,
  user: { select: { username: true } },
} satisfies Prisma.UserProfileSelect;

const equipmentSelect = {
  id: true,
  brand: true,
  model: true,
  registrationNumber: true,
  status: true,
  category: { select: categorySelect },
} satisfies Prisma.CompanyEquipmentSelect;

const membershipSelect = {
  driverUserId: true,
  joinedAt: true,
  endedAt: true,
  driver: { select: driverSelect },
} satisfies Prisma.CompanyDriverSelect;

const cardSelect = {
  ...membershipSelect,
  company: { select: { id: true, name: true, status: true } },
  assignments: {
    where: { endedAt: null },
    select: { equipment: { select: equipmentSelect } },
    orderBy: { equipmentId: "asc" },
  },
  rates: {
    select: { category: { select: categorySelect }, hourlyRate: true },
    orderBy: { categoryId: "asc" },
  },
} satisfies Prisma.CompanyDriverSelect;

function ownedCompany(ownerUserId: string): Prisma.CompanyWhereInput {
  return {
    ownerUserId,
    owner: { role: "COMPANY_OWNER", status: "ACTIVE" },
  };
}

function validOffset(offset: number) {
  return Number.isInteger(offset) && offset >= 0 && offset <= 10000;
}

function page<T>(items: T[]) {
  return {
    items: items.slice(0, pageSize),
    hasMore: items.length > pageSize,
  };
}

// Read models accept only trusted principal IDs, not client-supplied roles.
export async function listOwnedEquipment(
  database: DatabaseClient,
  ownerUserId: string,
  offset = 0,
  archived = false,
) {
  if (!validOffset(offset)) return { outcome: "invalid" as const };
  const company = await database.company.findFirst({
    where: ownedCompany(ownerUserId),
    select: {
      status: true,
      equipment: {
        where: { status: archived ? "ARCHIVED" : { not: "ARCHIVED" } },
        select: equipmentSelect,
        orderBy: [{ brand: "asc" }, { model: "asc" }, { id: "asc" }],
        skip: offset,
        take: pageSize + 1,
      },
    },
  });
  if (!company) return { outcome: "denied" as const };
  return {
    outcome: "found" as const,
    companyStatus: company.status,
    ...page(company.equipment),
  };
}

export async function listOwnedDrivers(
  database: DatabaseClient,
  ownerUserId: string,
  offset = 0,
  ended = false,
) {
  if (!validOffset(offset)) return { outcome: "invalid" as const };
  const company = await database.company.findFirst({
    where: ownedCompany(ownerUserId),
    select: {
      status: true,
      drivers: {
        where: { endedAt: ended ? { not: null } : null },
        select: membershipSelect,
        orderBy: [{ joinedAt: "desc" }, { driverUserId: "asc" }],
        skip: offset,
        take: pageSize + 1,
      },
    },
  });
  if (!company) return { outcome: "denied" as const };
  return {
    outcome: "found" as const,
    companyStatus: company.status,
    ...page(company.drivers),
  };
}

export async function readOwnedEquipment(
  database: DatabaseClient,
  ownerUserId: string,
  equipmentId: string,
  offset = 0,
) {
  if (!uuidPattern.test(equipmentId) || !validOffset(offset)) return null;
  return database.$transaction(
    async (tx) => {
      const equipment = await tx.companyEquipment.findFirst({
        where: { id: equipmentId, company: ownedCompany(ownerUserId) },
        select: {
          ...equipmentSelect,
          company: { select: { status: true } },
          assignments: {
            where: { endedAt: null, membership: { endedAt: null } },
            select: {
              membership: { select: membershipSelect },
            },
            orderBy: { driverUserId: "asc" },
            skip: offset,
            take: pageSize + 1,
          },
        },
      });
      if (!equipment) return null;
      const { company, assignments, ...details } = equipment;
      return {
        ...details,
        companyStatus: company.status,
        drivers: page(assignments.map(({ membership }) => membership)),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

type DriverCard = Prisma.CompanyDriverGetPayload<{ select: typeof cardSelect }>;

function formatDriverCard(card: DriverCard) {
  const { assignments, rates, ...membership } = card;
  const equipment = assignments.map((assignment) => assignment.equipment);
  const activeCategories = new Set(
    equipment
      .filter(
        (machine) => machine.status === "ACTIVE" && machine.category.active,
      )
      .map((machine) => machine.category.id),
  );
  const canWork =
    membership.endedAt === null &&
    membership.driver.status === "ACTIVE" &&
    membership.company.status === "ACTIVE";
  const formattedRates = rates.map(({ category, hourlyRate }) => ({
    category,
    hourlyRate: hourlyRate.toFixed(2),
  }));
  const eligibleCategories = canWork
    ? formattedRates
        .filter((rate) => activeCategories.has(rate.category.id))
        .map((rate) => rate.category)
    : [];
  return {
    ...membership,
    equipment,
    rates: formattedRates,
    eligibleCategories,
  };
}

export async function readOwnedDriver(
  database: DatabaseClient,
  ownerUserId: string,
  driverUserId: string,
) {
  return database.$transaction(
    async (tx) => {
      const card = await tx.companyDriver.findFirst({
        where: {
          driverUserId,
          driver: { role: "DRIVER" },
          company: ownedCompany(ownerUserId),
        },
        select: cardSelect,
      });
      return card ? formatDriverCard(card) : null;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

function activeDriverMembership(
  driverUserId: string,
): Prisma.CompanyDriverWhereInput {
  return {
    driverUserId,
    endedAt: null,
    driver: { role: "DRIVER", status: "ACTIVE" },
    company: {
      status: "ACTIVE",
      owner: { role: "COMPANY_OWNER", status: "ACTIVE" },
    },
  };
}

export async function listDriverCompanies(
  database: DatabaseClient,
  driverUserId: string,
  offset = 0,
) {
  if (!validOffset(offset)) return { outcome: "invalid" as const };
  const memberships = await database.companyDriver.findMany({
    where: activeDriverMembership(driverUserId),
    select: {
      company: { select: { id: true, name: true } },
      joinedAt: true,
    },
    orderBy: [{ joinedAt: "desc" }, { companyId: "asc" }],
    skip: offset,
    take: pageSize + 1,
  });
  return { outcome: "found" as const, ...page(memberships) };
}

export async function readDriverCompany(
  database: DatabaseClient,
  driverUserId: string,
  companyId: string,
) {
  if (!uuidPattern.test(companyId)) return null;
  return database.$transaction(
    async (tx) => {
      const card = await tx.companyDriver.findFirst({
        where: { ...activeDriverMembership(driverUserId), companyId },
        select: cardSelect,
      });
      return card ? formatDriverCard(card) : null;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

export async function listOwnedDriverInvitations(
  database: DatabaseClient,
  ownerUserId: string,
  offset = 0,
) {
  if (!validOffset(offset)) return { outcome: "invalid" as const };
  const company = await database.company.findFirst({
    where: ownedCompany(ownerUserId),
    select: {
      status: true,
      driverInvitations: {
        select: {
          id: true,
          createdAt: true,
          expiresAt: true,
          revokedAt: true,
          acceptedAt: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        skip: offset,
        take: pageSize + 1,
      },
    },
  });
  if (!company) return { outcome: "denied" as const };
  return {
    outcome: "found" as const,
    companyStatus: company.status,
    ...page(company.driverInvitations),
  };
}
