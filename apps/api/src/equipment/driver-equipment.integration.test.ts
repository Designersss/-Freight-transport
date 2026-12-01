import { randomUUID } from "node:crypto";
import {
  acceptDriverInvitation,
  assignCompanyDriver,
  createCompanyEquipment,
  createDatabaseClient,
  createDriverInvitation,
  endCompanyDriverMembership,
  listDriverCompanies,
  listOwnedDriverInvitations,
  listOwnedDrivers,
  listOwnedEquipment,
  readDriverCompany,
  readOwnedDriver,
  readOwnedEquipment,
  revokeDriverInvitation,
  setCompanyEquipmentStatus,
  setDriverCategoryRate,
  updateCompanyEquipment,
} from "@freight/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseApiConfig } from "../config/api-config.js";

describe("Driver and equipment database foundation", () => {
  let client: ReturnType<typeof createDatabaseClient>;
  const users: string[] = [];
  const prefix = randomUUID();

  beforeAll(() => {
    const config = parseApiConfig({
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      DATABASE_URL: process.env.TEST_DATABASE_URL,
    });
    client = createDatabaseClient(config.DATABASE_URL);
  });

  afterAll(async () => {
    if (!client) return;
    try {
      const company = { ownerUserId: { in: users } };
      await client.equipmentDriver.deleteMany({
        where: { equipment: { company } },
      });
      await client.driverInvitation.deleteMany({ where: { company } });
      await client.driverCategoryRate.deleteMany({
        where: { membership: { company } },
      });
      await client.companyDriver.deleteMany({ where: { company } });
      await client.companyEquipment.deleteMany({ where: { company } });
      await client.company.deleteMany({ where: company });
      await client.equipmentCategory.deleteMany({
        where: { nameRu: { startsWith: prefix } },
      });
      await client.userProfile.deleteMany({ where: { userId: { in: users } } });
      await client.user.deleteMany({ where: { id: { in: users } } });
    } finally {
      await client.$disconnect();
    }
  });

  async function createProfile(role: "COMPANY_OWNER" | "DRIVER") {
    const id = randomUUID();
    users.push(id);
    await client.user.create({
      data: {
        id,
        name: "Synthetic User",
        email: `${id}@example.test`,
        emailVerified: true,
        profile: {
          create: {
            firstName: "Synthetic",
            lastName: "User",
            role,
            birthDate: new Date("1998-05-15T00:00:00.000Z"),
          },
        },
      },
    });
    return id;
  }

  it("isolates memberships and assignments by company and preserves links on archive", async () => {
    const firstOwner = await createProfile("COMPANY_OWNER");
    const secondOwner = await createProfile("COMPANY_OWNER");
    const driverUserId = await createProfile("DRIVER");
    const otherDriver = await createProfile("DRIVER");
    const first = await client.company.create({
      data: { ownerUserId: firstOwner, name: "First company" },
    });
    const second = await client.company.create({
      data: { ownerUserId: secondOwner, name: "Second company" },
    });
    const category = await client.equipmentCategory.create({
      data: { nameRu: `${prefix} Техника`, nameEn: `${prefix} Equipment` },
    });
    const firstLink = { companyId: first.id, driverUserId };
    const secondLink = { companyId: second.id, driverUserId };
    const results = await Promise.allSettled([
      client.companyDriver.create({ data: firstLink }),
      client.companyDriver.create({ data: firstLink }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    await client.companyDriver.create({ data: secondLink });
    await client.companyDriver.create({
      data: { companyId: first.id, driverUserId: otherDriver },
    });
    expect(await client.companyDriver.count({ where: { driverUserId } })).toBe(
      2,
    );

    const data = {
      categoryId: category.id,
      brand: "Test",
      model: "Machine",
      registrationNumber: "A 123 / test",
    };
    const machine = await client.companyEquipment.create({
      data: { ...data, companyId: first.id },
    });
    const secondMachine = await client.companyEquipment.create({
      data: { ...data, companyId: second.id },
    });
    await client.driverCategoryRate.create({
      data: { ...firstLink, categoryId: category.id, hourlyRate: "125.50" },
    });
    await expect(
      client.driverCategoryRate.create({
        data: { ...secondLink, categoryId: category.id, hourlyRate: "-1" },
      }),
    ).rejects.toThrow();
    await expect(
      client.driverCategoryRate.create({
        data: {
          companyId: second.id,
          driverUserId: otherDriver,
          categoryId: category.id,
          hourlyRate: "100",
        },
      }),
    ).rejects.toMatchObject({ code: "P2003" });
    const assignment = { ...firstLink, equipmentId: machine.id };
    await client.equipmentDriver.create({ data: assignment });
    await client.equipmentDriver.create({
      data: { ...assignment, driverUserId: otherDriver },
    });
    await expect(
      client.equipmentDriver.create({ data: assignment }),
    ).rejects.toMatchObject({ code: "P2002" });
    await expect(
      client.equipmentDriver.create({
        data: { ...firstLink, equipmentId: secondMachine.id },
      }),
    ).rejects.toMatchObject({ code: "P2003" });
    await expect(
      client.equipmentDriver.create({
        data: { ...secondLink, equipmentId: machine.id },
      }),
    ).rejects.toMatchObject({ code: "P2003" });
    await expect(
      client.equipmentDriver.create({
        data: {
          companyId: second.id,
          driverUserId: otherDriver,
          equipmentId: secondMachine.id,
        },
      }),
    ).rejects.toMatchObject({ code: "P2003" });

    await client.companyEquipment.update({
      where: { id: machine.id },
      data: { status: "ARCHIVED" },
    });
    await client.companyDriver.update({
      where: { companyId_driverUserId: firstLink },
      data: { endedAt: new Date() },
    });
    expect(
      await client.equipmentDriver.count({
        where: { companyId: first.id, equipmentId: machine.id },
      }),
    ).toBe(2);
    expect(
      await client.companyDriver.findUnique({
        where: { companyId_driverUserId: secondLink },
      }),
    ).toMatchObject({ endedAt: null });
    await expect(
      client.companyEquipment.delete({ where: { id: machine.id } }),
    ).rejects.toMatchObject({ code: "P2003" });
  });

  it("accepts an invitation once and rejects revoked or foreign invitations", async () => {
    const owner = await createProfile("COMPANY_OWNER");
    const foreign = await createProfile("COMPANY_OWNER");
    const first = await createProfile("DRIVER");
    const second = await createProfile("DRIVER");
    const company = await client.company.create({
      data: { ownerUserId: owner, name: "Invite company" },
    });
    await client.company.create({
      data: { ownerUserId: foreign, name: "Foreign company" },
    });
    const created = await createDriverInvitation(client, owner);
    if (created.outcome !== "created") throw new Error("Invitation failed");
    const invitations = await listOwnedDriverInvitations(client, owner);
    expect(invitations).toMatchObject({
      outcome: "found",
      items: [{ id: created.invitation.id }],
    });
    expect(JSON.stringify(invitations)).not.toContain("tokenHash");
    expect(JSON.stringify(invitations)).not.toContain(created.token);
    expect(await createDriverInvitation(client, first)).toEqual({
      outcome: "denied",
    });
    expect(
      await revokeDriverInvitation(client, foreign, created.invitation.id),
    ).toEqual({ outcome: "not-found" });
    expect(
      await acceptDriverInvitation(client, foreign, created.token),
    ).toEqual({ outcome: "denied" });
    expect(await acceptDriverInvitation(client, owner, created.token)).toEqual({
      outcome: "denied",
    });
    const results = await Promise.all([
      acceptDriverInvitation(client, first, created.token),
      acceptDriverInvitation(client, second, created.token),
    ]);
    expect(results.map((result) => result.outcome).sort()).toEqual([
      "invalid",
      "joined",
    ]);
    const count = await client.companyDriver.count({
      where: { companyId: company.id },
    });
    expect(count).toBe(1);

    const revoked = await createDriverInvitation(client, owner);
    if (revoked.outcome !== "created") throw new Error("Invitation failed");
    expect(
      await revokeDriverInvitation(client, owner, revoked.invitation.id),
    ).toEqual({ outcome: "revoked" });
    expect(await acceptDriverInvitation(client, first, revoked.token)).toEqual({
      outcome: "invalid",
    });
  });

  it("scopes fleet mutations to the owner and ends assignments with membership", async () => {
    const owner = await createProfile("COMPANY_OWNER");
    const foreign = await createProfile("COMPANY_OWNER");
    const driver = await createProfile("DRIVER");
    const company = await client.company.create({
      data: { ownerUserId: owner, name: "Managed fleet" },
    });
    await client.company.create({
      data: { ownerUserId: foreign, name: "Other fleet" },
    });
    await client.companyDriver.create({
      data: { companyId: company.id, driverUserId: driver },
    });
    const category = await client.equipmentCategory.create({
      data: { nameRu: `${prefix} Машина`, nameEn: `${prefix} Machine` },
    });
    const details = {
      brand: "Test",
      model: "Machine",
      registrationNumber: "Free text / 123",
    };
    const created = await createCompanyEquipment(client, owner, {
      ...details,
      categoryId: category.id,
    });
    if (created.outcome !== "saved") throw new Error("Equipment failed");
    const id = created.equipment.id;
    const duplicate = await createCompanyEquipment(client, owner, {
      ...details,
      categoryId: category.id,
    });
    expect(duplicate.outcome).toBe("saved");
    if (duplicate.outcome !== "saved") throw new Error("Duplicate failed");
    expect(duplicate.equipment.id).not.toBe(id);
    expect(duplicate.equipment.registrationNumber).toBe(
      details.registrationNumber,
    );
    const invalid = await createCompanyEquipment(client, owner, {
      ...details,
      categoryId: category.id,
      registrationNumber: "   ",
    });
    expect(invalid.outcome).toBe("invalid");
    await expect(
      client.companyEquipment.create({
        data: {
          ...details,
          categoryId: category.id,
          companyId: company.id,
          registrationNumber: "   ",
        },
      }),
    ).rejects.toThrow();
    const foreignUpdate = await updateCompanyEquipment(
      client,
      foreign,
      id,
      details,
    );
    expect(foreignUpdate.outcome).toBe("not-found");
    const assigned = await assignCompanyDriver(client, owner, driver, id);
    expect(assigned.outcome).toBe("saved");

    const ownFleet = await listOwnedEquipment(client, owner);
    expect(ownFleet.outcome).toBe("found");
    if (ownFleet.outcome !== "found") throw new Error("Fleet read failed");
    expect(ownFleet.items.map((item) => item.id).sort()).toEqual(
      [id, duplicate.equipment.id].sort(),
    );
    const foreignFleet = await listOwnedEquipment(client, foreign);
    expect(foreignFleet).toMatchObject({ outcome: "found", items: [] });
    const ownDrivers = await listOwnedDrivers(client, owner);
    expect(ownDrivers).toMatchObject({
      outcome: "found",
      items: [{ driverUserId: driver }],
    });
    const deniedFleet = await listOwnedEquipment(client, driver);
    expect(deniedFleet.outcome).toBe("denied");
    const foreignEquipment = await readOwnedEquipment(client, foreign, id);
    expect(foreignEquipment).toBeNull();
    const foreignDriver = await readOwnedDriver(client, foreign, driver);
    expect(foreignDriver).toBeNull();
    const noRate = await readOwnedDriver(client, owner, driver);
    expect(noRate?.eligibleCategories).toEqual([]);
    const wrongRate = await setDriverCategoryRate(
      client,
      foreign,
      driver,
      category.id,
      "125.50",
    );
    expect(wrongRate.outcome).toBe("not-found");
    const rate = await setDriverCategoryRate(
      client,
      owner,
      driver,
      category.id,
      "125.50",
    );
    expect(rate).toEqual({ outcome: "saved", hourlyRate: "125.50" });
    const withRate = await readOwnedDriver(client, owner, driver);
    expect(withRate?.eligibleCategories).toMatchObject([{ id: category.id }]);
    const memberships = await listDriverCompanies(client, driver);
    expect(memberships).toMatchObject({
      outcome: "found",
      items: [{ company: { id: company.id } }],
    });
    const selfCard = await readDriverCompany(client, driver, company.id);
    expect(selfCard?.rates).toMatchObject([{ hourlyRate: "125.50" }]);
    const unauthorizedCard = await readDriverCompany(
      client,
      foreign,
      company.id,
    );
    expect(unauthorizedCard).toBeNull();

    await setCompanyEquipmentStatus(client, owner, id, "MAINTENANCE");
    const maintenance = await readOwnedDriver(client, owner, driver);
    expect(maintenance?.eligibleCategories).toEqual([]);
    expect(maintenance?.equipment).toMatchObject([{ id }]);
    await setCompanyEquipmentStatus(client, owner, id, "ACTIVE");
    await client.equipmentCategory.update({
      where: { id: category.id },
      data: { active: false },
    });
    const disabled = await readOwnedDriver(client, owner, driver);
    expect(disabled?.eligibleCategories).toEqual([]);
    await client.equipmentCategory.update({
      where: { id: category.id },
      data: { active: true },
    });
    // Archiving one of two assigned machines must end only that link.
    const duplicateId = duplicate.equipment.id;
    expect(
      (await assignCompanyDriver(client, owner, driver, duplicateId)).outcome,
    ).toBe("saved");
    expect(
      (await setCompanyEquipmentStatus(client, owner, duplicateId, "ARCHIVED"))
        .outcome,
    ).toBe("saved");
    const archivedLink = await client.equipmentDriver.findUniqueOrThrow({
      where: {
        companyId_driverUserId_equipmentId: {
          companyId: company.id,
          driverUserId: driver,
          equipmentId: duplicateId,
        },
      },
    });
    expect(archivedLink.endedAt).not.toBeNull();
    const afterArchive = await readOwnedDriver(client, owner, driver);
    expect(afterArchive?.equipment.map((item) => item.id)).toEqual([id]);
    expect(afterArchive?.eligibleCategories).toMatchObject([
      { id: category.id },
    ]);

    // Blocking a company preserves its owner-visible records, but removes
    // driver access and prevents writes.
    await client.company.update({
      where: { id: company.id },
      data: { status: "BLOCKED" },
    });
    expect(await listOwnedEquipment(client, owner)).toMatchObject({
      outcome: "found",
      companyStatus: "BLOCKED",
    });
    expect(await readDriverCompany(client, driver, company.id)).toBeNull();
    expect(
      (await readOwnedDriver(client, owner, driver))?.eligibleCategories,
    ).toEqual([]);
    expect(
      (await setDriverCategoryRate(client, owner, driver, category.id, "200"))
        .outcome,
    ).toBe("denied");
    expect((await createDriverInvitation(client, owner)).outcome).toBe(
      "denied",
    );
    await client.company.update({
      where: { id: company.id },
      data: { status: "ACTIVE" },
    });

    await client.userProfile.update({
      where: { userId: driver },
      data: { status: "DEACTIVATED" },
    });
    expect(await readDriverCompany(client, driver, company.id)).toBeNull();
    expect(
      (await readOwnedDriver(client, owner, driver))?.eligibleCategories,
    ).toEqual([]);
    expect(
      (await assignCompanyDriver(client, owner, driver, id)).outcome,
    ).toBe("denied");
    await client.userProfile.update({
      where: { userId: driver },
      data: { status: "ACTIVE" },
    });

    const excessivePrecision = await setDriverCategoryRate(
      client,
      owner,
      driver,
      category.id,
      "125.501",
    );
    expect(excessivePrecision.outcome).toBe("invalid");
    const ended = await endCompanyDriverMembership(client, owner, driver);
    expect(ended.outcome).toBe("saved");
    const endedCard = await readOwnedDriver(client, owner, driver);
    expect(endedCard?.eligibleCategories).toEqual([]);
    const endedSelf = await readDriverCompany(client, driver, company.id);
    expect(endedSelf).toBeNull();
    const link = await client.equipmentDriver.findUniqueOrThrow({
      where: {
        companyId_driverUserId_equipmentId: {
          companyId: company.id,
          driverUserId: driver,
          equipmentId: id,
        },
      },
    });
    expect(link.endedAt).not.toBeNull();
    const afterEnd = await assignCompanyDriver(client, owner, driver, id);
    expect(afterEnd.outcome).toBe("not-found");
    const archived = await setCompanyEquipmentStatus(
      client,
      owner,
      id,
      "ARCHIVED",
    );
    expect(archived.outcome).toBe("saved");
    const restore = await setCompanyEquipmentStatus(
      client,
      owner,
      id,
      "ACTIVE",
    );
    expect(restore.outcome).toBe("archived");
  });
});
