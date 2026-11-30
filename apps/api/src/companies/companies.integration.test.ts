import { randomUUID } from "node:crypto";
import { createDatabaseClient, readOwnedCompany } from "@freight/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseApiConfig } from "../config/api-config.js";

describe("Company database foundation", () => {
  let client: ReturnType<typeof createDatabaseClient>;
  const source = `test-${randomUUID()}`;
  const users: string[] = [];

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
      await client.companyRegion.deleteMany({
        where: { company: { ownerUserId: { in: users } } },
      });
      await client.company.deleteMany({
        where: { ownerUserId: { in: users } },
      });
      await client.region.deleteMany({ where: { source } });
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
        name: "Synthetic Owner",
        email: `${id}@example.test`,
        emailVerified: true,
        profile: {
          create: {
            firstName: "Synthetic",
            lastName: "Owner",
            role,
            birthDate: new Date("1998-05-15T00:00:00.000Z"),
            companyName: role === "COMPANY_OWNER" ? "Test Company" : null,
          },
        },
      },
    });
    return id;
  }

  it("allows identical company names but not two companies per owner", async () => {
    const first = await createProfile("COMPANY_OWNER");
    const second = await createProfile("COMPANY_OWNER");
    const driver = await createProfile("DRIVER");
    const results = await Promise.allSettled([
      client.company.create({ data: { ownerUserId: first, name: "Test Company" } }),
      client.company.create({ data: { ownerUserId: first, name: "Test Company" } }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    const other = await client.company.create({
      data: { ownerUserId: second, name: "Test Company" },
    });
    const owned = await readOwnedCompany(client, first);
    expect(owned).toMatchObject({
      name: "Test Company",
      status: "ACTIVE",
      regions: [],
      requiresSetup: true,
    });
    expect(owned?.id).not.toBe(other.id);
    expect((await readOwnedCompany(client, second))?.id).toBe(other.id);
    expect(await readOwnedCompany(client, driver)).toBeNull();
    await expect(
      client.company.create({
        data: { ownerUserId: randomUUID(), name: "Orphan" },
      }),
    ).rejects.toMatchObject({ code: "P2003" });
  });

  it("preserves regions and identity when a company or region is blocked", async () => {
    const ownerUserId = await createProfile("COMPANY_OWNER");
    const company = await client.company.create({
      data: { ownerUserId, name: "Test Company" },
    });
    const regions = await Promise.all(
      ["First", "Second"].map((name) =>
        client.region.create({
          data: { countryCode: "RU", source, sourceId: randomUUID(), name },
        }),
      ),
    );
    await client.companyRegion.createMany({
      data: regions.map(({ id }) => ({ companyId: company.id, regionId: id })),
    });
    const first = regions[0];
    if (!first) throw new Error("Missing test region");
    await expect(
      client.companyRegion.create({
        data: { companyId: company.id, regionId: first.id },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
    await expect(
      client.companyRegion.create({
        data: { companyId: company.id, regionId: randomUUID() },
      }),
    ).rejects.toMatchObject({ code: "P2003" });
    expect(await readOwnedCompany(client, ownerUserId)).toMatchObject({
      id: company.id,
      status: "ACTIVE",
      requiresSetup: false,
    });
    await client.company.update({
      where: { id: company.id },
      data: { status: "BLOCKED" },
    });
    await client.region.updateMany({ where: { source }, data: { active: false } });
    const blocked = await readOwnedCompany(client, ownerUserId);
    expect(blocked).toMatchObject({
      id: company.id,
      status: "BLOCKED",
      requiresSetup: true,
    });
    expect(blocked?.regions).toHaveLength(2);
    await expect(
      client.region.delete({ where: { id: first.id } }),
    ).rejects.toMatchObject({ code: "P2003" });
    await expect(
      client.userProfile.delete({ where: { userId: ownerUserId } }),
    ).rejects.toMatchObject({ code: "P2003" });
    await client.userProfile.update({
      where: { userId: ownerUserId },
      data: { status: "DEACTIVATED" },
    });
    expect(await readOwnedCompany(client, ownerUserId)).toBeNull();
    expect(await client.company.count({ where: { ownerUserId } })).toBe(1);
  });
});
