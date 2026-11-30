import { randomUUID } from "node:crypto";
import { createDatabaseClient } from "@freight/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseApiConfig } from "../config/api-config.js";

describe("Equipment category database constraints", () => {
  let client: ReturnType<typeof createDatabaseClient>;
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
      await client.equipmentCategory.deleteMany({
        where: { nameRu: { startsWith: prefix } },
      });
    } finally {
      await client.$disconnect();
    }
  });

  it("preserves category identity when disabled, renamed and enabled", async () => {
    const category = await client.equipmentCategory.create({
      data: { nameRu: `${prefix} Экскаватор`, nameEn: `${prefix} Excavator` },
    });
    expect(category.active).toBe(true);
    const disabled = await client.equipmentCategory.update({
      where: { id: category.id },
      data: { active: false },
    });
    expect(disabled.id).toBe(category.id);
    expect(disabled.active).toBe(false);
    const enabled = await client.equipmentCategory.update({
      where: { id: category.id },
      data: { active: true, nameRu: `${prefix} Мини-экскаватор` },
    });
    expect(enabled.id).toBe(category.id);
    expect(enabled.active).toBe(true);
    expect(enabled.nameRu).toBe(`${prefix} Мини-экскаватор`);
  });

  it("rejects duplicate names even when the existing category is disabled", async () => {
    await client.equipmentCategory.create({
      data: {
        nameRu: `${prefix} Кран`,
        nameEn: `${prefix} Crane`,
        active: false,
      },
    });
    await expect(
      client.equipmentCategory.create({
        data: { nameRu: `${prefix} кран`, nameEn: `${prefix} Other crane` },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
    await expect(
      client.equipmentCategory.create({
        data: { nameRu: `${prefix} Автокран`, nameEn: `${prefix} crane` },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("rejects empty names, surrounding spaces, control characters and oversized names", async () => {
    for (const nameEn of ["", " Crane", "Crane ", "Crane\n", "x".repeat(121)]) {
      await expect(
        client.equipmentCategory.create({
          data: { nameRu: `${prefix} Invalid`, nameEn },
        }),
      ).rejects.toThrow();
    }
  });
});
