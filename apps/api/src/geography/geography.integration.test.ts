import { randomUUID } from "node:crypto";
import {
  createDatabaseClient,
  searchActiveLocalities,
  searchActiveRegions,
} from "@freight/database";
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

  it("loads the committed GeoNames seed through database migrations", async () => {
    const where = { source: "geonames" };
    expect(await client.region.count({ where })).toBe(83);
    expect(await client.locality.count({ where })).toBe(188925);
    const region = await client.region.findUniqueOrThrow({
      where: { source_sourceId: { source: "geonames", sourceId: "500059" } },
    });
    expect(region.name).toBe("Рязанская область");
    const locality = await client.locality.findUniqueOrThrow({
      where: { source_sourceId: { source: "geonames", sourceId: "500096" } },
    });
    expect(locality.regionId).toBe(region.id);
    expect(locality.name).toBe("Рязань");
    const regions = await searchActiveRegions(client, "рязанская");
    expect(regions.items).toContainEqual({
      id: region.id,
      name: region.name,
      countryCode: "RU",
    });
    const cities = await searchActiveLocalities(client, region.id, "рязань");
    expect(cities.items).toContainEqual({
      id: locality.id,
      name: locality.name,
      regionId: region.id,
    });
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
    await expect(client.region.create({ data })).rejects.toMatchObject({
      code: "P2002",
    });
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
    await expect(client.locality.create({ data })).rejects.toMatchObject({
      code: "P2002",
    });
  });

  it("searches only active regions and treats wildcards literally", async () => {
    const prefix = randomUUID();
    const createRegion = (name: string, active = true, countryCode = "RU") =>
      client.region.create({
        data: { source, sourceId: randomUUID(), countryCode, name, active },
      });
    const wanted = await createRegion(`${prefix} Рязань_`);
    await createRegion(`${prefix} РязаньX`);
    await createRegion(`${prefix} Рязань_`, false);
    await createRegion(`${prefix} Рязань_`, true, "BY");

    const result = await searchActiveRegions(client, `${prefix} рязань_`);
    expect(result).toEqual({
      items: [{ id: wanted.id, name: wanted.name, countryCode: "RU" }],
      hasMore: false,
    });
    await expect(searchActiveRegions(client, "x".repeat(101))).rejects.toThrow(
      "Invalid geography search",
    );
    await expect(searchActiveRegions(client, "", -1)).rejects.toThrow(
      "Invalid geography offset",
    );
  });

  it("filters localities by active parent and bounds stable pages", async () => {
    const region = await client.region.create({
      data: {
        countryCode: "RU",
        source,
        sourceId: randomUUID(),
        name: "Search region",
      },
    });
    const other = await client.region.create({
      data: {
        countryCode: "RU",
        source,
        sourceId: randomUUID(),
        name: "Other region",
      },
    });
    const data = (regionId: string, name: string, active = true) => ({
      regionId,
      name,
      source,
      sourceId: randomUUID(),
      active,
    });
    await client.locality.createMany({
      data: [
        ...Array.from({ length: 51 }, (_, index) =>
          data(region.id, `Город ${String(index).padStart(2, "0")}`),
        ),
        data(region.id, "Город hidden", false),
        data(other.id, "Город other"),
      ],
    });

    const first = await searchActiveLocalities(client, region.id, "город");
    const second = await searchActiveLocalities(client, region.id, "город", 50);
    expect(first.items).toHaveLength(50);
    expect(first.hasMore).toBe(true);
    expect(first.items[0]?.name).toBe("Город 00");
    expect(second.items).toHaveLength(1);
    expect(second.items[0]?.name).toBe("Город 50");
    expect(second.hasMore).toBe(false);
    await client.region.update({
      where: { id: region.id },
      data: { active: false },
    });
    await expect(searchActiveLocalities(client, region.id)).resolves.toEqual({
      items: [],
      hasMore: false,
    });
    await expect(searchActiveLocalities(client, "invalid")).rejects.toThrow(
      "Invalid geography region",
    );
  });
});
