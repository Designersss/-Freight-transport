import { randomUUID } from "node:crypto";
import { createDatabaseClient } from "@freight/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseApiConfig } from "../config/api-config.js";

const sqlError = (code: string) => ({ code: "P2010", meta: { code } });

describe("Order database foundation", () => {
  let client: ReturnType<typeof createDatabaseClient>;
  let owner: string;
  let dispatcher: string;
  let companyId: string;
  let regionId: string;
  let categoryId: string;
  const users: string[] = [];
  const source = `test-${randomUUID()}`;

  async function profile(role: "COMPANY_OWNER" | "DISPATCHER") {
    const id = randomUUID();
    users.push(id);
    await client.user.create({
      data: {
        id,
        name: "Synthetic author",
        email: `${id}@example.test`,
        emailVerified: true,
        profile: {
          create: {
            firstName: "Synthetic",
            lastName: "Author",
            role,
            birthDate: new Date("1998-05-15T00:00:00.000Z"),
          },
        },
      },
    });
    return id;
  }

  beforeAll(async () => {
    const config = parseApiConfig({
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      DATABASE_URL: process.env.TEST_DATABASE_URL,
    });
    client = createDatabaseClient(config.DATABASE_URL);
    owner = await profile("COMPANY_OWNER");
    dispatcher = await profile("DISPATCHER");
    const company = await client.company.create({
      data: { ownerUserId: owner, name: "Synthetic company" },
    });
    companyId = company.id;
    const region = await client.region.create({
      data: { countryCode: "RU", source, sourceId: "1", name: "Test region" },
    });
    regionId = region.id;
    const category = await client.equipmentCategory.create({
      data: { nameRu: source, nameEn: source },
    });
    categoryId = category.id;
  });

  afterAll(async () => {
    if (!client) return;
    try {
      const authors = { authorUserId: { in: users } };
      await client.serviceOrderLine.deleteMany({ where: { order: authors } });
      await client.serviceOrder.deleteMany({ where: authors });
      await client.company.deleteMany({
        where: { ownerUserId: { in: users } },
      });
      await client.equipmentCategory.deleteMany({ where: { nameRu: source } });
      await client.region.deleteMany({ where: { source } });
      await client.userProfile.deleteMany({ where: { userId: { in: users } } });
      await client.user.deleteMany({ where: { id: { in: users } } });
    } finally {
      await client.$disconnect();
    }
  });

  async function insertOrder(
    kind: "COMPANY" | "MARKETPLACE",
    author: string,
    company: string | null,
  ) {
    const id = randomUUID();
    await client.$executeRaw`
      INSERT INTO service_orders (id, source, author_user_id, company_id)
      VALUES (${id}::uuid, ${kind}::order_source, ${author}, ${company}::uuid)
    `;
    return id;
  }

  it("binds company orders to their author and separates marketplace drafts", async () => {
    const own = await insertOrder("COMPANY", owner, companyId);
    const market = await insertOrder("MARKETPLACE", dispatcher, null);
    expect(
      await client.serviceOrder.findUniqueOrThrow({ where: { id: own } }),
    ).toMatchObject({
      source: "COMPANY",
      status: "DRAFT",
      companyId,
      authorUserId: owner,
      plannedTotalRub: null,
    });
    expect(
      await client.serviceOrder.findUniqueOrThrow({ where: { id: market } }),
    ).toMatchObject({ source: "MARKETPLACE", companyId: null });
    await expect(
      insertOrder("COMPANY", dispatcher, companyId),
    ).rejects.toMatchObject(sqlError("23503"));
    await expect(insertOrder("COMPANY", owner, null)).rejects.toMatchObject(
      sqlError("23514"),
    );
    await expect(
      insertOrder("MARKETPLACE", owner, companyId),
    ).rejects.toMatchObject(sqlError("23514"));
    await expect(
      client.$executeRaw`
        UPDATE service_orders SET contact_phone = '123' WHERE id = ${market}::uuid
      `,
    ).rejects.toMatchObject(sqlError("23514"));
    await expect(
      client.$executeRaw`
        UPDATE service_orders SET status = 'SUBMITTED' WHERE id = ${own}::uuid
      `,
    ).rejects.toMatchObject(sqlError("23514"));
    await expect(
      client.$executeRaw`
        UPDATE service_orders SET planned_total_rub = 1 WHERE id = ${own}::uuid
      `,
    ).rejects.toMatchObject(sqlError("23514"));
  });

  it("constrains position order, tariff shape, quantity and interval", async () => {
    const orderId = await insertOrder("COMPANY", owner, companyId);
    const insert = async (position: number, quantity = 2, minimum = 0) => {
      const id = randomUUID();
      await client.$executeRaw`
        INSERT INTO service_order_lines (
          id, order_id, position, category_id, quantity, start_at, end_at,
          time_zone, unit, rate_rub, minimum_minutes, planned_total_rub
        ) VALUES (
          ${id}::uuid, ${orderId}::uuid, ${position}, ${categoryId}::uuid,
          ${quantity}, '2030-01-15T08:00:00Z', '2030-01-15T16:00:00Z',
          'UTC', 'HOUR', 1500.50, ${minimum}, 24008.00
        )
      `;
      return id;
    };
    const id = await insert(0);
    const line = await client.serviceOrderLine.findUniqueOrThrow({
      where: { id },
    });
    expect(line.rateRub.toFixed(2)).toBe("1500.50");
    expect(line.plannedTotalRub.toFixed(2)).toBe("24008.00");
    await expect(insert(0)).rejects.toMatchObject(sqlError("23505"));
    await expect(insert(50)).rejects.toMatchObject(sqlError("23514"));
    await expect(insert(1, 0)).rejects.toMatchObject(sqlError("23514"));
    await expect(insert(1, 1, -1)).rejects.toMatchObject(sqlError("23514"));
    await expect(
      client.$executeRaw`
        UPDATE service_order_lines SET unit = 'SHIFT' WHERE id = ${id}::uuid
      `,
    ).rejects.toMatchObject(sqlError("23514"));
    await expect(
      client.$executeRaw`
        UPDATE service_order_lines SET end_at = start_at WHERE id = ${id}::uuid
      `,
    ).rejects.toMatchObject(sqlError("23514"));
    await expect(
      client.$executeRaw`
        UPDATE service_order_lines SET rate_rub = 'NaN'::numeric WHERE id = ${id}::uuid
      `,
    ).rejects.toMatchObject(sqlError("23514"));
    await client.serviceOrder.update({
      where: { id: orderId },
      data: {
        regionId,
        address: "Synthetic address",
        status: "SUBMITTED",
        submittedAt: new Date(),
        plannedTotalRub: "24008.00",
      },
    });
    expect(
      await client.serviceOrder.findUniqueOrThrow({ where: { id: orderId } }),
    ).toMatchObject({ status: "SUBMITTED", regionId });
  });
});
