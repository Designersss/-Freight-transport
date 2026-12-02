import { lockActiveCategory, lockOwnedCompany } from "./company-access.js";
import type { DatabaseClient, DatabaseTransaction } from "./index.js";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface EquipmentDetails {
  brand: string;
  model: string;
  registrationNumber: string;
}

function cleanField(value: string, limit: number) {
  const trimmed = value.trim();
  return trimmed && trimmed.length <= limit && !/\p{Cc}/u.test(value)
    ? trimmed
    : null;
}

function cleanDetails(input: EquipmentDetails) {
  const brand = cleanField(input.brand, 120);
  const model = cleanField(input.model, 120);
  const registrationNumber = cleanField(input.registrationNumber, 40);
  if (!brand || !model || !registrationNumber) {
    return null;
  }
  return { brand, model, registrationNumber };
}

export async function createCompanyEquipment(
  database: DatabaseClient,
  ownerUserId: string,
  input: EquipmentDetails & { categoryId: string },
) {
  const details = cleanDetails(input);
  if (!details || !uuidPattern.test(input.categoryId)) {
    return { outcome: "invalid" as const };
  }
  return database.$transaction(async (tx) => {
    const company = await lockOwnedCompany(tx, ownerUserId);
    if (!company) return { outcome: "denied" as const };
    const category = await lockActiveCategory(tx, input.categoryId);
    if (!category) return { outcome: "invalid-category" as const };
    const equipment = await tx.companyEquipment.create({
      data: { ...details, companyId: company.id, categoryId: category.id },
    });
    return { outcome: "saved" as const, equipment };
  });
}

// Keep category identity unchanged until historical work rules are defined.
export async function updateCompanyEquipment(
  database: DatabaseClient,
  ownerUserId: string,
  equipmentId: string,
  input: EquipmentDetails,
) {
  const details = cleanDetails(input);
  if (!details || !uuidPattern.test(equipmentId)) {
    return { outcome: "invalid" as const };
  }
  return database.$transaction(async (tx) => {
    const company = await lockOwnedCompany(tx, ownerUserId);
    if (!company) return { outcome: "denied" as const };
    const updated = await tx.companyEquipment.updateMany({
      where: {
        id: equipmentId,
        companyId: company.id,
        status: { not: "ARCHIVED" },
      },
      data: details,
    });
    return updated.count === 1
      ? { outcome: "saved" as const }
      : { outcome: "not-found" as const };
  });
}

export async function setCompanyEquipmentStatus(
  database: DatabaseClient,
  ownerUserId: string,
  equipmentId: string,
  status: "ACTIVE" | "MAINTENANCE" | "ARCHIVED",
) {
  if (
    !uuidPattern.test(equipmentId) ||
    !["ACTIVE", "MAINTENANCE", "ARCHIVED"].includes(status)
  ) {
    return { outcome: "invalid" as const };
  }
  return database.$transaction(async (tx) => {
    const company = await lockOwnedCompany(tx, ownerUserId);
    if (!company) return { outcome: "denied" as const };
    const equipment = await tx.companyEquipment.findFirst({
      where: { id: equipmentId, companyId: company.id },
    });
    if (!equipment) return { outcome: "not-found" as const };
    if (equipment.status === "ARCHIVED") {
      return status === "ARCHIVED"
        ? { outcome: "saved" as const }
        : { outcome: "archived" as const };
    }
    if (
      status === "ACTIVE" &&
      !(await lockActiveCategory(tx, equipment.categoryId))
    ) {
      return { outcome: "invalid-category" as const };
    }
    if (status === "ARCHIVED") {
      const maintenance = await tx.equipmentMaintenance.findFirst({
        where: {
          companyId: company.id,
          equipmentId,
          status: { in: ["PLANNED", "IN_PROGRESS"] },
        },
        select: { id: true },
      });
      if (maintenance) return { outcome: "conflict" as const };
    }
    if (status !== "ACTIVE" && status !== equipment.status) {
      const occupied = await tx.equipmentOccupancy.findFirst({
        where: {
          companyId: company.id,
          equipmentId,
          releasedAt: null,
          endAt: { gt: new Date() },
          ...(status === "MAINTENANCE" ? { kind: "BOOKING" as const } : {}),
        },
        select: { id: true },
      });
      if (occupied) return { outcome: "conflict" as const };
    }
    await tx.companyEquipment.update({
      where: { id: equipment.id },
      data: { status },
    });
    if (status === "ARCHIVED") {
      await tx.equipmentDriver.updateMany({
        where: {
          companyId: company.id,
          equipmentId: equipment.id,
          endedAt: null,
        },
        data: { endedAt: new Date() },
      });
    }
    return { outcome: "saved" as const };
  });
}

