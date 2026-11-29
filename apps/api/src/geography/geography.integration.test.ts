import { randomUUID } from "node:crypto";
import { createDatabaseClient } from "@freight/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseApiConfig } from "../config/api-config.js";

describe("Geography database constraints", () => {
  let client: ReturnType<typeof createDatabaseClient>;
  const source = `test-${randomUUID()}`;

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
      await client.locality.deleteMany({ where: { source } });
      await client.region.deleteMany({ where: { source } });
    } finally {
      await client.$disconnect();
    }
  });

  it("preserves internal keys and links on updates and deactivation", async () => {
    const data = {
      countryCode: "RU",
      source,
      sourceId: randomUUID(),
      name: "Test region",
    };
    const region = await client.region.create({ data });
    const locality = await client.locality.create({
      data: {
        regionId: region.id,
        source,
        sourceId: randomUUID(),
        name: "Test locality",
      },
    });
    const updated = await client.region.upsert({
      where: {
        source_sourceId: { source, sourceId: data.sourceId },
      },
      create: data,
      update: { name: "Renamed region", active: false },
    });
    expect(updated.id).toBe(region.id);
    expect(updated.active).toBe(false);
    expect(updated.name).toBe("Renamed region");
    await expect(
      client.locality.findUniqueOrThrow({ where: { id: locality.id } }),
    ).resolves.toMatchObject({ regionId: region.id });
    await expect(
      client.region.create({ data }),
    ).rejects.toMatchObject({ code: "P2002" });
    await expect(
      client.region.delete({ where: { id: region.id } }),
    ).rejects.toMatchObject({ code: "P2003" });
  });

  it("rejects orphan localities", async () => {
    await expect(
      client.locality.create({
        data: {
          regionId: randomUUID(),
          source,
          sourceId: randomUUID(),
          name: "Orphan",
        },
      }),
    ).rejects.toMatchObject({ code: "P2003" });
  });

  it("does not allow duplicate locality identities", async () => {
    const region = await client.region.create({
      data: {
        countryCode: "RU",
        source,
        sourceId: randomUUID(),
        name: "Another test region",
      },
    });
    const data = {
      regionId: region.id,
      source,
      sourceId: randomUUID(),
      name: "Test locality",
    };
    await client.locality.create({ data });
    await expect(
      client.locality.create({ data }),
    ).rejects.toMatchObject({ code: "P2002" });
  });
});
