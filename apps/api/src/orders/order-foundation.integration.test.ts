import { randomInt, randomUUID } from "node:crypto";
import { orderDraftCreatedOutput } from "@freight/auth/contracts";
import { createAuthHttpRuntime, parseAuthConfig } from "@freight/auth/runtime";
import {
  changeServiceOrderArchive,
  changeServiceOrderLabel,
  changeServiceOrderNote,
  changeServiceOrderSeries,
  changeServiceOrderTemplate,
  claimOrderAttachmentCleanup,
  completeOrderAttachmentCleanup,
  createDatabaseClient,
  createServiceOrderDraft,
  createServiceOrderFromTemplate,
  createServiceOrderNote,
  createServiceOrderSeries,
  createServiceOrderTemplate,
  deferOrderAttachmentCleanup,
  duplicateServiceOrder,
  listServiceOrderAttachments,
  listServiceOrderCategories,
  listServiceOrderHistory,
  listServiceOrderLabels,
  listServiceOrderNotes,
  listServiceOrderOccurrences,
  listServiceOrderSeries,
  listServiceOrders,
  listServiceOrderTemplates,
  type OrderDraftSnapshot,
  processServiceOrderSeries,
  publishServiceOrderAttachment,
  readServiceOrder,
  readServiceOrderAttachmentFile,
  readServiceOrderDraft,
  removeServiceOrderAttachment,
  reserveServiceOrderAttachment,
  type SaveServiceOrderInput,
  saveServiceOrder,
  saveServiceOrderDraft,
  setServiceOrderLabel,
} from "@freight/database";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  registerTelegramBotInternalRoute,
  TELEGRAM_BOT_INTERNAL_PATH,
} from "../auth/register-telegram-bot-internal-route.js";
import { parseApiConfig } from "../config/api-config.js";
import { executeOrderCommand } from "./order-service.js";

const sqlError = (code: string) => ({ code: "P2010", meta: { code } });