export async function assignCompanyDriver(
  database: DatabaseClient,
  ownerUserId: string,
  driverUserId: string,
  equipmentId: string,
) {
  if (!uuidPattern.test(equipmentId)) return { outcome: "invalid" as const };
  return database.$transaction(async (tx) => {
    const company = await lockOwnedCompany(tx, ownerUserId, driverUserId);
    if (!company) return { outcome: "denied" as const };
    const membership = await tx.companyDriver.findFirst({
      where: { companyId: company.id, driverUserId, endedAt: null },
    });
    const equipment = await tx.companyEquipment.findFirst({
      where: { id: equipmentId, companyId: company.id, status: "ACTIVE" },
    });
    if (!membership || !equipment) return { outcome: "not-found" as const };
    if (!(await lockActiveCategory(tx, equipment.categoryId))) {
      return { outcome: "invalid-category" as const };
    }
    const key = {
      companyId: company.id,
      driverUserId,
      equipmentId: equipment.id,
    };
    const existing = await tx.equipmentDriver.findUnique({
      where: { companyId_driverUserId_equipmentId: key },
    });
    if (!existing) {
      await tx.equipmentDriver.create({ data: key });
    } else if (existing.endedAt) {
      await tx.equipmentDriver.update({
        where: { companyId_driverUserId_equipmentId: key },
        data: { assignedAt: new Date(), endedAt: null },
      });
    }
    return { outcome: "saved" as const };
  });
}

async function hasUpcomingDriverBooking(
  tx: DatabaseTransaction,
  companyId: string,
  driverUserId: string,
) {
  const booking = await tx.driverBooking.findFirst({
    where: {
      companyId,
      driverUserId,
      releasedAt: null,
      endAt: { gt: new Date() },
    },
    select: { id: true },
  });
  return booking !== null;
}

export async function unassignCompanyDriver(
  database: DatabaseClient,
  ownerUserId: string,
  driverUserId: string,
  equipmentId: string,
) {
  if (!uuidPattern.test(equipmentId)) return { outcome: "invalid" as const };
  return database.$transaction(async (tx) => {
    const company = await lockOwnedCompany(tx, ownerUserId);
    if (!company) return { outcome: "denied" as const };
    const assignment = await tx.equipmentDriver.findFirst({
      where: {
        companyId: company.id,
        driverUserId,
        equipmentId,
        endedAt: null,
      },
      select: { equipmentId: true },
    });
    if (!assignment) return { outcome: "not-found" as const };
    // Until RD-10 links a booking to a specific assignment, do not remove
    // an active link if the driver has upcoming bookings in this company.
    if (await hasUpcomingDriverBooking(tx, company.id, driverUserId)) {
      return { outcome: "conflict" as const };
    }
    const result = await tx.equipmentDriver.updateMany({
      where: {
        companyId: company.id,
        driverUserId,
        equipmentId,
        endedAt: null,
      },
      data: { endedAt: new Date() },
    });
    return result.count === 1
      ? { outcome: "saved" as const }
      : { outcome: "not-found" as const };
  });
}

export async function endCompanyDriverMembership(
  database: DatabaseClient,
  ownerUserId: string,
  driverUserId: string,
) {
  return database.$transaction(async (tx) => {
    const company = await lockOwnedCompany(tx, ownerUserId);
    if (!company) return { outcome: "denied" as const };
    const membership = await tx.companyDriver.findFirst({
      where: { companyId: company.id, driverUserId, endedAt: null },
      select: { driverUserId: true },
    });
    if (!membership) return { outcome: "not-found" as const };
    if (await hasUpcomingDriverBooking(tx, company.id, driverUserId)) {
      return { outcome: "conflict" as const };
    }
    const endedAt = new Date();
    const result = await tx.companyDriver.updateMany({
      where: { companyId: company.id, driverUserId, endedAt: null },
      data: { endedAt },
    });
    if (result.count !== 1) return { outcome: "not-found" as const };
    await tx.equipmentDriver.updateMany({
      where: { companyId: company.id, driverUserId, endedAt: null },
      data: { endedAt },
    });
    return { outcome: "saved" as const };
  });
}

export async function setDriverCategoryRate(
  database: DatabaseClient,
  ownerUserId: string,
  driverUserId: string,
  categoryId: string,
  hourlyRate: string,
) {
  // Reject excess precision before PostgreSQL can round the amount.
  if (
    !uuidPattern.test(categoryId) ||
    !/^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?$/.test(hourlyRate) ||
    !/[1-9]/.test(hourlyRate)
  ) {
    return { outcome: "invalid" as const };
  }
  return database.$transaction(async (tx) => {
    const company = await lockOwnedCompany(tx, ownerUserId, driverUserId);
    if (!company) return { outcome: "denied" as const };
    const membership = await tx.companyDriver.findFirst({
      where: { companyId: company.id, driverUserId, endedAt: null },
    });
    if (!membership) return { outcome: "not-found" as const };
    const category = await lockActiveCategory(tx, categoryId);
    if (!category) return { outcome: "invalid-category" as const };
    const key = {
      companyId: company.id,
      driverUserId,
      categoryId: category.id,
    };
    const rate = await tx.driverCategoryRate.upsert({
      where: { companyId_driverUserId_categoryId: key },
      create: { ...key, hourlyRate },
      update: { hourlyRate },
    });
    return {
      outcome: "saved" as const,
      hourlyRate: rate.hourlyRate.toFixed(2),
    };
  });
}
