import { randomUUID } from "node:crypto";
import {
  createDatabaseClient,
  readOwnedCompany,
  updateOwnedCompany,
} from "@freight/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseApiConfig } from "../config/api-config.js";

describe("Company database foundation", () => {
  let client: ReturnType<typeof createDatabaseClient>;
  let otherClient: ReturnType<typeof createDatabaseClient>;
  const source = `test-${randomUUID()}`;
  const users: string[] = [];

  beforeAll(() => {
    const config = parseApiConfig({
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      DATABASE_URL: process.env.TEST_DATABASE_URL,
    });
    client = createDatabaseClient(config.DATABASE_URL);
    otherClient = createDatabaseClient(config.DATABASE_URL);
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
      await Promise.all([client.$disconnect(), otherClient.$disconnect()]);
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

  it("creates a company and all selected regions in the calling transaction", async () => {
    const ownerId = await createProfile("COMPANY_OWNER");
    const first = await client.region.create({
      data: { countryCode: "RU", source, sourceId: randomUUID(), name: "One" },
    });
    const second = await client.region.create({
      data: { countryCode: "RU", source, sourceId: randomUUID(), name: "Two" },
    });
    const [created] = await client.$queryRaw<{ id: string }[]>`
      SELECT create_registration_company(
        ${ownerId}, 'Registered company', ARRAY[${first.id}::uuid, ${second.id}::uuid]
      ) AS id
    `;
    expect(created?.id).toBeDefined();
    const company = await readOwnedCompany(client, ownerId);
    expect(company).toMatchObject({
      id: created?.id,
      name: "Registered company",
      status: "ACTIVE",
    });
    expect(company?.regions.map((region) => region.id).sort()).toEqual(
      [first.id, second.id].sort(),
    );
    await expect(client.$queryRaw`
      SELECT create_registration_company(
        ${ownerId}, 'Duplicate company', ARRAY[${first.id}::uuid]
      )
    `).rejects.toMatchObject({ code: "P2010", meta: { code: "23505" } });
    expect(
      await client.company.count({ where: { ownerUserId: ownerId } }),
    ).toBe(1);
  });

  it("rejects incomplete or unauthorized company creation without persisting changes", async () => {
    const ownerId = await createProfile("COMPANY_OWNER");
    const driverId = await createProfile("DRIVER");
    const region = await client.region.create({
      data: {
        countryCode: "RU",
        source,
        sourceId: randomUUID(),
        name: "Active",
      },
    });
    const inactive = await client.region.create({
      data: {
        countryCode: "RU",
        source,
        sourceId: randomUUID(),
        name: "Inactive",
        active: false,
      },
    });
    const foreign = await client.region.create({
      data: {
        countryCode: "BY",
        source,
        sourceId: randomUUID(),
        name: "Foreign",
      },
    });
    for (const id of [inactive.id, foreign.id, randomUUID()]) {
      await expect(client.$queryRaw`
        SELECT create_registration_company(
          ${ownerId}, 'Invalid company', ARRAY[${region.id}::uuid, ${id}::uuid]
        )
      `).rejects.toMatchObject({ code: "P2010", meta: { code: "23514" } });
    }
    await expect(client.$queryRaw`
      SELECT create_registration_company(
        ${ownerId}, 'Invalid company', ARRAY[]::uuid[]
      )
    `).rejects.toMatchObject({ code: "P2010", meta: { code: "23514" } });
    await expect(client.$queryRaw`
      SELECT create_registration_company(
        ${ownerId}, 'Invalid company', ARRAY[${region.id}::uuid, ${region.id}::uuid]
      )
    `).rejects.toMatchObject({ code: "P2010", meta: { code: "23514" } });
    await expect(client.$queryRaw`
      SELECT create_registration_company(
        ${driverId}, 'Invalid company', ARRAY[${region.id}::uuid]
      )
    `).rejects.toMatchObject({ code: "P2010", meta: { code: "23514" } });
    await expect(client.$queryRaw`
      SELECT create_registration_company(
        ${ownerId}, '   ', ARRAY[${region.id}::uuid]
      )
    `).rejects.toMatchObject({ code: "P2010", meta: { code: "23514" } });
    expect(await readOwnedCompany(client, ownerId)).toBeNull();
    expect(
      await client.company.count({ where: { ownerUserId: driverId } }),
    ).toBe(0);
  });

  it("rolls back profile, company and region links together on completion failure", async () => {
    const id = randomUUID();
    users.push(id);
    const region = await client.region.create({
      data: {
        countryCode: "RU",
        source,
        sourceId: randomUUID(),
        name: "Active",
      },
    });
    await expect(
      client.$transaction(async (tx) => {
        await tx.user.create({
          data: {
            id,
            name: "Synthetic Owner",
            email: `${id}@example.test`,
            emailVerified: true,
            profile: {
              create: {
                firstName: "Synthetic",
                lastName: "Owner",
                role: "COMPANY_OWNER",
                birthDate: new Date("1998-05-15T00:00:00.000Z"),
                companyName: "Test Company",
              },
            },
          },
        });
        await tx.$queryRaw`
          SELECT create_registration_company(
            ${id}, 'Test Company', ARRAY[${region.id}::uuid]
          )
        `;
        throw new Error("Synthetic completion failure");
      }),
    ).rejects.toThrow("Synthetic completion failure");
    expect(await client.user.findUnique({ where: { id } })).toBeNull();
    expect(await client.company.count({ where: { ownerUserId: id } })).toBe(0);
    expect(
      await client.companyRegion.count({ where: { regionId: region.id } }),
    ).toBe(0);
  });

  it("allows identical company names but not two companies per owner", async () => {
    const first = await createProfile("COMPANY_OWNER");
    const second = await createProfile("COMPANY_OWNER");
    const driver = await createProfile("DRIVER");
    const results = await Promise.allSettled([
      client.company.create({
        data: { ownerUserId: first, name: "Test Company" },
      }),
      client.company.create({
        data: { ownerUserId: first, name: "Test Company" },
      }),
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
    });
    await client.company.update({
      where: { id: company.id },
      data: { status: "BLOCKED" },
    });
    await client.region.updateMany({
      where: { source },
      data: { active: false },
    });
    const blocked = await readOwnedCompany(client, ownerUserId);
    expect(blocked).toMatchObject({
      id: company.id,
      status: "BLOCKED",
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

  it("updates only the owner's company and rejects invalid regions atomically", async () => {
    const ownerUserId = await createProfile("COMPANY_OWNER");
    const anotherOwner = await createProfile("COMPANY_OWNER");
    const driver = await createProfile("DRIVER");
    const company = await client.company.create({
      data: { ownerUserId, name: "Original" },
    });
    const another = await client.company.create({
      data: { ownerUserId: anotherOwner, name: "Another company" },
    });
    const createRegion = (name: string, active = true, countryCode = "RU") =>
      client.region.create({
        data: { source, sourceId: randomUUID(), countryCode, name, active },
      });
    const first = await createRegion("First");
    const second = await createRegion("Second");
    const inactive = await createRegion("Inactive", false);
    const foreign = await createRegion("Foreign", true, "BY");

    const initial = { name: "  New name  ", regionIds: [first.id, second.id] };
    expect(
      await updateOwnedCompany(client, ownerUserId, initial),
    ).toMatchObject({
      outcome: "saved",
      company: { id: company.id, name: "New name", status: "ACTIVE" },
    });
    const before = await readOwnedCompany(client, ownerUserId);
    expect(before?.regions.map((region) => region.id).sort()).toEqual(
      [first.id, second.id].sort(),
    );
    for (const regionIds of [
      [],
      [first.id, first.id.toUpperCase()],
      [first.id, inactive.id],
      [first.id, foreign.id],
      [randomUUID()],
      ["not-a-uuid"],
    ]) {
      expect(
        await updateOwnedCompany(client, ownerUserId, {
          name: "Must not change",
          regionIds,
        }),
      ).toEqual({ outcome: "invalid-regions" });
      expect(await readOwnedCompany(client, ownerUserId)).toEqual(before);
    }
    expect(
      await updateOwnedCompany(client, ownerUserId, {
        name: " ",
        regionIds: [first.id],
      }),
    ).toEqual({ outcome: "invalid-name" });
    expect(await updateOwnedCompany(client, driver, initial)).toEqual({
      outcome: "denied",
    });
    expect(await readOwnedCompany(client, anotherOwner)).toMatchObject({
      id: another.id,
      name: "Another company",
      regions: [],
    });

    await client.company.update({
      where: { id: company.id },
      data: { status: "BLOCKED" },
    });
    expect(await updateOwnedCompany(client, ownerUserId, initial)).toEqual({
      outcome: "blocked",
    });
    expect(await readOwnedCompany(client, ownerUserId)).toEqual({
      ...before,
      status: "BLOCKED",
    });
    await client.userProfile.update({
      where: { userId: ownerUserId },
      data: { status: "DEACTIVATED" },
    });
    expect(await updateOwnedCompany(client, ownerUserId, initial)).toEqual({
      outcome: "denied",
    });
  });

  it("serializes complete settings replacements from independent clients", async () => {
    const ownerUserId = await createProfile("COMPANY_OWNER");
    const company = await client.company.create({
      data: { ownerUserId, name: "Original" },
    });
    const first = await client.region.create({
      data: { source, sourceId: randomUUID(), countryCode: "RU", name: "One" },
    });
    const second = await client.region.create({
      data: { source, sourceId: randomUUID(), countryCode: "RU", name: "Two" },
    });
    const edits = [
      { name: "First edit", regionIds: [first.id] },
      { name: "Second edit", regionIds: [second.id] },
    ];
    const results = await Promise.all([
      updateOwnedCompany(client, ownerUserId, {
        name: "First edit",
        regionIds: [first.id],
      }),
      updateOwnedCompany(otherClient, ownerUserId, {
        name: "Second edit",
        regionIds: [second.id],
      }),
    ]);
    expect(results.map((result) => result.outcome)).toEqual(["saved", "saved"]);
    const final = await readOwnedCompany(client, ownerUserId);
    const expected = edits.find((edit) => edit.name === final?.name);
    expect(expected).toBeDefined();
    expect(final?.id).toBe(company.id);
    expect(final?.regions.map((region) => region.id)).toEqual(
      expected?.regionIds,
    );
    expect(
      await client.companyRegion.count({ where: { companyId: company.id } }),
    ).toBe(1);
  });
});