describe("Order database foundation", () => {
  let client: ReturnType<typeof createDatabaseClient>;
  let competitor: ReturnType<typeof createDatabaseClient>;
  let owner: string;
  let dispatcher: string;
  let companyId: string;
  let regionId: string;
  let categoryId: string;
  let secondCategoryId: string;
  let unavailableCategoryId: string;
  const users: string[] = [];
  const permanentlyLinkedUsers = new Set<string>();
  const source = `test-${randomUUID()}`;

  async function profile(role: "COMPANY_OWNER" | "DISPATCHER" | "DRIVER") {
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
    competitor = createDatabaseClient(config.DATABASE_URL);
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
    const second = await client.equipmentCategory.create({
      data: { nameRu: `${source}-second`, nameEn: `${source}-second` },
    });
    secondCategoryId = second.id;
    const unavailable = await client.equipmentCategory.create({
      data: { nameRu: `${source}-missing`, nameEn: `${source}-missing` },
    });
    unavailableCategoryId = unavailable.id;
    await client.companyRegion.create({ data: { companyId, regionId } });
    await client.companyEquipment.createMany({
      data: [categoryId, secondCategoryId].map((categoryId) => ({
        companyId,
        categoryId,
        brand: "Test",
        model: "Machine",
        registrationNumber: "Synthetic",
      })),
    });
  });

  afterAll(async () => {
    if (!client) return;
    try {
      const authors = { authorUserId: { in: users } };
      const orders = await client.serviceOrder.findMany({
        where: authors,
        select: { id: true },
      });
      const aggregateId = { in: orders.map(({ id }) => id) };
      await client.eventPublication.deleteMany({
        where: { event: { aggregateId } },
      });
      await client.outboxEvent.deleteMany({ where: { aggregateId } });
      await client.userEventStream.deleteMany({
        where: { userId: { in: users } },
      });
      await client.serviceOrderAttachment.deleteMany({ where: authors });
      await client.serviceOrderLabelLink.deleteMany({ where: authors });
      await client.serviceOrderLabel.deleteMany({ where: authors });
      await client.serviceOrderNote.deleteMany({ where: { order: authors } });
      await client.serviceOrderHistory.deleteMany({
        where: { order: authors },
      });
      await client.serviceOrderLine.deleteMany({ where: { order: authors } });
      await client.serviceOrder.deleteMany({ where: authors });
      await client.serviceOrderOccurrence.deleteMany({ where: authors });
      await client.serviceOrderSeries.deleteMany({ where: authors });
      await client.serviceOrderTemplate.deleteMany({ where: authors });
      await client.companyEquipment.deleteMany({
        where: { company: { ownerUserId: { in: users } } },
      });
      await client.companyRegion.deleteMany({
        where: { company: { ownerUserId: { in: users } } },
      });
      await client.company.deleteMany({
        where: { ownerUserId: { in: users } },
      });
      await client.equipmentCategory.deleteMany({
        where: { nameRu: { startsWith: source } },
      });
      await client.region.deleteMany({ where: { source } });
      // Telegram bindings are intentionally permanent. Keep only the isolated
      // synthetic identities until the disposable test database is destroyed.
      // Do not disable the production trigger or try to delete their accounts.
      const linked = [...permanentlyLinkedUsers];
      await client.userProfile.updateMany({
        where: { userId: { in: linked } },
        data: { status: "DEACTIVATED" },
      });
      await client.session.deleteMany({ where: { userId: { in: linked } } });
      const deletable = users.filter((id) => !permanentlyLinkedUsers.has(id));
      await client.userProfile.deleteMany({
        where: { userId: { in: deletable } },
      });
      await client.user.deleteMany({ where: { id: { in: deletable } } });
    } finally {
      await Promise.all([client.$disconnect(), competitor.$disconnect()]);
    }
  });

  async function insertOrder(
    kind: "COMPANY" | "MARKETPLACE",
    author: string,
    company: string | null,
  ) {
    const id = randomUUID();
    await client.$executeRaw`
      INSERT INTO service_orders (id, source, author_user_id, company_id, creation_request_id)
      VALUES (${id}::uuid, ${kind}::order_source, ${author}, ${company}::uuid, ${randomUUID()}::uuid)
    `;
    return id;
  }

  it("serializes archive with edits and fences pending attachments", async () => {
    const draft = await newOrderInput(owner);
    const input = {
      orderId: draft.id,
      id: randomUUID(),
      fileName: "Synthetic.pdf",
      contentType: "application/pdf",
      byteSize: 1024,
    };
    const pending = await reserveServiceOrderAttachment(client, owner, input);
    if (pending.outcome !== "reserved") throw new Error("Missing reservation");
    const archive = { id: draft.id, revision: 0, archived: true };
    expect(
      await changeServiceOrderArchive(client, dispatcher, archive),
    ).toEqual({ outcome: "not-found" });
    const [first, replay] = await Promise.all([
      changeServiceOrderArchive(client, owner, archive),
      changeServiceOrderArchive(competitor, owner, archive),
    ]);
    expect(first).toMatchObject({
      outcome: "saved",
      revision: 1,
      archivedAt: expect.any(String),
    });
    expect(replay).toEqual(first);
    const archived = await listServiceOrders(client, owner, {
      archived: true,
    });
    expect(archived).toMatchObject({
      outcome: "found",
      items: expect.arrayContaining([
        expect.objectContaining({ id: draft.id, status: "DRAFT", revision: 1 }),
      ]),
    });
    const active = await listServiceOrders(client, owner);
    if (active.outcome !== "found") throw new Error("Missing active list");
    expect(active.items.some((item) => item.id === draft.id)).toBe(false);
    expect(
      await listServiceOrders(client, dispatcher, { archived: true }),
    ).toEqual({ outcome: "found", items: [], hasMore: false });
    expect(await readServiceOrderDraft(client, owner, draft.id)).toEqual({
      outcome: "conflict",
    });
    expect(await readServiceOrder(client, owner, draft.id)).toMatchObject({
      outcome: "found",
      order: { id: draft.id, status: "DRAFT", revision: 1 },
    });
    expect(
      await listServiceOrderHistory(client, owner, draft.id),
    ).toMatchObject({
      outcome: "found",
      items: [
        { kind: "ARCHIVED", revision: 1 },
        { kind: "CREATED", revision: 0 },
      ],
    });
    expect(
      await saveServiceOrderDraft(client, owner, {
        id: draft.id,
        revision: 1,
        snapshot: incompleteSnapshot(),
      }),
    ).toEqual({ outcome: "conflict" });
    expect(
      await saveServiceOrder(client, owner, { ...draft, revision: 1 }),
    ).toEqual({ outcome: "conflict" });
    expect(
      await createServiceOrderNote(client, owner, {
        orderId: draft.id,
        requestId: randomUUID(),
        body: "Blocked archived note",
      }),
    ).toEqual({ outcome: "conflict" });
    expect(
      await reserveServiceOrderAttachment(client, owner, {
        ...input,
        id: randomUUID(),
      }),
    ).toEqual({ outcome: "conflict" });
    const restored = await changeServiceOrderArchive(client, owner, {
      id: draft.id,
      revision: 1,
      archived: false,
    });
    expect(restored).toEqual({
      outcome: "saved",
      id: draft.id,
      revision: 2,
      archivedAt: null,
    });
    expect(
      await publishServiceOrderAttachment(client, owner, {
        ...input,
        storageKey: pending.storageKey,
      }),
    ).toEqual({ outcome: "conflict" });
    expect(await changeServiceOrderArchive(client, owner, archive)).toEqual({
      outcome: "conflict",
    });
    expect(await listServiceOrders(client, owner, { archived: true })).toEqual({
      outcome: "found",
      items: [],
      hasMore: false,
    });
    expect(await readServiceOrderDraft(client, owner, draft.id)).toMatchObject({
      outcome: "found",
      revision: 2,
    });
    expect(
      await client.serviceOrderHistory.findMany({
        where: { orderId: draft.id },
        orderBy: { revision: "asc" },
        select: { kind: true, revision: true },
      }),
    ).toEqual([
      { kind: "CREATED", revision: 0 },
      { kind: "ARCHIVED", revision: 1 },
      { kind: "RESTORED", revision: 2 },
    ]);
  });

  it("enforces archive timestamps and permits versioned archive history", async () => {
    const draft = await newOrderInput(owner);
    const order = await client.serviceOrder.findUniqueOrThrow({
      where: { id: draft.id },
    });
    expect(order.archivedAt).toBeNull();
    await expect(
      client.$executeRaw`
        UPDATE service_orders SET archived_at = now()
        WHERE id = ${draft.id}::uuid
      `,
    ).rejects.toMatchObject(sqlError("23514"));
    await expect(
      client.$executeRaw`
        UPDATE service_orders SET revision = 1, archived_at = 'infinity'
        WHERE id = ${draft.id}::uuid
      `,
    ).rejects.toMatchObject(sqlError("23514"));
    await expect(
      client.$executeRaw`
        UPDATE service_orders
        SET revision = 1, archived_at = created_at - interval '1 second'
        WHERE id = ${draft.id}::uuid
      `,
    ).rejects.toMatchObject(sqlError("23514"));
    await client.$transaction(async (tx) => {
      await tx.serviceOrder.update({
        where: { id: draft.id },
        data: { revision: 1, archivedAt: new Date() },
      });
      await tx.serviceOrderHistory.create({
        data: {
          orderId: draft.id,
          actorUserId: owner,
          revision: 1,
          kind: "ARCHIVED",
        },
      });
      await tx.serviceOrder.update({
        where: { id: draft.id },
        data: { revision: 2, archivedAt: null },
      });
      await tx.serviceOrderHistory.create({
        data: {
          orderId: draft.id,
          actorUserId: owner,
          revision: 2,
          kind: "RESTORED",
        },
      });
    });
    expect(
      await client.serviceOrder.findUniqueOrThrow({ where: { id: draft.id } }),
    ).toMatchObject({ archivedAt: null, status: "DRAFT", revision: 2 });
    expect(
      await client.serviceOrderHistory.findMany({
        where: { orderId: draft.id },
        orderBy: { revision: "asc" },
        select: { revision: true, kind: true },
      }),
    ).toEqual([
      { revision: 0, kind: "CREATED" },
      { revision: 1, kind: "ARCHIVED" },
      { revision: 2, kind: "RESTORED" },
    ]);
  });

  it("enforces author-scoped reusable labels at the database boundary", async () => {
    const own = await insertOrder("COMPANY", owner, companyId);
    const second = await insertOrder("COMPANY", owner, companyId);
    const market = await insertOrder("MARKETPLACE", dispatcher, null);
    const name = "Synthetic urgent";
    const label = await client.serviceOrderLabel.create({
      data: { authorUserId: owner, name, color: "RED" },
    });
    const foreign = await client.serviceOrderLabel.create({
      data: { authorUserId: dispatcher, name, color: "BLUE" },
    });
    const another = await client.serviceOrderLabel.create({
      data: {
        authorUserId: owner,
        name: "Synthetic important",
        color: "GREEN",
      },
    });
    async function link(orderId: string, labelId: string, authorId: string) {
      return client.$executeRaw`
        INSERT INTO service_order_label_links (order_id, label_id, author_user_id)
        VALUES (${orderId}::uuid, ${labelId}::uuid, ${authorId})
      `;
    }
    await link(own, label.id, owner);
    await link(second, label.id, owner);
    await link(own, another.id, owner);
    expect(
      await client.serviceOrderLabelLink.count({ where: { orderId: own } }),
    ).toBe(2);
    expect(
      await client.serviceOrderLabelLink.count({
        where: { labelId: label.id },
      }),
    ).toBe(2);
    await expect(link(own, label.id, owner)).rejects.toMatchObject(
      sqlError("23505"),
    );
    await expect(link(own, foreign.id, owner)).rejects.toMatchObject(
      sqlError("23503"),
    );
    await expect(link(market, label.id, owner)).rejects.toMatchObject(
      sqlError("23503"),
    );
    await expect(link(own, foreign.id, dispatcher)).rejects.toMatchObject(
      sqlError("23503"),
    );
    await expect(
      client.$executeRaw`
        INSERT INTO service_order_labels (id, author_user_id, name, color)
        VALUES (${randomUUID()}::uuid, ${owner}, ${name}, 'RED')
      `,
    ).rejects.toMatchObject(sqlError("23505"));
    for (const [invalidName, color] of [
      [" ", "RED"],
      ["Unlisted color", "ARBITRARY"],
    ]) {
      await expect(
        client.$executeRaw`
          INSERT INTO service_order_labels (id, author_user_id, name, color)
          VALUES (${randomUUID()}::uuid, ${owner}, ${invalidName}, ${color})
        `,
      ).rejects.toMatchObject(sqlError("23514"));
    }
  });

  it("manages reusable labels and membership within the order scope", async () => {
    const own = await newOrderInput(owner);
    const market = await newOrderInput(dispatcher, "MARKETPLACE");
    const fields = { name: "Service test urgent", color: "RED" };
    const create = { action: "create" as const, ...fields };
    const [first, replay] = await Promise.all([
      changeServiceOrderLabel(client, owner, create),
      changeServiceOrderLabel(competitor, owner, create),
    ]);
    if (first.outcome !== "created") throw new Error("Missing label");
    expect(replay).toEqual(first);
    const foreign = await changeServiceOrderLabel(client, dispatcher, create);
    if (foreign.outcome !== "created") throw new Error("Missing foreign label");
    expect(foreign.label.id).not.toBe(first.label.id);
    expect(
      await changeServiceOrderLabel(client, owner, {
        ...create,
        color: "BLUE",
      }),
    ).toEqual({ outcome: "conflict" });
    const assign = {
      orderId: own.id,
      labelId: first.label.id,
      assigned: true,
    };
    const [assigned, duplicate] = await Promise.all([
      setServiceOrderLabel(client, owner, assign),
      setServiceOrderLabel(competitor, owner, assign),
    ]);
    expect(assigned).toEqual({ outcome: "assigned", ...assign });
    expect(duplicate).toEqual(assigned);
    expect(
      await setServiceOrderLabel(client, owner, {
        ...assign,
        labelId: foreign.label.id,
      }),
    ).toEqual({ outcome: "not-found" });
    expect(
      await setServiceOrderLabel(client, owner, {
        ...assign,
        orderId: market.id,
      }),
    ).toEqual({ outcome: "not-found" });
    expect(await listServiceOrderLabels(client, dispatcher, own.id)).toEqual({
      outcome: "not-found",
    });
    const listed = await listServiceOrderLabels(client, owner, own.id);
    expect(listed).toMatchObject({
      outcome: "found",
      assignedIds: [first.label.id],
    });
    if (listed.outcome !== "found") throw new Error("Missing catalog");
    expect(listed.items).toContainEqual(first.label);
    expect(listed.items).not.toContainEqual(foreign.label);
    const untagged = await newOrderInput(owner);
    const filtered = await listServiceOrders(client, owner, {
      labelId: first.label.id,
    });
    if (filtered.outcome !== "found")
      throw new Error("Missing filtered orders");
    expect(filtered.items.map(({ id }) => id)).toEqual([own.id]);
    expect(filtered.items[0]?.labels).toEqual([first.label]);
    expect(filtered.items.some(({ id }) => id === untagged.id)).toBe(false);
    expect(
      await listServiceOrders(client, owner, { labelId: foreign.label.id }),
    ).toEqual({ outcome: "not-found" });
    expect(
      await listServiceOrders(client, owner, { labelId: "invalid" }),
    ).toEqual({ outcome: "invalid" });
    expect(await readServiceOrder(client, owner, own.id)).toMatchObject({
      outcome: "found",
      order: { labels: [first.label] },
    });

    const edit = {
      action: "edit" as const,
      labelId: first.label.id,
      expected: fields,
      name: "Service test renamed",
      color: "GREEN",
    };
    expect(await changeServiceOrderLabel(client, dispatcher, edit)).toEqual({
      outcome: "not-found",
    });
    const changed = await changeServiceOrderLabel(client, owner, edit);
    expect(changed).toEqual({
      outcome: "updated",
      label: { id: first.label.id, name: edit.name, color: edit.color },
    });
    expect(await changeServiceOrderLabel(client, owner, edit)).toEqual({
      outcome: "conflict",
    });
    const detach = { ...assign, assigned: false };
    expect(await setServiceOrderLabel(client, owner, detach)).toEqual({
      outcome: "assigned",
      ...detach,
    });
    expect(await setServiceOrderLabel(client, owner, detach)).toEqual({
      outcome: "assigned",
      ...detach,
    });
    await setServiceOrderLabel(client, owner, assign);
    const remove = {
      action: "delete" as const,
      labelId: first.label.id,
      expected: { name: edit.name, color: edit.color },
    };
    expect(await changeServiceOrderLabel(client, dispatcher, remove)).toEqual({
      outcome: "not-found",
    });
    expect(await changeServiceOrderLabel(client, owner, remove)).toEqual({
      outcome: "deleted",
      id: first.label.id,
    });
    expect(await listServiceOrderLabels(client, owner, own.id)).toMatchObject({
      outcome: "found",
      assignedIds: [],
    });
    expect(await readServiceOrder(client, owner, own.id)).toMatchObject({
      outcome: "found",
      order: { revision: 0, labels: [] },
    });
    expect(
      await client.serviceOrderHistory.count({ where: { orderId: own.id } }),
    ).toBe(1);
    const driver = await profile("DRIVER");
    expect(await changeServiceOrderLabel(client, driver, create)).toEqual({
      outcome: "denied",
    });
    expect(await listServiceOrderLabels(client, driver)).toEqual({
      outcome: "denied",
    });
  });

  it("enforces catalog and per-order label limits under concurrency", async () => {
    const actor = await profile("DISPATCHER");
    const order = await newOrderInput(actor, "MARKETPLACE");
    const prefix = `Limit-${randomUUID().slice(0, 8)}`;
    await client.serviceOrderLabel.createMany({
      data: Array.from({ length: 99 }, (_, index) => ({
        authorUserId: actor,
        name: `${prefix}-${index}`,
        color: "GRAY",
      })),
    });
    const [first, second] = await Promise.all([
      changeServiceOrderLabel(client, actor, {
        action: "create",
        name: `${prefix}-first`,
        color: "RED",
      }),
      changeServiceOrderLabel(competitor, actor, {
        action: "create",
        name: `${prefix}-second`,
        color: "BLUE",
      }),
    ]);
    expect([first.outcome, second.outcome].sort()).toEqual([
      "conflict",
      "created",
    ]);
    const catalog = await listServiceOrderLabels(client, actor);
    if (catalog.outcome !== "found") throw new Error("Missing label catalog");
    expect(catalog.items).toHaveLength(100);
    const labels = catalog.items.slice(0, 11);
    for (const label of labels.slice(0, 9)) {
      expect(
        await setServiceOrderLabel(client, actor, {
          orderId: order.id,
          labelId: label.id,
          assigned: true,
        }),
      ).toMatchObject({ outcome: "assigned", assigned: true });
    }
    const tenth = labels.at(9);
    const eleventh = labels.at(10);
    if (!tenth || !eleventh) throw new Error("Missing test labels");
    const [left, right] = await Promise.all([
      setServiceOrderLabel(client, actor, {
        orderId: order.id,
        labelId: tenth.id,
        assigned: true,
      }),
      setServiceOrderLabel(competitor, actor, {
        orderId: order.id,
        labelId: eleventh.id,
        assigned: true,
      }),
    ]);
    expect([left.outcome, right.outcome].sort()).toEqual([
      "assigned",
      "conflict",
    ]);
    const assigned = await listServiceOrderLabels(client, actor, order.id);
    if (assigned.outcome !== "found") throw new Error("Missing assignments");
    expect(assigned.assignedIds).toHaveLength(10);
    expect(assigned.assignedIds).toEqual(
      expect.arrayContaining(labels.slice(0, 9).map(({ id }) => id)),
    );
    expect(
      assigned.assignedIds.filter(
        (id) => id === tenth.id || id === eleventh.id,
      ),
    ).toHaveLength(1);
  });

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
  function orderInput(
    source: SaveServiceOrderInput["source"] = "COMPANY",
  ): SaveServiceOrderInput {
    const period = {
      startAt: "2030-01-15T08:00:00Z",
      endAt: "2030-01-15T16:00:00Z",
      timeZone: "UTC",
    };
    return {
      id: randomUUID(),
      source,
      revision: 0,
      submit: false,
      regionId,
      address: "Synthetic address",
      sharedSchedule: true,
      lines: [
        {
          categoryId,
          quantity: 2,
          period,
          tariff: { unit: "HOUR", rateRub: "1000" },
        },
        {
          categoryId: secondCategoryId,
          quantity: 1,
          period,
          tariff: { unit: "SHIFT", rateRub: "8000" },
        },
      ],
    };
  }

  async function newOrderInput(
    actor: string,
    source: SaveServiceOrderInput["source"] = "COMPANY",
  ): Promise<SaveServiceOrderInput> {
    const draft = await createServiceOrderDraft(client, actor, randomUUID());
    if (draft.outcome !== "resolved" || draft.source !== source) {
      throw new Error("Missing test order identity");
    }
    return { ...orderInput(source), id: draft.id, revision: draft.revision };
  }

  it("issues a server order ID and resolves concurrent draft creation once", async () => {
    const requestId = randomUUID();
    const [first, second] = await Promise.all([
      createServiceOrderDraft(client, owner, requestId),
      createServiceOrderDraft(competitor, owner, requestId),
    ]);
    if (first.outcome !== "resolved") {
      throw new Error("Missing created draft");
    }
    expect(first).toMatchObject({
      outcome: "resolved",
      source: "COMPANY",
      revision: 0,
      status: "DRAFT",
    });
    expect(first.id).not.toBe(requestId);
    expect(second).toEqual(first);
    expect(
      await client.serviceOrder.count({
        where: { authorUserId: owner, creationRequestId: requestId },
      }),
    ).toBe(1);
    expect(await readServiceOrder(client, owner, first.id)).toMatchObject({
      outcome: "found",
      order: {
        id: first.id,
        status: "DRAFT",
        region: null,
        address: null,
        plannedTotalRub: null,
        lineCount: 0,
        lines: [],
      },
    });
    expect(await readServiceOrder(client, dispatcher, first.id)).toEqual({
      outcome: "not-found",
    });
    expect(
      await client.outboxEvent.count({ where: { aggregateId: first.id } }),
    ).toBe(1);
    expect(
      await client.serviceOrderHistory.count({ where: { orderId: first.id } }),
    ).toBe(1);
    const market = await createServiceOrderDraft(client, dispatcher, requestId);
    if (market.outcome !== "resolved") {
      throw new Error("Missing dispatcher draft");
    }
    expect(market.id).not.toBe(first.id);
    expect(market.source).toBe("MARKETPLACE");
    expect(
      await client.serviceOrder.findUniqueOrThrow({ where: { id: market.id } }),
    ).toMatchObject({ companyId: null, authorUserId: dispatcher });

    expect(
      await saveServiceOrder(client, owner, {
        ...orderInput(),
        id: first.id,
        revision: first.revision,
        submit: true,
      }),
    ).toMatchObject({
      outcome: "saved",
      id: first.id,
      revision: 1,
      status: "SUBMITTED",
      plannedTotalRub: "24000.00",
    });
    expect(
      await createServiceOrderDraft(client, owner, requestId.toUpperCase()),
    ).toEqual({ ...first, revision: 1, status: "SUBMITTED" });
    expect(
      await client.outboxEvent.count({ where: { aggregateId: first.id } }),
    ).toBe(2);

    await expect(
      client.$executeRaw`
        INSERT INTO service_orders (
          id, source, author_user_id, company_id, creation_request_id
        ) VALUES (
          ${randomUUID()}::uuid, 'COMPANY', ${owner},
          ${companyId}::uuid, ${requestId}::uuid
        )
      `,
    ).rejects.toMatchObject(sqlError("23505"));
  });

  it("denies draft creation without a live eligible author and company", async () => {
    const requestId = randomUUID();
    const driver = await profile("DRIVER");
    const noCompany = await profile("COMPANY_OWNER");
    const inactive = await profile("DISPATCHER");
    await client.userProfile.update({
      where: { userId: inactive },
      data: { status: "DEACTIVATED" },
    });
    const blockedOwner = await profile("COMPANY_OWNER");
    await client.company.create({
      data: {
        ownerUserId: blockedOwner,
        name: "Blocked company",
        status: "BLOCKED",
      },
    });
    for (const actor of [driver, noCompany, inactive, blockedOwner]) {
      expect(await createServiceOrderDraft(client, actor, requestId)).toEqual({
        outcome: "denied",
      });
    }
    expect(await createServiceOrderDraft(client, owner, "invalid")).toEqual({
      outcome: "invalid",
    });
    expect(
      await client.serviceOrder.count({
        where: { creationRequestId: requestId },
      }),
    ).toBe(0);
  });

  function incompleteSnapshot(): OrderDraftSnapshot {
    const period = {
      start: "2030-01-15T08:00",
      end: "",
      timeZone: "Europe/Moscow",
    };
    return {
      version: 1,
      regionIds: [],
      address: "Unfinished work site",
      contactName: "Synthetic draft contact",
      contactPhone: "",
      contactComment: "",
      sharedSchedule: true,
      period,
      lines: [
        {
          categoryId,
          quantity: "",
          period,
          unit: "HOUR",
          rateRub: "1000,",
          deliveryRub: "",
          idleHourlyRub: "",
          overtimeHourlyRub: "",
          minimumMinutes: "0",
          shiftMinutes: "480",
          tripsPerUnit: "1",
        },
      ],
    };
  }

  it("retains incomplete input privately and replaces it on full submission", async () => {
    const draft = await createServiceOrderDraft(client, owner, randomUUID());
    if (draft.outcome !== "resolved") throw new Error("Missing draft");
    const snapshot = incompleteSnapshot();
    const update = { id: draft.id, revision: 0, snapshot };
    expect(await saveServiceOrderDraft(client, dispatcher, update)).toEqual({
      outcome: "not-found",
    });
    expect(await saveServiceOrderDraft(client, owner, update)).toEqual({
      outcome: "saved",
      id: draft.id,
      revision: 1,
      status: "DRAFT",
      plannedTotalRub: null,
    });
    expect(await saveServiceOrderDraft(client, owner, update)).toEqual({
      outcome: "conflict",
    });
    const { address, ...rest } = snapshot;
    expect(
      await saveServiceOrderDraft(competitor, owner, {
        ...update,
        revision: 1,
        snapshot: { ...rest, address },
      }),
    ).toEqual({
      outcome: "saved",
      id: draft.id,
      revision: 1,
      status: "DRAFT",
      plannedTotalRub: null,
    });
    expect(await readServiceOrderDraft(competitor, owner, draft.id)).toEqual({
      outcome: "found",
      id: draft.id,
      source: "COMPANY",
      revision: 1,
      snapshot,
    });
    expect(await readServiceOrderDraft(client, dispatcher, draft.id)).toEqual({
      outcome: "not-found",
    });
    const detail = await readServiceOrder(client, owner, draft.id);
    expect(detail).toMatchObject({
      outcome: "found",
      order: {
        address: snapshot.address,
        region: null,
        lineCount: 0,
        lines: [],
        contactName: null,
        plannedTotalRub: null,
      },
    });
    expect(JSON.stringify(detail)).not.toContain(snapshot.contactName);
    const list = await listServiceOrders(client, owner, { status: "DRAFT" });
    expect(JSON.stringify(list)).not.toContain(snapshot.contactName);
    expect(
      await client.serviceOrderLine.count({ where: { orderId: draft.id } }),
    ).toBe(0);
    const events = await client.outboxEvent.findMany({
      where: { aggregateId: draft.id },
    });
    expect(events).toHaveLength(2);
    expect(JSON.stringify(events)).not.toContain(snapshot.contactName);
    const history = await client.serviceOrderHistory.findMany({
      where: { orderId: draft.id },
      orderBy: { revision: "asc" },
    });
    expect(history).toHaveLength(2);
    expect(history).toMatchObject([
      { revision: 0, kind: "CREATED", actorUserId: owner },
      { revision: 1, kind: "UPDATED", actorUserId: owner },
    ]);
    expect(JSON.stringify(history)).not.toContain(snapshot.contactName);

    expect(
      await saveServiceOrder(client, owner, {
        ...orderInput(),
        id: draft.id,
        revision: 1,
        submit: true,
      }),
    ).toMatchObject({
      outcome: "saved",
      revision: 2,
      status: "SUBMITTED",
      plannedTotalRub: "24000.00",
    });
    expect(await readServiceOrderDraft(client, owner, draft.id)).toEqual({
      outcome: "conflict",
    });
    expect(
      await client.serviceOrderHistory.findMany({
        where: { orderId: draft.id },
        orderBy: { revision: "asc" },
      }),
    ).toMatchObject([
      { revision: 0, kind: "CREATED", actorUserId: owner },
      { revision: 1, kind: "UPDATED", actorUserId: owner },
      { revision: 2, kind: "SUBMITTED", actorUserId: owner },
    ]);
    expect(
      await saveServiceOrderDraft(client, owner, {
        ...update,
        revision: 2,
      }),
    ).toEqual({ outcome: "conflict" });
    expect(
      await client.serviceOrder.findUniqueOrThrow({ where: { id: draft.id } }),
    ).toMatchObject({ draftPayload: null });
    await expect(
      client.$executeRaw`
        UPDATE service_orders SET draft_payload = ${JSON.stringify(snapshot)}::jsonb
        WHERE id = ${draft.id}::uuid
      `,
    ).rejects.toMatchObject(sqlError("23514"));
  });

  it("rejects malformed or foreign draft snapshots and competing revisions", async () => {
    const market = await createServiceOrderDraft(
      client,
      dispatcher,
      randomUUID(),
    );
    if (market.outcome !== "resolved") throw new Error("Missing draft");
    const snapshot = incompleteSnapshot();
    const clean = { ...snapshot, contactName: "" };
    for (const invalid of [
      snapshot,
      { ...clean, companyId },
      { ...clean, version: 2 },
      { ...clean, address: "x".repeat(501) },
      { ...clean, address: "bad\u0000text" },
      { ...clean, regionIds: [regionId, randomUUID()] },
      { ...clean, lines: Array(51).fill(clean.lines[0]) },
    ]) {
      expect(
        await saveServiceOrderDraft(client, dispatcher, {
          id: market.id,
          revision: 0,
          snapshot: invalid,
        }),
      ).toEqual({ outcome: "invalid" });
    }
    await expect(
      client.$executeRaw`
        UPDATE service_orders SET draft_payload = ${JSON.stringify(snapshot)}::jsonb
        WHERE id = ${market.id}::uuid
      `,
    ).rejects.toMatchObject(sqlError("23514"));
    const results = await Promise.all([
      saveServiceOrderDraft(client, dispatcher, {
        id: market.id,
        revision: 0,
        snapshot: { ...clean, address: "First partial edit" },
      }),
      saveServiceOrderDraft(competitor, dispatcher, {
        id: market.id,
        revision: 0,
        snapshot: { ...clean, address: "Second partial edit" },
      }),
    ]);
    expect(results.map(({ outcome }) => outcome).sort()).toEqual([
      "conflict",
      "saved",
    ]);
    const result = await readServiceOrderDraft(client, dispatcher, market.id);
    expect(result).toMatchObject({ outcome: "found", revision: 1 });
    if (result.outcome !== "found" || !result.snapshot) {
      throw new Error("Missing partial snapshot");
    }
    expect(["First partial edit", "Second partial edit"]).toContain(
      result.snapshot.address,
    );
    expect(
      await client.outboxEvent.count({ where: { aggregateId: market.id } }),
    ).toBe(2);
  });

  it("creates and submits a complete multi-category order with exact totals", async () => {
    const draft = {
      ...(await newOrderInput(owner)),
      contactName: "Synthetic contact",
    };
    expect(await saveServiceOrder(client, owner, draft)).toEqual({
      outcome: "saved",
      id: draft.id,
      revision: 1,
      status: "DRAFT",
      plannedTotalRub: null,
    });
    expect(await saveServiceOrder(client, owner, draft)).toEqual({
      outcome: "conflict",
    });
    const [first, second] = draft.lines;
    if (!first || !second) throw new Error("Missing fixture positions");
    const submit = {
      ...draft,
      revision: 1,
      submit: true,
      lines: [{ ...first, quantity: 3 }, second],
    };
    expect(await saveServiceOrder(client, owner, submit)).toEqual({
      outcome: "saved",
      id: draft.id,
      revision: 2,
      status: "SUBMITTED",
      plannedTotalRub: "32000.00",
    });
    expect(await saveServiceOrder(client, owner, submit)).toEqual({
      outcome: "conflict",
    });
    const saved = await client.serviceOrder.findUniqueOrThrow({
      where: { id: draft.id },
      include: { lines: { orderBy: { position: "asc" } } },
    });
    expect(saved).toMatchObject({
      authorUserId: owner,
      companyId,
      status: "SUBMITTED",
      revision: 2,
      contactName: "Synthetic contact",
    });
    expect(saved.plannedTotalRub?.toFixed(2)).toBe("32000.00");
    expect(saved.lines.map((line) => line.plannedTotalRub.toFixed(2))).toEqual([
      "24000.00",
      "8000.00",
    ]);
    const events = await client.outboxEvent.findMany({
      where: { aggregateId: draft.id },
      select: { eventType: true, payload: true },
    });
    expect(events).toHaveLength(3);
    expect(events.map((event) => event.eventType).sort()).toEqual([
      "order.draft.created.v1",
      "order.draft.updated.v1",
      "order.submitted.v1",
    ]);
    expect(JSON.stringify(events)).not.toContain("Synthetic contact");
    expect(
      await client.equipmentOccupancy.count({ where: { companyId } }),
    ).toBe(0);
  });

  it("denies role crossover, foreign edits and unavailable categories", async () => {
    const draft = await newOrderInput(owner);
    const market = {
      ...(await newOrderInput(dispatcher, "MARKETPLACE")),
      submit: true,
    };
    const driver = await profile("DRIVER");
    const otherOwner = await profile("COMPANY_OWNER");
    await client.company.create({
      data: { ownerUserId: otherOwner, name: "Other company" },
    });

    expect(await saveServiceOrder(client, dispatcher, draft)).toEqual({
      outcome: "denied",
    });
    expect(await saveServiceOrder(client, owner, market)).toEqual({
      outcome: "denied",
    });
    expect(await saveServiceOrder(client, driver, market)).toEqual({
      outcome: "denied",
    });
    const otherDraft = await newOrderInput(otherOwner);
    expect(await saveServiceOrder(client, otherOwner, otherDraft)).toEqual({
      outcome: "invalid-catalog",
    });
    const unknownId = orderInput();
    expect(await saveServiceOrder(client, owner, unknownId)).toEqual({
      outcome: "not-found",
    });
    expect(
      await client.serviceOrder.count({ where: { id: unknownId.id } }),
    ).toBe(0);
    expect(
      await saveServiceOrder(client, dispatcher, {
        ...market,
        contactPhone: "123",
      }),
    ).toEqual({ outcome: "invalid" });
    expect(await saveServiceOrder(client, owner, draft)).toMatchObject({
      outcome: "saved",
    });
    expect(
      await saveServiceOrder(client, otherOwner, { ...draft, revision: 0 }),
    ).toEqual({ outcome: "not-found" });
    expect(await saveServiceOrder(client, dispatcher, market)).toMatchObject({
      outcome: "saved",
      status: "SUBMITTED",
      plannedTotalRub: "24000.00",
    });
    expect(
      await client.serviceOrder.findUniqueOrThrow({
        where: { id: market.id },
      }),
    ).toMatchObject({ companyId: null, authorUserId: dispatcher });

    const [first] = market.lines;
    if (!first) throw new Error("Missing fixture position");
    const missing = {
      ...(await newOrderInput(dispatcher, "MARKETPLACE")),
      submit: true,
      lines: [{ ...first, categoryId: unavailableCategoryId }],
    };
    expect(await saveServiceOrder(client, dispatcher, missing)).toEqual({
      outcome: "invalid-catalog",
    });
    expect(
      await client.serviceOrder.findUniqueOrThrow({
        where: { id: missing.id },
      }),
    ).toMatchObject({ status: "DRAFT", revision: 0, plannedTotalRub: null });
    expect(
      await client.serviceOrderLine.count({ where: { orderId: missing.id } }),
    ).toBe(0);
  });

  it("rejects divergent shared schedules and serializes concurrent revisions", async () => {
    const draft = await newOrderInput(owner);
    const [first, second] = draft.lines;
    if (!first || !second) throw new Error("Missing fixture positions");
    const different = {
      ...draft,
      lines: [
        first,
        {
          ...second,
          period: { ...second.period, endAt: "2030-01-15T17:00:00Z" },
        },
      ],
    };
    expect(await saveServiceOrder(client, owner, different)).toEqual({
      outcome: "invalid",
    });
    const separate = { ...different, sharedSchedule: false };
    const writes = await Promise.all([
      saveServiceOrder(client, owner, separate),
      saveServiceOrder(competitor, owner, separate),
    ]);
    expect(writes.map((result) => result.outcome).sort()).toEqual([
      "conflict",
      "saved",
    ]);
    const edits = await Promise.all([
      saveServiceOrder(client, owner, {
        ...separate,
        revision: 1,
        address: "First edit",
      }),
      saveServiceOrder(competitor, owner, {
        ...separate,
        revision: 1,
        address: "Second edit",
      }),
    ]);
    expect(edits.map((result) => result.outcome).sort()).toEqual([
      "conflict",
      "saved",
    ]);
    expect(
      await client.serviceOrder.findUniqueOrThrow({
        where: { id: draft.id },
      }),
    ).toMatchObject({ revision: 2, sharedSchedule: false });
    expect(
      await client.outboxEvent.count({ where: { aggregateId: draft.id } }),
    ).toBe(3);
  });

  it("returns only authored orders and keeps private contacts out of summaries", async () => {
    const own = {
      ...(await newOrderInput(owner)),
      submit: true,
      contactPhone: "Synthetic phone",
    };
    const market = {
      ...(await newOrderInput(dispatcher, "MARKETPLACE")),
      submit: true,
    };
    const anotherDispatcher = await profile("DISPATCHER");
    const anotherOwner = await profile("COMPANY_OWNER");
    await client.company.create({
      data: { ownerUserId: anotherOwner, name: "Separate company" },
    });
    expect(await saveServiceOrder(client, owner, own)).toMatchObject({
      outcome: "saved",
    });
    expect(await saveServiceOrder(client, dispatcher, market)).toMatchObject({
      outcome: "saved",
    });
    const owned = await listServiceOrders(client, owner, {
      status: "SUBMITTED",
    });
    if (owned.outcome !== "found") throw new Error("Missing owned orders");
    expect(owned.items).toContainEqual(
      expect.objectContaining({ id: own.id, plannedTotalRub: "24000.00" }),
    );
    expect(owned.items.every((order) => order.source === "COMPANY")).toBe(true);
    expect(JSON.stringify(owned)).not.toContain("Synthetic phone");
    const dispatched = await listServiceOrders(client, dispatcher);
    if (dispatched.outcome !== "found") throw new Error("Missing requests");
    expect(dispatched.items).toContainEqual(
      expect.objectContaining({ id: market.id, source: "MARKETPLACE" }),
    );
    expect(
      dispatched.items.every((order) => order.source === "MARKETPLACE"),
    ).toBe(true);
    expect(await listServiceOrders(client, anotherDispatcher)).toEqual({
      outcome: "found",
      items: [],
      hasMore: false,
    });
    expect(await listServiceOrders(client, anotherOwner)).toEqual({
      outcome: "found",
      items: [],
      hasMore: false,
    });
    for (const actor of [dispatcher, anotherDispatcher, anotherOwner]) {
      expect(await readServiceOrder(client, actor, own.id)).toEqual({
        outcome: "not-found",
      });
    }
    expect(await readServiceOrder(client, owner, market.id)).toEqual({
      outcome: "not-found",
    });
    expect(
      await readServiceOrder(client, anotherDispatcher, market.id),
    ).toEqual({ outcome: "not-found" });
    const detail = await readServiceOrder(client, owner, own.id);
    expect(detail).toMatchObject({
      outcome: "found",
      order: {
        id: own.id,
        contactPhone: "Synthetic phone",
        sharedSchedule: true,
        lineCount: 2,
        lines: [
          {
            position: 0,
            category: { id: categoryId },
            startAt: "2030-01-15T08:00:00.000Z",
            rateRub: "1000.00",
            plannedTotalRub: "16000.00",
          },
          {
            position: 1,
            category: { id: secondCategoryId },
            shiftMinutes: 480,
            plannedTotalRub: "8000.00",
          },
        ],
      },
    });
    expect(JSON.stringify(detail)).not.toContain("authorUserId");
    expect(JSON.stringify(detail)).not.toContain("companyId");
  });

  it("limits pages and denies deactivated or unsupported principals", async () => {
    const actor = await profile("DISPATCHER");
    const driver = await profile("DRIVER");
    const ids = Array.from({ length: 51 }, () => randomUUID()).sort();
    await client.serviceOrder.createMany({
      data: ids.map((id) => ({
        id,
        source: "MARKETPLACE",
        authorUserId: actor,
        creationRequestId: randomUUID(),
        createdAt: new Date("2030-01-01T00:00:00Z"),
      })),
    });
    const first = await listServiceOrders(client, actor);
    const second = await listServiceOrders(client, actor, { offset: 50 });
    if (first.outcome !== "found" || second.outcome !== "found") {
      throw new Error("Missing order pages");
    }
    expect(first.hasMore).toBe(true);
    expect(second.hasMore).toBe(false);
    expect([...first.items, ...second.items].map(({ id }) => id)).toEqual(
      [...ids].reverse(),
    );
    expect(await listServiceOrders(client, actor, { offset: -1 })).toEqual({
      outcome: "invalid",
    });
    const id = ids[0];
    if (!id) throw new Error("Missing order");
    expect(await readServiceOrder(client, driver, id)).toEqual({
      outcome: "denied",
    });
    await client.userProfile.update({
      where: { userId: actor },
      data: { status: "DEACTIVATED" },
    });
    expect(await listServiceOrders(client, actor)).toEqual({
      outcome: "denied",
    });
    expect(await readServiceOrder(client, actor, id)).toEqual({
      outcome: "denied",
    });
    expect(await listServiceOrderCategories(client, actor, regionId)).toEqual({
      outcome: "denied",
    });
  });

  it("enforces private attachment ownership and file constraints", async () => {
    const draft = await newOrderInput(owner);
    const file = {
      id: randomUUID(),
      orderId: draft.id,
      authorUserId: owner,
      fileName: "Synthetic.pdf",
      storageKey: `files/${randomUUID()}`,
      contentType: "application/pdf",
      byteSize: 1024,
    };
    await client.serviceOrderAttachment.create({ data: file });
    await expect(
      client.serviceOrderAttachment.create({
        data: {
          ...file,
          id: randomUUID(),
          storageKey: `files/${randomUUID()}`,
          authorUserId: dispatcher,
        },
      }),
    ).rejects.toMatchObject({ code: "P2003" });
    await expect(
      client.serviceOrderAttachment.create({
        data: { ...file, id: randomUUID() },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
    await expect(
      client.$executeRaw`
        UPDATE service_order_attachments SET byte_size = 0
        WHERE id = ${file.id}::uuid
      `,
    ).rejects.toMatchObject(sqlError("23514"));
    await expect(
      client.$executeRaw`
        UPDATE service_order_attachments SET cleanup_completed_at = now()
        WHERE id = ${file.id}::uuid
      `,
    ).rejects.toMatchObject(sqlError("23514"));
    expect(await readServiceOrder(client, owner, draft.id)).toMatchObject({
      outcome: "found",
      order: { revision: 0 },
    });
  });

  it("reserves, publishes and removes private order attachments", async () => {
    const draft = await newOrderInput(owner);
    const input = {
      orderId: draft.id,
      id: randomUUID(),
      fileName: "Synthetic.pdf",
      contentType: "application/pdf",
      byteSize: 1024,
    };
    expect(
      await reserveServiceOrderAttachment(client, dispatcher, input),
    ).toEqual({ outcome: "not-found" });
    const reserved = await reserveServiceOrderAttachment(client, owner, input);
    if (reserved.outcome !== "reserved") throw new Error("Missing reservation");
    expect(
      await reserveServiceOrderAttachment(competitor, owner, input),
    ).toEqual({ outcome: "conflict" });
    const stored = { ...input, storageKey: reserved.storageKey };
    expect(
      await publishServiceOrderAttachment(client, owner, {
        ...stored,
        byteSize: 1,
      }),
    ).toEqual({ outcome: "conflict" });
    expect(
      await publishServiceOrderAttachment(client, dispatcher, stored),
    ).toEqual({ outcome: "not-found" });
    expect(await publishServiceOrderAttachment(client, owner, stored)).toEqual({
      outcome: "saved",
      id: input.id,
    });
    expect(
      await publishServiceOrderAttachment(competitor, owner, stored),
    ).toEqual({ outcome: "saved", id: input.id });
    expect(
      await removeServiceOrderAttachment(
        client,
        dispatcher,
        draft.id,
        input.id,
      ),
    ).toEqual({ outcome: "not-found" });
    expect(
      await removeServiceOrderAttachment(client, owner, draft.id, input.id),
    ).toEqual({ outcome: "removed", id: input.id });
    expect(
      await removeServiceOrderAttachment(competitor, owner, draft.id, input.id),
    ).toEqual({ outcome: "removed", id: input.id });
    expect(await publishServiceOrderAttachment(client, owner, stored)).toEqual({
      outcome: "conflict",
    });
    expect(await readServiceOrder(client, owner, draft.id)).toMatchObject({
      outcome: "found",
      order: { revision: 0 },
    });
  });

  it("reads only published private attachments and serializes the limit", async () => {
    const draft = await newOrderInput(dispatcher, "MARKETPLACE");
    const driver = await profile("DRIVER");
    const input = {
      orderId: draft.id,
      id: randomUUID(),
      fileName: "Synthetic.pdf",
      contentType: "application/pdf",
      byteSize: 1024,
    };
    const reservation = await reserveServiceOrderAttachment(
      client,
      dispatcher,
      input,
    );
    if (reservation.outcome !== "reserved") {
      throw new Error("Missing reservation");
    }
    const list = () =>
      listServiceOrderAttachments(client, dispatcher, draft.id);
    const read = () =>
      readServiceOrderAttachmentFile(client, dispatcher, draft.id, input.id);
    expect(await list()).toEqual({ outcome: "found", items: [] });
    expect(await read()).toEqual({ outcome: "not-found" });
    const stored = { ...input, storageKey: reservation.storageKey };
    expect(
      await publishServiceOrderAttachment(client, dispatcher, stored),
    ).toEqual({ outcome: "saved", id: input.id });
    const visible = await list();
    expect(visible).toMatchObject({
      outcome: "found",
      items: [{ id: input.id, fileName: input.fileName, byteSize: 1024 }],
    });
    expect(JSON.stringify(visible)).not.toContain(reservation.storageKey);
    expect(await read()).toMatchObject({
      outcome: "found",
      storageKey: reservation.storageKey,
      attachment: { id: input.id },
    });
    expect(await listServiceOrderAttachments(client, owner, draft.id)).toEqual({
      outcome: "not-found",
    });
    expect(
      await readServiceOrderAttachmentFile(client, owner, draft.id, input.id),
    ).toEqual({ outcome: "not-found" });
    expect(await listServiceOrderAttachments(client, driver, draft.id)).toEqual(
      { outcome: "denied" },
    );
    const other = await newOrderInput(dispatcher, "MARKETPLACE");
    expect(
      await readServiceOrderAttachmentFile(
        client,
        dispatcher,
        other.id,
        input.id,
      ),
    ).toEqual({ outcome: "not-found" });
    for (let index = 0; index < 8; index += 1) {
      expect(
        await reserveServiceOrderAttachment(client, dispatcher, {
          ...input,
          id: randomUUID(),
        }),
      ).toMatchObject({ outcome: "reserved" });
    }
    const race = await Promise.all([
      reserveServiceOrderAttachment(client, dispatcher, {
        ...input,
        id: randomUUID(),
      }),
      reserveServiceOrderAttachment(competitor, dispatcher, {
        ...input,
        id: randomUUID(),
      }),
    ]);
    expect(race.map(({ outcome }) => outcome).sort()).toEqual([
      "conflict",
      "reserved",
    ]);
    expect(
      await removeServiceOrderAttachment(
        client,
        dispatcher,
        draft.id,
        input.id,
      ),
    ).toMatchObject({ outcome: "removed" });
    expect(await list()).toEqual({ outcome: "found", items: [] });
    expect(await read()).toEqual({ outcome: "not-found" });
    expect(
      await reserveServiceOrderAttachment(client, dispatcher, {
        ...input,
        id: randomUUID(),
      }),
    ).toMatchObject({ outcome: "reserved" });
  });

  it("fences expired uploads before cleanup and rejects stale claims", async () => {
    const draft = await newOrderInput(owner);
    const input = {
      orderId: draft.id,
      id: randomUUID(),
      fileName: "Synthetic.pdf",
      contentType: "application/pdf",
      byteSize: 1024,
    };
    const pending = await reserveServiceOrderAttachment(client, owner, input);
    if (pending.outcome !== "reserved") throw new Error("Missing reservation");
    const ready = await reserveServiceOrderAttachment(client, owner, {
      ...input,
      id: randomUUID(),
    });
    if (ready.outcome !== "reserved") throw new Error("Missing reservation");
    await publishServiceOrderAttachment(client, owner, {
      ...input,
      id: ready.id,
      storageKey: ready.storageKey,
    });
    await client.$executeRaw`
      UPDATE service_order_attachments
      SET created_at = now() - interval '20 minutes',
          cleanup_after = now() - interval '10 minutes'
      WHERE id IN (${pending.id}::uuid, ${ready.id}::uuid)
    `;
    const batches = await Promise.all([
      claimOrderAttachmentCleanup(client, 20),
      claimOrderAttachmentCleanup(competitor, 20),
    ]);
    const claims = batches.flat();
    expect(claims.filter(({ id }) => id === pending.id)).toHaveLength(1);
    expect(claims.some(({ id }) => id === ready.id)).toBe(false);
    const claim = claims.find(({ id }) => id === pending.id);
    if (!claim) throw new Error("Missing cleanup claim");
    expect(
      await publishServiceOrderAttachment(client, owner, {
        ...input,
        storageKey: pending.storageKey,
      }),
    ).toEqual({ outcome: "conflict" });
    expect(await deferOrderAttachmentCleanup(client, claim)).toBe(true);
    await client.$executeRaw`
      UPDATE service_order_attachments SET cleanup_after = now()
      WHERE id = ${pending.id}::uuid
    `;
    const next = (await claimOrderAttachmentCleanup(client, 20)).find(
      ({ id }) => id === pending.id,
    );
    if (!next) throw new Error("Missing retry claim");
    expect(next.attempts).toBe(claim.attempts + 1);
    expect(await completeOrderAttachmentCleanup(client, claim)).toBe(false);
    expect(await completeOrderAttachmentCleanup(client, next)).toBe(true);
    const row = await client.serviceOrderAttachment.findUniqueOrThrow({
      where: { id: pending.id },
    });
    expect(row.removedAt).not.toBeNull();
    expect(row.cleanupCompletedAt).not.toBeNull();
  });

  it("creates private notes without changing the order revision", async () => {
    const draft = await newOrderInput(owner);
    const input = {
      orderId: draft.id,
      requestId: randomUUID(),
      body: "  Synthetic private note\r\nSecond line  ",
    };
    const [first, replay] = await Promise.all([
      createServiceOrderNote(client, owner, input),
      createServiceOrderNote(competitor, owner, input),
    ]);
    if (first.outcome !== "created") throw new Error("Missing private note");
    expect(first.note).toMatchObject({
      body: "Synthetic private note\nSecond line",
      author: { firstName: "Synthetic", lastName: "Author" },
    });
    expect(replay).toEqual(first);
    expect(
      await client.serviceOrderNote.count({ where: { orderId: draft.id } }),
    ).toBe(1);
    expect(await readServiceOrder(client, owner, draft.id)).toMatchObject({
      outcome: "found",
      order: { revision: 0 },
    });
    expect(
      await createServiceOrderNote(client, owner, {
        ...input,
        body: "Different note",
      }),
    ).toEqual({ outcome: "conflict" });
    for (const body of [" ", "x".repeat(2001), "invalid\u0007text"]) {
      expect(
        await createServiceOrderNote(client, owner, {
          ...input,
          requestId: randomUUID(),
          body,
        }),
      ).toEqual({ outcome: "invalid" });
    }
    const driver = await profile("DRIVER");
    expect(await createServiceOrderNote(client, driver, input)).toEqual({
      outcome: "denied",
    });
    expect(await createServiceOrderNote(client, dispatcher, input)).toEqual({
      outcome: "not-found",
    });
    const foreign = await profile("COMPANY_OWNER");
    await client.company.create({
      data: { ownerUserId: foreign, name: "Foreign notes company" },
    });
    expect(await createServiceOrderNote(client, foreign, input)).toEqual({
      outcome: "not-found",
    });
    expect(await listServiceOrderNotes(client, owner, draft.id)).toEqual({
      outcome: "found",
      items: [first.note],
      hasMore: false,
      nextBeforeId: null,
    });
    expect(await listServiceOrderNotes(client, foreign, draft.id)).toEqual({
      outcome: "not-found",
    });
    expect(await listServiceOrderNotes(client, dispatcher, draft.id)).toEqual({
      outcome: "not-found",
    });
    expect(await listServiceOrderNotes(client, driver, draft.id)).toEqual({
      outcome: "denied",
    });
    const events = await client.outboxEvent.findMany({
      where: { aggregateId: draft.id },
    });
    expect(JSON.stringify(events)).not.toContain("Synthetic private note");
    expect(
      await client.serviceOrderHistory.count({ where: { orderId: draft.id } }),
    ).toBe(1);
    await expect(
      client.$executeRaw`
        INSERT INTO service_order_notes
          (id, order_id, author_user_id, request_id, body)
        VALUES (${randomUUID()}::uuid, ${draft.id}::uuid, ${owner},
          ${randomUUID()}::uuid, ' ')
      `,
    ).rejects.toMatchObject(sqlError("23514"));
  });

  it("edits and deletes only the current private note revision", async () => {
    const draft = await newOrderInput(owner);
    const input = {
      orderId: draft.id,
      requestId: randomUUID(),
      body: "Original private note",
    };
    const created = await createServiceOrderNote(client, owner, input);
    if (created.outcome !== "created") throw new Error("Missing note");
    const target = { orderId: draft.id, noteId: created.note.id, revision: 0 };
    const edit = { ...target, action: "edit" as const, body: "First edit" };
    expect(await changeServiceOrderNote(client, dispatcher, edit)).toEqual({
      outcome: "not-found",
    });
    const [first, second] = await Promise.all([
      changeServiceOrderNote(client, owner, edit),
      changeServiceOrderNote(competitor, owner, {
        ...edit,
        body: "Second edit",
      }),
    ]);
    expect([first.outcome, second.outcome].sort()).toEqual([
      "conflict",
      "updated",
    ]);
    const current = await client.serviceOrderNote.findUniqueOrThrow({
      where: { id: target.noteId },
    });
    expect(current.revision).toBe(1);
    expect(current.editedAt).not.toBeNull();
    expect(["First edit", "Second edit"]).toContain(current.body);
    expect(
      await changeServiceOrderNote(client, owner, {
        ...edit,
        revision: 1,
        body: current.body,
      }),
    ).toEqual({ outcome: "updated", id: target.noteId, revision: 1 });
    const remove = { ...target, action: "delete" as const, revision: 1 };
    expect(
      await changeServiceOrderNote(client, owner, { ...remove, revision: 0 }),
    ).toEqual({ outcome: "conflict" });
    expect(await changeServiceOrderNote(client, dispatcher, remove)).toEqual({
      outcome: "not-found",
    });
    const deleted = await changeServiceOrderNote(client, owner, remove);
    expect(deleted).toEqual({
      outcome: "deleted",
      id: target.noteId,
      revision: 2,
    });
    expect(await changeServiceOrderNote(competitor, owner, remove)).toEqual(
      deleted,
    );
    expect(
      await client.serviceOrderNote.findUniqueOrThrow({
        where: { id: target.noteId },
      }),
    ).toMatchObject({ body: "", revision: 2, deletedAt: expect.any(Date) });
    expect(await listServiceOrderNotes(client, owner, draft.id)).toEqual({
      outcome: "found",
      items: [],
      hasMore: false,
      nextBeforeId: null,
    });
    expect(await createServiceOrderNote(client, owner, input)).toEqual({
      outcome: "conflict",
    });
    expect(await readServiceOrder(client, owner, draft.id)).toMatchObject({
      outcome: "found",
      order: { revision: 0 },
    });
    expect(
      await client.serviceOrderHistory.count({ where: { orderId: draft.id } }),
    ).toBe(1);
  });

  it("paginates notes sharing a timestamp without duplication", async () => {
    const draft = await newOrderInput(owner);
    const createdAt = new Date("2020-01-01T00:00:00.000Z");
    const notes = Array.from({ length: 51 }, () => ({
      id: randomUUID(),
      orderId: draft.id,
      authorUserId: owner,
      requestId: randomUUID(),
      body: "Private fixture",
      createdAt,
    }));
    await client.serviceOrderNote.createMany({ data: notes });
    const ids = notes
      .map((note) => note.id)
      .sort()
      .reverse();
    const first = await listServiceOrderNotes(client, owner, draft.id);
    if (first.outcome !== "found" || !first.nextBeforeId) {
      throw new Error("Missing notes cursor");
    }
    expect(first.hasMore).toBe(true);
    expect(first.items.map((note) => note.id)).toEqual(ids.slice(0, 50));
    expect(
      await createServiceOrderNote(competitor, owner, {
        orderId: draft.id,
        requestId: randomUUID(),
        body: "Newer note",
      }),
    ).toMatchObject({ outcome: "created" });
    expect(
      await changeServiceOrderNote(client, owner, {
        orderId: draft.id,
        noteId: first.nextBeforeId,
        revision: 0,
        action: "delete",
      }),
    ).toMatchObject({ outcome: "deleted" });
    const older = await listServiceOrderNotes(
      client,
      owner,
      draft.id,
      first.nextBeforeId,
    );
    expect(older).toMatchObject({
      outcome: "found",
      items: [{ id: ids[50] }],
      hasMore: false,
      nextBeforeId: null,
    });
    const other = await newOrderInput(owner);
    expect(
      await listServiceOrderNotes(client, owner, other.id, first.nextBeforeId),
    ).toEqual({ outcome: "not-found" });
  });

  it("paginates private order history by stable revision boundaries", async () => {
    const draft = await newOrderInput(owner);
    const orderId = draft.id;
    await client.$transaction([
      client.serviceOrderHistory.createMany({
        data: Array.from({ length: 50 }, (_, index) => ({
          orderId,
          revision: index + 1,
          kind: "UPDATED",
          actorUserId: owner,
        })),
      }),
      client.serviceOrder.update({
        where: { id: orderId },
        data: { revision: 50 },
      }),
    ]);
    const first = await listServiceOrderHistory(client, owner, orderId);
    if (first.outcome !== "found" || first.nextBeforeRevision === null) {
      throw new Error("Missing first history page");
    }
    expect(first.hasMore).toBe(true);
    expect(first.items.map(({ revision }) => revision)).toEqual(
      Array.from({ length: 50 }, (_, index) => 50 - index),
    );
    expect(first.nextBeforeRevision).toBe(1);
    expect(first.items[0]).toMatchObject({
      kind: "UPDATED",
      actor: { firstName: "Synthetic", lastName: "Author" },
    });
    expect(JSON.stringify(first)).not.toContain(owner);
    expect(JSON.stringify(first)).not.toContain("actorUserId");
    expect(
      await saveServiceOrderDraft(competitor, owner, {
        id: orderId,
        revision: 50,
        snapshot: incompleteSnapshot(),
      }),
    ).toMatchObject({ outcome: "saved", revision: 51 });
    const second = await listServiceOrderHistory(
      client,
      owner,
      orderId,
      first.nextBeforeRevision,
    );
    expect(second).toMatchObject({
      outcome: "found",
      items: [{ revision: 0, kind: "CREATED" }],
      hasMore: false,
      nextBeforeRevision: null,
    });
    const latest = await listServiceOrderHistory(client, owner, orderId);
    if (latest.outcome !== "found") throw new Error("Missing latest history");
    expect(latest.items[0]?.revision).toBe(51);
    expect(await listServiceOrderHistory(client, owner, orderId, 0)).toEqual({
      outcome: "found",
      items: [],
      hasMore: false,
      nextBeforeRevision: null,
    });
    expect(await listServiceOrderHistory(client, owner, orderId, -1)).toEqual({
      outcome: "invalid",
    });
    expect(await listServiceOrderHistory(client, dispatcher, orderId)).toEqual({
      outcome: "not-found",
    });
    expect(await listServiceOrderHistory(client, owner, randomUUID())).toEqual({
      outcome: "not-found",
    });
    const otherOwner = await profile("COMPANY_OWNER");
    await client.company.create({
      data: { ownerUserId: otherOwner, name: "Other history company" },
    });
    expect(await listServiceOrderHistory(client, otherOwner, orderId)).toEqual({
      outcome: "not-found",
    });
    const driver = await profile("DRIVER");
    expect(await listServiceOrderHistory(client, driver, orderId)).toEqual({
      outcome: "denied",
    });
    const market = await newOrderInput(dispatcher, "MARKETPLACE");
    expect(
      await listServiceOrderHistory(client, dispatcher, market.id),
    ).toMatchObject({
      outcome: "found",
      items: [{ revision: 0, kind: "CREATED" }],
    });
    expect(await listServiceOrderHistory(client, owner, market.id)).toEqual({
      outcome: "not-found",
    });
  });

  it("lists only active categories present in the relevant fleet and region", async () => {
    const otherOwner = await profile("COMPANY_OWNER");
    await client.company.create({
      data: { ownerUserId: otherOwner, name: "Empty company" },
    });
    const emptyRegion = await client.region.create({
      data: { countryCode: "RU", source, sourceId: "2", name: "Empty" },
    });
    const own = await listServiceOrderCategories(client, owner, regionId);
    const market = await listServiceOrderCategories(
      client,
      dispatcher,
      regionId,
    );
    for (const result of [own, market]) {
      if (result.outcome !== "found") throw new Error("Missing catalog");
      expect(result.items.map(({ id }) => id).sort()).toEqual(
        [categoryId, secondCategoryId].sort(),
      );
      expect(result.hasMore).toBe(false);
    }
    expect(
      await listServiceOrderCategories(client, otherOwner, regionId),
    ).toEqual({ outcome: "found", items: [], hasMore: false });
    expect(
      await listServiceOrderCategories(client, dispatcher, emptyRegion.id),
    ).toEqual({ outcome: "found", items: [], hasMore: false });

    await client.equipmentCategory.update({
      where: { id: secondCategoryId },
      data: { active: false },
    });
    try {
      const filtered = await listServiceOrderCategories(
        client,
        dispatcher,
        regionId,
      );
      expect(filtered).toMatchObject({
        outcome: "found",
        items: [{ id: categoryId }],
        hasMore: false,
      });
      const draft = await newOrderInput(dispatcher, "MARKETPLACE");
      expect(await saveServiceOrder(client, dispatcher, draft)).toEqual({
        outcome: "invalid-catalog",
      });
    } finally {
      await client.equipmentCategory.update({
        where: { id: secondCategoryId },
        data: { active: true },
      });
    }
  });

  it("duplicates only the author's saved version into a new private draft", async () => {
    const original = await newOrderInput(owner);
    expect(
      await saveServiceOrder(client, owner, { ...original, submit: true }),
    ).toMatchObject({ outcome: "saved", revision: 1, status: "SUBMITTED" });
    const input = {
      id: original.id,
      revision: 1,
      requestId: randomUUID(),
    };
    expect(await duplicateServiceOrder(client, dispatcher, input)).toEqual({
      outcome: "not-found",
    });
    expect(
      await duplicateServiceOrder(client, owner, { ...input, revision: 0 }),
    ).toEqual({ outcome: "conflict" });
    const [copy, replay] = await Promise.all([
      duplicateServiceOrder(client, owner, input),
      duplicateServiceOrder(competitor, owner, input),
    ]);
    if (copy.outcome !== "resolved") throw new Error("Missing duplicate");
    expect(copy).toMatchObject({ revision: 0, status: "DRAFT" });
    expect(copy.id).not.toBe(original.id);
    expect(replay).toEqual(copy);
    expect(
      await createServiceOrderDraft(client, owner, input.requestId),
    ).toEqual({ outcome: "conflict" });
    expect(
      await duplicateServiceOrder(client, owner, { ...input, revision: 0 }),
    ).toEqual({ outcome: "conflict" });
    const source = await client.serviceOrder.findUniqueOrThrow({
      where: { id: original.id },
      include: { lines: { orderBy: { position: "asc" } } },
    });
    const cloned = await client.serviceOrder.findUniqueOrThrow({
      where: { id: copy.id },
      include: { lines: { orderBy: { position: "asc" } } },
    });
    expect(source).toMatchObject({ status: "SUBMITTED", revision: 1 });
    expect(cloned).toMatchObject({
      duplicateSourceId: original.id,
      duplicateSourceRevision: 1,
      status: "DRAFT",
      revision: 0,
      plannedTotalRub: null,
      submittedAt: null,
      archivedAt: null,
      address: source.address,
      regionId: source.regionId,
      contactPhone: source.contactPhone,
    });
    expect(cloned.lines).toHaveLength(source.lines.length);
    for (const [index, line] of cloned.lines.entries()) {
      const prior = source.lines[index];
      if (!prior) throw new Error("Missing original line");
      expect(line).toMatchObject({
        ...prior,
        id: expect.any(String),
        orderId: copy.id,
      });
      expect(line.id).not.toBe(prior.id);
    }
    expect(
      await client.serviceOrderHistory.findMany({
        where: { orderId: copy.id },
        select: { kind: true, revision: true },
      }),
    ).toEqual([{ kind: "CREATED", revision: 0 }]);
    expect(
      await client.serviceOrderAttachment.count({
        where: { orderId: copy.id },
      }),
    ).toBe(0);
    expect(
      await client.serviceOrderNote.count({ where: { orderId: copy.id } }),
    ).toBe(0);
    expect(
      await client.serviceOrderLabelLink.count({ where: { orderId: copy.id } }),
    ).toBe(0);
  });

  it("creates private templates and resolves a new draft exactly once", async () => {
    const snapshot = incompleteSnapshot();
    const input = {
      requestId: randomUUID(),
      name: " Synthetic template ",
      snapshot,
    };
    const [created, replay] = await Promise.all([
      createServiceOrderTemplate(client, owner, input),
      createServiceOrderTemplate(competitor, owner, input),
    ]);
    if (created.outcome !== "created") throw new Error("Missing template");
    const template = created.template;
    expect(template).toMatchObject({
      id: input.requestId,
      name: "Synthetic template",
      revision: 0,
    });
    expect(replay).toEqual(created);
    expect(
      await createServiceOrderTemplate(client, owner, {
        ...input,
        name: "Different template",
      }),
    ).toEqual({ outcome: "conflict" });
    expect(
      await createServiceOrderTemplate(client, dispatcher, {
        ...input,
        requestId: randomUUID(),
      }),
    ).toEqual({ outcome: "invalid" });
    expect(await listServiceOrderTemplates(client, dispatcher, 0)).toEqual({
      outcome: "found",
      items: [],
      hasMore: false,
    });
    const list = await listServiceOrderTemplates(client, owner, 0);
    expect(list).toMatchObject({
      outcome: "found",
      items: [template],
      hasMore: false,
    });
    expect(JSON.stringify(list)).not.toContain(snapshot.contactName);
    const use = { id: template.id, revision: 0, requestId: randomUUID() };
    expect(
      await createServiceOrderFromTemplate(client, dispatcher, use),
    ).toEqual({ outcome: "not-found" });
    expect(
      await createServiceOrderFromTemplate(client, owner, {
        ...use,
        revision: 1,
      }),
    ).toEqual({ outcome: "conflict" });
    const [draft, again] = await Promise.all([
      createServiceOrderFromTemplate(client, owner, use),
      createServiceOrderFromTemplate(competitor, owner, use),
    ]);
    if (draft.outcome !== "resolved")
      throw new Error("Missing draft from template");
    expect(again).toEqual(draft);
    expect(draft).toMatchObject({
      source: "COMPANY",
      status: "DRAFT",
      revision: 0,
    });
    expect(await createServiceOrderDraft(client, owner, use.requestId)).toEqual(
      { outcome: "conflict" },
    );
    expect(
      await duplicateServiceOrder(client, owner, {
        id: draft.id,
        revision: 0,
        requestId: use.requestId,
      }),
    ).toEqual({ outcome: "conflict" });
    expect(await readServiceOrderDraft(client, owner, draft.id)).toMatchObject({
      outcome: "found",
      revision: 0,
      snapshot,
    });
    expect(
      await client.serviceOrder.findUniqueOrThrow({
        where: { id: draft.id },
        include: { lines: true, history: true },
      }),
    ).toMatchObject({
      templateId: template.id,
      templateRevision: 0,
      plannedTotalRub: null,
      submittedAt: null,
      lines: [],
      history: [{ kind: "CREATED", revision: 0 }],
    });
    expect(
      await changeServiceOrderTemplate(client, dispatcher, {
        action: "archive",
        id: template.id,
        revision: 0,
      }),
    ).toEqual({ outcome: "not-found" });
    expect(
      await changeServiceOrderTemplate(client, owner, {
        action: "rename",
        id: template.id,
        revision: 0,
        name: "Renamed",
      }),
    ).toEqual({ outcome: "saved", id: template.id, revision: 1 });
    expect(await createServiceOrderFromTemplate(client, owner, use)).toEqual(
      draft,
    );
    expect(
      await createServiceOrderFromTemplate(client, owner, {
        ...use,
        requestId: randomUUID(),
      }),
    ).toEqual({ outcome: "conflict" });
    expect(
      await changeServiceOrderTemplate(client, owner, {
        action: "archive",
        id: template.id,
        revision: 0,
      }),
    ).toEqual({ outcome: "conflict" });
    expect(
      await changeServiceOrderTemplate(client, owner, {
        action: "archive",
        id: template.id,
        revision: 1,
      }),
    ).toEqual({ outcome: "saved", id: template.id, revision: 2 });
    expect(await listServiceOrderTemplates(client, owner, 0)).toEqual({
      outcome: "found",
      items: [],
      hasMore: false,
    });
    expect(
      await createServiceOrderFromTemplate(client, owner, {
        id: template.id,
        revision: 2,
        requestId: randomUUID(),
      }),
    ).toEqual({ outcome: "not-found" });
    expect(await createServiceOrderFromTemplate(client, owner, use)).toEqual(
      draft,
    );
    expect(await readServiceOrderDraft(client, owner, draft.id)).toMatchObject({
      outcome: "found",
      snapshot,
    });
  });

  it("serializes recurring series processing and preserves independent drafts and missed occurrences", async () => {
    const seriesOwner = await profile("COMPANY_OWNER");
    await client.company.create({
      data: { ownerUserId: seriesOwner, name: "Synthetic series company" },
    });
    const [clock] = await client.$queryRaw<
      { now: Date }[]
    >`SELECT clock_timestamp() AS now`;
    if (!clock) throw new Error("Missing test database clock");
    const date = (delta: number) =>
      new Date(+clock.now + delta * 86_400_000).toISOString().slice(0, 10);
    const yesterday = date(-1);
    const tomorrow = date(1);
    const period = {
      start: `${yesterday}T08:00`,
      end: `${yesterday}T16:00`,
      timeZone: "UTC",
    };
    const snapshot = incompleteSnapshot();
    const source = {
      ...snapshot,
      period,
      lines: snapshot.lines.map((line) => ({ ...line, period })),
    };
    const template = await createServiceOrderTemplate(client, seriesOwner, {
      requestId: randomUUID(),
      name: "Synthetic series source",
      snapshot: source,
    });
    if (template.outcome !== "created")
      throw new Error("Missing series template");
    const input = {
      requestId: randomUUID(),
      templateId: template.template.id,
      templateRevision: 0,
      name: "Synthetic recurrence",
      frequency: "DAILY" as const,
      weekdays: [],
      monthDay: null,
      startDate: tomorrow,
      endDate: tomorrow,
      leadDays: 1,
    };
    const [created, replay] = await Promise.all([
      createServiceOrderSeries(client, seriesOwner, input),
      createServiceOrderSeries(competitor, seriesOwner, input),
    ]);
    if (created.outcome !== "created") throw new Error("Missing order series");
    expect(replay).toEqual(created);
    const id = created.series.id;
    expect(created.series).toMatchObject({
      id: input.requestId,
      state: "ACTIVE",
      nextDate: tomorrow,
      anchorDate: yesterday,
      revision: 0,
    });
    expect(
      await createServiceOrderSeries(client, seriesOwner, {
        ...input,
        name: "Other name",
      }),
    ).toEqual({ outcome: "conflict" });
    expect(
      await createServiceOrderSeries(client, dispatcher, {
        ...input,
        requestId: randomUUID(),
      }),
    ).toEqual({ outcome: "not-found" });
    expect(await listServiceOrderSeries(client, owner, 0)).toEqual({
      outcome: "found",
      items: [],
      hasMore: false,
    });
    expect(await listServiceOrderOccurrences(client, owner, id, 0)).toEqual({
      outcome: "not-found",
    });
    expect(
      await changeServiceOrderSeries(client, owner, {
        id,
        revision: 0,
        action: "pause",
      }),
    ).toEqual({ outcome: "not-found" });
    expect(
      await changeServiceOrderSeries(client, seriesOwner, {
        id,
        revision: 0,
        action: "pause",
      }),
    ).toMatchObject({
      outcome: "saved",
      series: { state: "PAUSED", revision: 1 },
    });
    expect(await processServiceOrderSeries(client, id)).toEqual({
      outcome: "ignored",
    });
    expect(
      await changeServiceOrderSeries(client, seriesOwner, {
        id,
        revision: 0,
        action: "resume",
      }),
    ).toEqual({ outcome: "conflict" });
    expect(
      await changeServiceOrderSeries(client, seriesOwner, {
        id,
        revision: 1,
        action: "edit",
        settings: { ...input, name: "Renamed series" },
      }),
    ).toMatchObject({
      outcome: "saved",
      series: { state: "PAUSED", name: "Renamed series", revision: 2 },
    });
    expect(
      await changeServiceOrderSeries(client, seriesOwner, {
        id,
        revision: 2,
        action: "resume",
      }),
    ).toMatchObject({
      outcome: "saved",
      series: { state: "ACTIVE", revision: 3 },
    });
    // The series owns its own immutable snapshot even after the source is archived.
    expect(
      await changeServiceOrderTemplate(client, seriesOwner, {
        action: "archive",
        id: template.template.id,
        revision: 0,
      }),
    ).toMatchObject({ outcome: "saved" });
    const results = await Promise.all([
      processServiceOrderSeries(client, id),
      processServiceOrderSeries(competitor, id),
    ]);
    expect(results).toContainEqual({ outcome: "processed", state: "CREATED" });
    expect(results).toContainEqual({ outcome: "ignored" });
    const occurrences = await listServiceOrderOccurrences(
      client,
      seriesOwner,
      id,
      0,
    );
    if (occurrences.outcome !== "found")
      throw new Error("Missing series occurrences");
    expect(occurrences).toMatchObject({
      series: { state: "FINISHED", nextDate: null, revision: 3 },
      items: [
        {
          occurrenceDate: tomorrow,
          state: "CREATED",
          reason: null,
          seriesRevision: 3,
        },
      ],
      hasMore: false,
    });
    expect(occurrences.items).toHaveLength(1);
    const occurrence = occurrences.items[0];
    if (!occurrence?.orderId) throw new Error("Missing recurring draft");
    const draft = await client.serviceOrder.findUniqueOrThrow({
      where: { id: occurrence.orderId },
      include: { history: true, lines: true },
    });
    expect(draft).toMatchObject({
      occurrenceId: occurrence.id,
      templateId: null,
      status: "DRAFT",
      revision: 0,
      plannedTotalRub: null,
      submittedAt: null,
      history: [{ kind: "CREATED" }],
      lines: [],
    });
    expect(
      await readServiceOrderDraft(client, seriesOwner, draft.id),
    ).toMatchObject({
      outcome: "found",
      snapshot: {
        address: source.address,
        period: {
          start: `${tomorrow}T08:00:00.000`,
          end: `${tomorrow}T16:00:00.000`,
          timeZone: "UTC",
        },
      },
    });
    expect(
      await createServiceOrderDraft(
        client,
        seriesOwner,
        draft.creationRequestId,
      ),
    ).toEqual({ outcome: "conflict" });
    expect(await readServiceOrderDraft(client, owner, draft.id)).toEqual({
      outcome: "not-found",
    });
    expect(
      await changeServiceOrderSeries(client, seriesOwner, {
        id,
        revision: 3,
        action: "resume",
      }),
    ).toEqual({ outcome: "conflict" });
    const missedTemplate = await createServiceOrderTemplate(
      client,
      seriesOwner,
      {
        requestId: randomUUID(),
        name: "Synthetic missed source",
        snapshot: source,
      },
    );
    if (missedTemplate.outcome !== "created")
      throw new Error("Missing missed template");
    const missed = await createServiceOrderSeries(client, seriesOwner, {
      ...input,
      requestId: randomUUID(),
      templateId: missedTemplate.template.id,
    });
    if (missed.outcome !== "created") throw new Error("Missing missed series");
    // Test-only fixture simulates an executor outage, not a production clock change.
    await client.serviceOrderSeries.update({
      where: { id: missed.series.id },
      data: {
        startDate: new Date(`${yesterday}T00:00:00Z`),
        endDate: new Date(`${yesterday}T00:00:00Z`),
        nextDate: new Date(`${yesterday}T00:00:00Z`),
        nextCheckAt: new Date(+clock.now - 1000),
      },
    });
    expect(await processServiceOrderSeries(client, missed.series.id)).toEqual({
      outcome: "processed",
      state: "MISSED",
    });
    expect(
      await listServiceOrderOccurrences(
        client,
        seriesOwner,
        missed.series.id,
        0,
      ),
    ).toMatchObject({
      series: { state: "FINISHED" },
      items: [{ state: "MISSED", reason: "START_PASSED", orderId: null }],
      hasMore: false,
    });
    const stopped = await createServiceOrderSeries(client, seriesOwner, {
      ...input,
      requestId: randomUUID(),
      templateId: missedTemplate.template.id,
    });
    if (stopped.outcome !== "created")
      throw new Error("Missing stopped series");
    expect(
      await changeServiceOrderSeries(client, seriesOwner, {
        id: stopped.series.id,
        revision: 0,
        action: "stop",
      }),
    ).toMatchObject({
      outcome: "saved",
      series: { state: "STOPPED", nextDate: null },
    });
    expect(await processServiceOrderSeries(client, stopped.series.id)).toEqual({
      outcome: "ignored",
    });
  });

  it("duplicates an archived incomplete draft without changing its snapshot", async () => {
    const draft = await newOrderInput(owner);
    const snapshot = incompleteSnapshot();
    expect(
      await saveServiceOrderDraft(client, owner, {
        id: draft.id,
        revision: 0,
        snapshot,
      }),
    ).toMatchObject({ outcome: "saved", revision: 1 });
    expect(
      await changeServiceOrderArchive(client, owner, {
        id: draft.id,
        revision: 1,
        archived: true,
      }),
    ).toMatchObject({ outcome: "saved", revision: 2 });
    const copy = await duplicateServiceOrder(client, owner, {
      id: draft.id,
      revision: 2,
      requestId: randomUUID(),
    });
    if (copy.outcome !== "resolved") throw new Error("Missing duplicate");
    expect(await readServiceOrderDraft(client, owner, copy.id)).toMatchObject({
      outcome: "found",
      revision: 0,
      snapshot,
    });
    expect(await readServiceOrderDraft(client, owner, draft.id)).toEqual({
      outcome: "conflict",
    });
  });

  it("binds Telegram orders to live linked roles and the existing database service", async () => {
    const linkedOwner = await profile("COMPANY_OWNER");
    const linkedDispatcher = await profile("DISPATCHER");
    const driver = await profile("DRIVER");
    const linkedCompany = await client.company.create({
      data: { ownerUserId: linkedOwner, name: "Synthetic Telegram company" },
    });
    await client.companyRegion.create({
      data: { companyId: linkedCompany.id, regionId },
    });
    await client.companyEquipment.create({
      data: {
        companyId: linkedCompany.id,
        categoryId,
        brand: "Test",
        model: "Machine",
        registrationNumber: "Synthetic Telegram",
      },
    });
    const link = async (userId: string) => {
      const telegramId = String(randomInt(1000000000, 9999999999));
      await client.$transaction(async (tx) => {
        const user = await tx.user.update({
          where: { id: userId },
          data: {
            username: `t_${randomUUID().replaceAll("-", "").slice(0, 16)}`,
          },
          select: {
            telegramLinkRevision: true,
            credentialRevision: true,
            email: true,
          },
        });
        await tx.account.create({
          data: {
            id: randomUUID(),
            userId,
            providerId: "credential",
            accountId: userId,
            password: "synthetic-hash",
          },
        });
        const sessionId = randomUUID();
        await tx.session.create({
          data: {
            id: sessionId,
            userId,
            token: randomUUID(),
            expiresAt: new Date(Date.now() + 60 * 60 * 1000),
            emailLoginProof: user.email,
            emailLoginRevision: user.credentialRevision,
          },
        });
        await tx.account.create({
          data: {
            id: randomUUID(),
            userId,
            providerId: "telegram",
            accountId: `bot:${telegramId}`,
            linkSessionId: sessionId,
            linkRevision: user.telegramLinkRevision,
          },
        });
      });
      permanentlyLinkedUsers.add(userId);
      return { chatType: "private", chatId: telegramId, userId: telegramId };
    };
    const ownerActor = await link(linkedOwner);
    const dispatcherActor = await link(linkedDispatcher);
    const driverActor = await link(driver);
    const databaseUrl = parseApiConfig({
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      DATABASE_URL: process.env.TEST_DATABASE_URL,
    }).DATABASE_URL;
    const auth = createAuthHttpRuntime(
      parseAuthConfig({
        NODE_ENV: "test",
        AUTH_BASE_URL: "http://127.0.0.1:4000",
        AUTH_WEB_ORIGIN: "https://movaro.test",
        AUTH_SECRET: "test-only-secret-0123456789-abcdefgh",
        SMTP_HOST: "127.0.0.1",
        SMTP_PORT: "1025",
        SMTP_SECURITY: "local",
        SMTP_FROM: "auth@movaro.test",
        AUTH_TELEGRAM_BOT_USERNAME: "synthetic_movaro_bot",
      }),
      databaseUrl,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      {
        executeOrder: (actor, command) =>
          executeOrderCommand(client, actor, command),
      },
    );
    const app = Fastify({ logger: false, trustProxy: false });
    const secret = "a".repeat(64);
    registerTelegramBotInternalRoute(app, auth, secret);
    const send = async (
      actor: typeof ownerActor,
      source: string,
      input: unknown,
    ) => {
      const response = await app.inject({
        method: "POST",
        url: TELEGRAM_BOT_INTERNAL_PATH,
        remoteAddress: "127.0.0.1",
        headers: {
          authorization: `Bearer ${secret}`,
          "content-type": "application/json",
        },
        payload: { action: "order-command", actor, source, input },
      });
      expect(response.statusCode).toBe(200);
      return response.json().result;
    };
    try {
      const request = { action: "create-draft", requestId: randomUUID() };
      expect(await send(driverActor, "COMPANY", request)).toBeNull();
      expect(await send(dispatcherActor, "COMPANY", request)).toBeNull();
      expect(await send(driverActor, "MARKETPLACE", request)).toBeNull();
      const dispatcherDraft = orderDraftCreatedOutput.parse(
        await send(dispatcherActor, "MARKETPLACE", request),
      );
      expect(dispatcherDraft).toMatchObject({
        source: "MARKETPLACE",
        status: "DRAFT",
        revision: 0,
      });
      expect(
        await send(ownerActor, "COMPANY", {
          action: "read",
          id: dispatcherDraft.id,
        }),
      ).toBeNull();
      const created = orderDraftCreatedOutput.parse(
        await send(ownerActor, "COMPANY", request),
      );
      expect(created).toMatchObject({
        source: "COMPANY",
        status: "DRAFT",
        revision: 0,
      });
      expect(await send(ownerActor, "COMPANY", request)).toEqual(created);
      expect(
        await send(dispatcherActor, "MARKETPLACE", {
          action: "read",
          id: created.id,
        }),
      ).toBeNull();
      const period = {
        startAt: "2030-01-15T08:00:00.000+03:00",
        endAt: "2030-01-15T16:00:00.000+03:00",
        timeZone: "Europe/Moscow",
      };
      const lines = [
        {
          categoryId,
          quantity: 2,
          period,
          tariff: { unit: "HOUR", rateRub: "1000.50" },
        },
      ];
      expect(
        await send(ownerActor, "COMPANY", {
          action: "quote",
          input: { sharedSchedule: true, lines },
        }),
      ).toMatchObject({ outcome: "calculated", totalRub: "16008.00" });
      const save = {
        action: "save",
        input: {
          id: created.id,
          source: "COMPANY",
          revision: 0,
          submit: true,
          regionId,
          address: "Synthetic Telegram site",
          sharedSchedule: true,
          lines,
          contactName: "Synthetic contact",
        },
      };
      expect(await send(ownerActor, "COMPANY", save)).toMatchObject({
        outcome: "saved",
        status: "SUBMITTED",
        revision: 1,
        plannedTotalRub: "16008.00",
      });
      expect(await send(ownerActor, "COMPANY", save)).toBeNull();
      const detail = await send(ownerActor, "COMPANY", {
        action: "read",
        id: created.id,
      });
      expect(detail).toMatchObject({
        outcome: "found",
        order: { id: created.id, status: "SUBMITTED" },
      });
      expect(detail.order).not.toHaveProperty("contactName");
      expect(detail.order).not.toHaveProperty("contactPhone");
      expect(detail.order).not.toHaveProperty("contactComment");
      await client.userProfile.update({
        where: { userId: linkedOwner },
        data: { status: "DEACTIVATED" },
      });
      expect(
        await send(ownerActor, "COMPANY", { action: "read", id: created.id }),
      ).toBeNull();
    } finally {
      await app.close();
      await auth.close();
    }
  });
});
