import { randomUUID } from "node:crypto";
import { createDatabaseClient, importGarSnapshot } from "@freight/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseApiConfig } from "../config/api-config.js";

describe("Atomic normalized GAR import", () => {
  let client: ReturnType<typeof createDatabaseClient>;
  const regionId = randomUUID();
  const localityId = randomUUID();
  const dates = ["2099-01-01", "2099-01-02", "2099-01-03"];
  const first = {
    version: 1,
    releaseDate: dates[0],
    archiveSha256: "a".repeat(64),
    regions: [{ sourceId: regionId, name: "Test region", active: true }],
    localities: [
      {
        sourceId: localityId,
        regionSourceId: regionId,
        name: "Test locality",
        active: true,
      },
    ],
  };
  const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));

  beforeAll(async () => {
    const config = parseApiConfig({
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      DATABASE_URL: process.env.TEST_DATABASE_URL,
    });
    client = createDatabaseClient(config.DATABASE_URL);
    if (await client.garImport.count()) {
      throw new Error("GAR integration requires an empty release ledger");
    }
  });

  afterAll(async () => {
    if (!client) return;
    try {
      await client.locality.deleteMany({
        where: { source: "gar", sourceId: localityId },
      });
      await client.region.deleteMany({
        where: { source: "gar", sourceId: regionId },
      });
      await client.garImport.deleteMany({
        where: {
          releaseDate: { in: dates.map((date) => new Date(date)) },
          archiveSha256: first.archiveSha256,
        },
      });
    } finally {
      await client.$disconnect();
    }
  });

  it("replays safely, preserves IDs and rejects stale or invalid releases", async () => {
    expect((await importGarSnapshot(client, bytes(first))).status).toBe(
      "imported",
    );
    const key = { source: "gar", sourceId: regionId };
    const region = await client.region.findUniqueOrThrow({
      where: { source_sourceId: key },
    });
    const locality = await client.locality.findUniqueOrThrow({
      where: { source_sourceId: { source: "gar", sourceId: localityId } },
    });
    expect((await importGarSnapshot(client, bytes(first))).status).toBe(
      "unchanged",
    );
    const second = {
      ...first,
      releaseDate: dates[1],
      regions: [{ sourceId: regionId, name: "Renamed", active: false }],
    };
    expect((await importGarSnapshot(client, bytes(second))).status).toBe(
      "imported",
    );
    await expect(importGarSnapshot(client, bytes(first))).rejects.toThrow(
      "older",
    );
    await expect(
      importGarSnapshot(client, bytes({ ...second, regions: first.regions })),
    ).rejects.toThrow("conflicts");
    await expect(
      importGarSnapshot(
        client,
        bytes({
          ...first,
          releaseDate: dates[2],
          localities: [{ ...first.localities[0], name: "Invalid\u0000name" }],
        }),
      ),
    ).rejects.toThrow();
    await expect(
      client.region.findUniqueOrThrow({ where: { source_sourceId: key } }),
    ).resolves.toMatchObject({ id: region.id, active: false, name: "Renamed" });
    await expect(
      client.locality.findUniqueOrThrow({ where: { id: locality.id } }),
    ).resolves.toMatchObject({ regionId: region.id });
    expect(await client.garImport.count()).toBe(2);
  });
});
