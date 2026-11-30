import { randomUUID } from "node:crypto";
import { createDatabaseClient } from "@freight/database";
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
    expect(
      await client.companyDriver.count({ where: { driverUserId } }),
    ).toBe(2);

    const data = { categoryId: category.id, brand: "Test", model: "Machine" };
    const machine = await client.companyEquipment.create({
      data: { ...data, companyId: first.id },
    });
    const secondMachine = await client.companyEquipment.create({
      data: { ...data, companyId: second.id },
    });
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
});
