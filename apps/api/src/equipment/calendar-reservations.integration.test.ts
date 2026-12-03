import { randomUUID } from "node:crypto";
import { fleetCommandInput, fleetCommandOutput } from "@freight/auth/contracts";
import {
  archiveCompanyDocument,
  assignCompanyDriver,
  changeCompanyMaintenance,
  changeMaintenanceRule,
  claimDocumentCleanup,
  completeDocumentCleanup,
  createCompanyMaintenance,
  createDatabaseClient,
  createEquipmentUnavailability,
  createMaintenanceRule,
  type DatabaseClient,
  type DatabaseTransaction,
  type DocumentSubject,
  deferDocumentCleanup,
  endCompanyDriverMembership,
  findOwnedCalendarPairs,
  listCalendarEvents,
  listCompanyDocuments,
  listOwnedMaintenance,
  listOwnedMaintenanceRules,
  publishCompanyDocument,
  readCompanyDocumentFile,
  readOwnedDriverAvailability,
  readOwnedEquipmentAvailability,
  readOwnedEquipmentMeters,
  readOwnedMaintenance,
  recordEquipmentMeter,
  releaseEquipmentUnavailability,
  reserveCompanyDocument,
  scanDocumentExpiryReminders,
  scanMaintenanceReminders,
  setCompanyEquipmentStatus,
  setDriverCategoryRate,
  unassignCompanyDriver,
} from "@freight/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseApiConfig } from "../config/api-config.js";
import { executeFleetCommand } from "./fleet-service.js";

type Resource = { companyId: string; equipmentId: string };

function interval(day: number, start: number, end: number) {
  const date = new Date(Date.UTC(2030, 0, day));
  const at = (hour: number) =>
    new Date(date.getTime() + hour * 3_600_000).toISOString();
  return { start: at(start), end: at(end) };
}

async function insertEquipment(
  tx: DatabaseTransaction,
  resource: Resource,
  period: { start: string; end: string },
  kind: "BOOKING" | "UNAVAILABILITY" = "BOOKING",
) {
  const id = randomUUID();
  await tx.$executeRaw`
    INSERT INTO equipment_occupancies
      (id, company_id, equipment_id, kind, start_at, end_at, time_zone)
    VALUES
      (${id}::uuid, ${resource.companyId}::uuid, ${resource.equipmentId}::uuid,
       ${kind}::equipment_occupancy_kind, ${period.start}::timestamptz,
       ${period.end}::timestamptz, 'Europe/Moscow')
  `;
  return id;
}

async function insertDriver(
  tx: DatabaseTransaction,
  companyId: string,
  driverUserId: string,
  period: { start: string; end: string },
) {
  await tx.$executeRaw`
    INSERT INTO driver_bookings
      (id, company_id, driver_user_id, start_at, end_at, time_zone)
    VALUES
      (${randomUUID()}::uuid, ${companyId}::uuid, ${driverUserId},
       ${period.start}::timestamptz, ${period.end}::timestamptz, 'Europe/Moscow')
  `;
}

const sqlError = (code: string) => ({ code: "P2010", meta: { code } });

describe("Calendar reservation database constraints", () => {
  let client: DatabaseClient;
  let competitor: DatabaseClient;
  let first: Resource;
  let second: Resource;
  let driver: string;
  let otherDriver: string;
  const users: string[] = [];
  const companies: string[] = [];
  const prefix = randomUUID();

  async function profile(role: "COMPANY_OWNER" | "DRIVER") {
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
            timeZone: "UTC",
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
    driver = await profile("DRIVER");
    otherDriver = await profile("DRIVER");
    const category = await client.equipmentCategory.create({
      data: { nameRu: `${prefix} Техника`, nameEn: `${prefix} Equipment` },
    });
    async function resource() {
      const company = await client.company.create({
        data: {
          name: "Synthetic company",
          ownerUserId: await profile("COMPANY_OWNER"),
        },
      });
      companies.push(company.id);
      await client.companyDriver.create({
        data: { companyId: company.id, driverUserId: driver },
      });
      const machine = await client.companyEquipment.create({
        data: {
          companyId: company.id,
          categoryId: category.id,
          brand: "Test",
          model: "Machine",
          registrationNumber: "123",
        },
      });
      return { companyId: company.id, equipmentId: machine.id };
    }
    first = await resource();
    second = await resource();
    await client.companyDriver.create({
      data: { companyId: first.companyId, driverUserId: otherDriver },
    });
  });

  afterAll(async () => {
    if (!client) return;
    try {
      const companyId = { in: companies };
      await client.driverBooking.deleteMany({ where: { companyId } });
      await client.equipmentOccupancy.deleteMany({ where: { companyId } });
      const [rules, work, readings, documents] = await Promise.all([
        client.equipmentMaintenanceRule.findMany({
          where: { companyId },
          select: { id: true },
        }),
        client.equipmentMaintenance.findMany({
          where: { companyId },
          select: { id: true },
        }),
        client.equipmentMeterReading.findMany({
          where: { companyId },
          select: { id: true },
        }),
        client.companyDocument.findMany({
          where: { companyId },
          select: { id: true },
        }),
      ]);
      const aggregateId = {
        in: [...rules, ...work, ...readings, ...documents].map((row) => row.id),
      };
      await client.eventPublication.deleteMany({
        where: { event: { aggregateId } },
      });
      await client.outboxEvent.deleteMany({ where: { aggregateId } });
      await client.companyDocument.deleteMany({ where: { companyId } });
      await client.equipmentMeterReading.deleteMany({ where: { companyId } });
      await client.equipmentMaintenanceRule.deleteMany({
        where: { companyId },
      });
      await client.equipmentMaintenance.deleteMany({ where: { companyId } });
      await client.equipmentDriver.deleteMany({ where: { companyId } });
      await client.driverCategoryRate.deleteMany({ where: { companyId } });
      await client.companyDriver.deleteMany({ where: { companyId } });
      await client.companyEquipment.deleteMany({ where: { companyId } });
      await client.company.deleteMany({ where: { id: companyId } });
      await client.equipmentCategory.deleteMany({
        where: { nameRu: { startsWith: prefix } },
      });
      await client.userProfile.deleteMany({ where: { userId: { in: users } } });
      await client.user.deleteMany({ where: { id: { in: users } } });
    } finally {
      await Promise.all([client.$disconnect(), competitor.$disconnect()]);
    }
  });

  it("allows adjacent intervals and different machines but rejects overlapping bookings and repairs", async () => {
    const period = interval(1, 8, 14);
    const booking = await client.equipmentOccupancy.create({
      data: {
        ...first,
        kind: "BOOKING",
        startAt: new Date(period.start),
        endAt: new Date(period.end),
        timeZone: "Europe/Moscow",
      },
    });
    for (const overlap of [
      interval(1, 8, 14),
      interval(1, 10, 12),
      interval(1, 6, 9),
      interval(1, 13, 16),
      interval(1, 6, 16),
    ]) {
      await expect(
        insertEquipment(client, first, overlap),
      ).rejects.toMatchObject(sqlError("23P01"));
    }
    await expect(
      insertEquipment(client, first, interval(1, 12, 16), "UNAVAILABILITY"),
    ).rejects.toMatchObject(sqlError("23P01"));
    await insertEquipment(client, first, interval(1, 14, 18), "UNAVAILABILITY");
    await expect(
      insertEquipment(client, first, interval(1, 15, 17)),
    ).rejects.toMatchObject(sqlError("23P01"));
    await insertEquipment(client, second, period);

    await client.$executeRaw`
      UPDATE equipment_occupancies SET released_at = clock_timestamp()
      WHERE id = ${booking.id}::uuid
    `;
    await insertEquipment(client, first, period);
    const released = await client.equipmentOccupancy.findUniqueOrThrow({
      where: { id: booking.id },
    });
    expect(released.releasedAt).not.toBeNull();
    expect(released.startAt.toISOString()).toBe(period.start);
    expect(released.endAt.toISOString()).toBe(period.end);
  });

  it("enforces document subject, tenant, file and history constraints", async () => {
    const work = await client.equipmentMaintenance.create({
      data: {
        ...first,
        kind: "SERVICE",
        title: "Synthetic attachment work",
        timeZone: "UTC",
      },
    });

    async function insert(
      resource: {
        companyId: string;
        equipmentId?: string;
        driverUserId?: string;
        maintenanceId?: string;
      },
      options: {
        kind?: "DOCUMENT" | "PHOTO" | "RECEIPT";
        contentType?: string;
        byteSize?: number;
        storageKey?: string;
        expiresOn?: string;
        archivedAt?: string;
      } = {},
    ) {
      const id = randomUUID();
      const key = options.storageKey ?? `files/${randomUUID()}`;
      const kind = options.kind ?? "DOCUMENT";
      const document = kind === "DOCUMENT";
      await client.$executeRaw`
        INSERT INTO company_documents (
          id, company_id, equipment_id, driver_user_id, maintenance_id,
          kind, title, document_number, issued_on, expires_on, time_zone,
          storage_key, content_type, byte_size, archived_at
        ) VALUES (
          ${id}::uuid, ${resource.companyId}::uuid,
          ${resource.equipmentId ?? null}::uuid, ${resource.driverUserId ?? null},
          ${resource.maintenanceId ?? null}::uuid, ${kind}::company_document_kind,
          'Synthetic attachment', ${document ? "TEST-1" : null},
          ${document ? "2026-01-01" : null}::date,
          ${document ? (options.expiresOn ?? "2027-01-01") : null}::date,
          'UTC', ${key}, ${options.contentType ?? "application/pdf"},
          ${options.byteSize ?? 100}, ${options.archivedAt ?? null}::timestamptz
        )
      `;
      return { id, key };
    }

    const document = await insert(first);
    await insert({ companyId: first.companyId, driverUserId: driver });
    await insert({ ...first, maintenanceId: work.id }, { kind: "RECEIPT" });
    await insert(first, { kind: "PHOTO", contentType: "image/png" });

    await expect(insert({ companyId: first.companyId })).rejects.toMatchObject(
      sqlError("23514"),
    );
    await expect(
      insert({ ...first, driverUserId: driver }),
    ).rejects.toMatchObject(sqlError("23514"));
    await expect(
      insert({ companyId: second.companyId, equipmentId: first.equipmentId }),
    ).rejects.toMatchObject(sqlError("23503"));
    await expect(
      insert({ companyId: second.companyId, driverUserId: otherDriver }),
    ).rejects.toMatchObject(sqlError("23503"));
    await expect(
      insert({ ...second, maintenanceId: work.id }, { kind: "RECEIPT" }),
    ).rejects.toMatchObject(sqlError("23503"));
    await expect(
      insert(
        { companyId: first.companyId, maintenanceId: work.id },
        { kind: "RECEIPT" },
      ),
    ).rejects.toMatchObject(sqlError("23514"));
    await expect(
      insert(first, { expiresOn: "2025-01-01" }),
    ).rejects.toMatchObject(sqlError("23514"));
    await expect(insert(first, { kind: "PHOTO" })).rejects.toMatchObject(
      sqlError("23514"),
    );
    await expect(
      insert(first, { contentType: "text/html" }),
    ).rejects.toMatchObject(sqlError("23514"));
    for (const byteSize of [0, 10 * 1024 * 1024 + 1]) {
      await expect(insert(first, { byteSize })).rejects.toMatchObject(
        sqlError("23514"),
      );
    }
    await expect(
      insert(first, { storageKey: "files/../../invalid" }),
    ).rejects.toMatchObject(sqlError("23514"));
    await expect(
      insert(first, { storageKey: document.key }),
    ).rejects.toMatchObject(sqlError("23505"));
    await expect(
      insert(first, { archivedAt: "2030-01-01T00:00:00.000Z" }),
    ).rejects.toMatchObject(sqlError("23514"));

    await client.$executeRaw`
      UPDATE company_documents
      SET ready_at = clock_timestamp(), archived_at = clock_timestamp()
      WHERE id = ${document.id}::uuid
    `;
    const archived = await client.companyDocument.findUniqueOrThrow({
      where: { id: document.id },
    });
    expect(archived.readyAt).not.toBeNull();
    expect(archived.archivedAt).not.toBeNull();
    expect(archived.storageKey).toBe(document.key);
  });

  it("scopes document reads and publishes a replacement atomically", async () => {
    const { ownerUserId: owner } = await client.company.findUniqueOrThrow({
      where: { id: first.companyId },
      select: { ownerUserId: true },
    });
    const { ownerUserId: stranger } = await client.company.findUniqueOrThrow({
      where: { id: second.companyId },
      select: { ownerUserId: true },
    });
    const subject: DocumentSubject = {
      kind: "equipment",
      equipmentId: first.equipmentId,
    };
    const input = {
      id: randomUUID(),
      subject,
      metadata: {
        kind: "DOCUMENT" as const,
        title: "Synthetic registration",
        documentNumber: "TEST-123",
        issuedOn: "2026-01-01",
        expiresOn: "2027-01-01",
      },
      contentType: "application/pdf" as const,
      byteSize: 100,
    };
    expect(await reserveCompanyDocument(client, stranger, input)).toEqual({
      outcome: "not-found",
    });
    expect(await reserveCompanyDocument(client, driver, input)).toEqual({
      outcome: "denied",
    });
    const pending = await reserveCompanyDocument(client, owner, input);
    expect(pending.outcome).toBe("reserved");
    if (pending.outcome !== "reserved") throw new Error("Missing reservation");
    expect(await reserveCompanyDocument(client, owner, input)).toEqual({
      outcome: "conflict",
    });
    expect(await readCompanyDocumentFile(client, owner, pending.id)).toEqual({
      outcome: "not-found",
    });

    // A synthetic storage receipt isolates the DB lifecycle test.
    const receipt = {
      id: pending.id,
      storageKey: pending.storageKey,
      contentType: input.contentType,
      byteSize: input.byteSize,
    };
    expect(
      await publishCompanyDocument(client, owner, subject, {
        ...receipt,
        byteSize: 99,
      }),
    ).toEqual({ outcome: "conflict" });
    expect(
      await publishCompanyDocument(client, owner, subject, receipt),
    ).toEqual({ outcome: "saved", id: pending.id });
    expect(await readCompanyDocumentFile(client, stranger, pending.id)).toEqual(
      { outcome: "not-found" },
    );
    expect(await readCompanyDocumentFile(client, driver, pending.id)).toEqual({
      outcome: "not-found",
    });
    const assigned = {
      companyId: first.companyId,
      equipmentId: first.equipmentId,
      driverUserId: driver,
    };
    await client.equipmentDriver.create({ data: assigned });
    try {
      expect(
        await readCompanyDocumentFile(client, driver, pending.id),
      ).toMatchObject({ outcome: "found" });
      const list = await listCompanyDocuments(
        client,
        driver,
        first.companyId,
        subject,
      );
      expect(list).toMatchObject({ outcome: "found" });
      if (list.outcome !== "found") throw new Error("Missing document list");
      const entry = list.items.find((row) => row.id === pending.id);
      expect(entry).toMatchObject({ documentNumber: "TEST-123" });
      expect(entry).not.toHaveProperty("storageKey");
      expect(
        await archiveCompanyDocument(client, driver, subject, pending.id),
      ).toEqual({ outcome: "denied" });

      const replacement = await reserveCompanyDocument(client, owner, {
        ...input,
        id: randomUUID(),
      });
      if (replacement.outcome !== "reserved") {
        throw new Error("Missing replacement reservation");
      }
      expect(
        await publishCompanyDocument(
          client,
          owner,
          subject,
          {
            ...receipt,
            id: replacement.id,
            storageKey: replacement.storageKey,
          },
          pending.id,
        ),
      ).toEqual({ outcome: "saved", id: replacement.id });
      expect(await readCompanyDocumentFile(client, driver, pending.id)).toEqual(
        { outcome: "not-found" },
      );
      expect(
        await readCompanyDocumentFile(client, owner, pending.id),
      ).toMatchObject({
        outcome: "found",
        storageKey: pending.storageKey,
        document: { archivedAt: expect.any(String) },
      });
      expect(
        await readCompanyDocumentFile(client, driver, replacement.id),
      ).toMatchObject({ outcome: "found" });
      await client.equipmentDriver.updateMany({
        where: assigned,
        data: { endedAt: new Date() },
      });
      expect(
        await readCompanyDocumentFile(client, driver, replacement.id),
      ).toEqual({ outcome: "not-found" });
      expect(
        await archiveCompanyDocument(client, owner, subject, replacement.id),
      ).toEqual({ outcome: "saved", id: replacement.id });
    } finally {
      await client.equipmentDriver.deleteMany({ where: assigned });
    }
  });

  it("fences expired document reservations and retries cleanup safely", async () => {
    const { ownerUserId: owner } = await client.company.findUniqueOrThrow({
      where: { id: first.companyId },
      select: { ownerUserId: true },
    });
    const subject: DocumentSubject = {
      kind: "equipment",
      equipmentId: first.equipmentId,
    };
    const input = {
      id: randomUUID(),
      subject,
      metadata: { kind: "PHOTO" as const, title: "Synthetic expired upload" },
      contentType: "image/png" as const,
      byteSize: 100,
    };
    const expired = await reserveCompanyDocument(client, owner, input);
    if (expired.outcome !== "reserved") throw new Error("Missing reservation");
    const fresh = await reserveCompanyDocument(client, owner, {
      ...input,
      id: randomUUID(),
    });
    if (fresh.outcome !== "reserved") throw new Error("Missing reservation");
    const ready = await reserveCompanyDocument(client, owner, {
      ...input,
      id: randomUUID(),
    });
    if (ready.outcome !== "reserved") throw new Error("Missing reservation");
    const receipt = {
      contentType: input.contentType,
      byteSize: input.byteSize,
    };
    expect(
      await publishCompanyDocument(
        client,
        owner,
        subject,
        { ...receipt, id: ready.id, storageKey: ready.storageKey },
        randomUUID(),
      ),
    ).toEqual({ outcome: "conflict" });
    expect(await readCompanyDocumentFile(client, owner, ready.id)).toEqual({
      outcome: "not-found",
    });
    expect(
      await publishCompanyDocument(client, owner, subject, {
        ...receipt,
        id: ready.id,
        storageKey: ready.storageKey,
      }),
    ).toEqual({ outcome: "saved", id: ready.id });

    await client.$executeRaw`
      UPDATE company_documents
      SET created_at = clock_timestamp() - interval '20 minutes',
          cleanup_after = clock_timestamp() - interval '10 minutes'
      WHERE id IN (${expired.id}::uuid, ${ready.id}::uuid)
    `;
    const expiredReceipt = {
      ...receipt,
      id: expired.id,
      storageKey: expired.storageKey,
    };
    expect(
      await publishCompanyDocument(client, owner, subject, expiredReceipt),
    ).toEqual({ outcome: "conflict" });
    const claims = (
      await Promise.all([
        claimDocumentCleanup(client, 20),
        claimDocumentCleanup(competitor, 20),
      ])
    ).flat();
    expect(claims.filter((claim) => claim.id === expired.id)).toHaveLength(1);
    expect(claims.some((claim) => claim.id === fresh.id)).toBe(false);
    expect(claims.some((claim) => claim.id === ready.id)).toBe(false);
    const claim = claims.find((entry) => entry.id === expired.id);
    if (!claim) throw new Error("Missing expired claim");

    expect(await deferDocumentCleanup(client, claim)).toBe(true);
    await client.$executeRaw`
      UPDATE company_documents SET cleanup_after = clock_timestamp()
      WHERE id = ${expired.id}::uuid
    `;
    const next = (await claimDocumentCleanup(client, 20)).find(
      (entry) => entry.id === expired.id,
    );
    if (!next) throw new Error("Missing retry claim");
    expect(next.attempts).toBe(claim.attempts + 1);
    expect(await completeDocumentCleanup(client, claim)).toBe(false);
    expect(await completeDocumentCleanup(client, next)).toBe(true);
    const tombstone = await client.companyDocument.findUniqueOrThrow({
      where: { id: expired.id },
    });
    expect(tombstone.cleanupCompletedAt).toBeInstanceOf(Date);
    expect(tombstone.readyAt).toBeNull();
    expect(tombstone.storageKey).toBe(expired.storageKey);
    expect(
      await publishCompanyDocument(client, owner, subject, expiredReceipt),
    ).toEqual({ outcome: "conflict" });
    expect(await reserveCompanyDocument(client, owner, input)).toEqual({
      outcome: "conflict",
    });
  });

  it("isolates maintenance records and reserves the same equipment calendar", async () => {
    const work = await client.equipmentMaintenance.create({
      data: {
        ...first,
        kind: "SERVICE",
        title: "Synthetic service",
        timeZone: "UTC",
      },
    });
    const period = interval(25, 8, 12);
    const reserve = async (
      resource: Resource,
      kind: "BOOKING" | "UNAVAILABILITY",
      window: { start: string; end: string },
    ) => {
      const id = randomUUID();
      await client.$executeRaw`
        INSERT INTO equipment_occupancies
          (id, company_id, equipment_id, kind, start_at, end_at, time_zone, maintenance_id)
        VALUES
          (${id}::uuid, ${resource.companyId}::uuid, ${resource.equipmentId}::uuid,
           ${kind}::equipment_occupancy_kind, ${window.start}::timestamptz,
           ${window.end}::timestamptz, 'UTC', ${work.id}::uuid)
      `;
      return id;
    };
    await expect(
      reserve(second, "UNAVAILABILITY", period),
    ).rejects.toMatchObject(sqlError("23503"));
    await expect(reserve(first, "BOOKING", period)).rejects.toMatchObject(
      sqlError("23514"),
    );
    const id = await reserve(first, "UNAVAILABILITY", period);
    await expect(
      reserve(first, "UNAVAILABILITY", interval(25, 12, 14)),
    ).rejects.toMatchObject(sqlError("23505"));
    await expect(
      insertEquipment(client, first, interval(25, 9, 10)),
    ).rejects.toMatchObject(sqlError("23P01"));
    await insertEquipment(client, first, interval(25, 12, 13));
    const { ownerUserId } = await client.company.findUniqueOrThrow({
      where: { id: first.companyId },
      select: { ownerUserId: true },
    });
    expect(
      await releaseEquipmentUnavailability(
        client,
        ownerUserId,
        first.equipmentId,
        id,
      ),
    ).toEqual({ outcome: "not-found" });
    expect(
      await client.equipmentOccupancy.findUniqueOrThrow({ where: { id } }),
    ).toMatchObject({ releasedAt: null, maintenanceId: work.id });
    expect(
      await listCalendarEvents(client, ownerUserId, {
        view: "equipment",
        equipmentId: first.equipmentId,
        startAt: period.start,
        endAt: interval(25, 12, 14).end,
        offset: 0,
      }),
    ).toMatchObject({
      outcome: "found",
      items: expect.arrayContaining([
        expect.objectContaining({ id, maintenanceId: work.id }),
      ]),
    });
    await expect(
      client.$executeRaw`
        UPDATE equipment_maintenance SET status = 'COMPLETED'
        WHERE id = ${work.id}::uuid
      `,
    ).rejects.toMatchObject(sqlError("23514"));
    await expect(
      client.$executeRaw`
        UPDATE equipment_maintenance SET cost_rub = 'NaN'::numeric
        WHERE id = ${work.id}::uuid
      `,
    ).rejects.toMatchObject(sqlError("23514"));
    await expect(
      client.$executeRaw`
        INSERT INTO equipment_meter_readings
          (id, company_id, equipment_id, measured_at, engine_hours)
        VALUES
          (${randomUUID()}::uuid, ${first.companyId}::uuid, ${first.equipmentId}::uuid,
           now(), -1)
      `,
    ).rejects.toMatchObject(sqlError("23514"));
    await expect(
      client.$executeRaw`
        INSERT INTO equipment_meter_readings
          (id, company_id, equipment_id, measured_at, engine_hours, maintenance_id)
        VALUES
          (${randomUUID()}::uuid, ${second.companyId}::uuid, ${second.equipmentId}::uuid,
           now(), 12, ${work.id}::uuid)
      `,
    ).rejects.toMatchObject(sqlError("23503"));
    const historical = await client.equipmentMaintenance.create({
      data: {
        ...first,
        kind: "REPAIR",
        status: "COMPLETED",
        title: "Historical repair",
        timeZone: "UTC",
        actualStartAt: new Date("2026-01-10T08:00:00Z"),
        actualEndAt: new Date("2026-01-10T12:00:00Z"),
        costRub: "12500.50",
      },
      include: { occupancies: true },
    });
    expect(historical.occupancies).toEqual([]);
    const reading = await client.equipmentMeterReading.create({
      data: {
        ...first,
        maintenanceId: historical.id,
        measuredAt: new Date("2026-01-10T12:00:00Z"),
        engineHours: "2450.50",
      },
    });
    expect(reading.engineHours?.toFixed(2)).toBe("2450.50");
    expect(historical.costRub?.toFixed(2)).toBe("12500.50");
  });

  it("changes maintenance and its reservation atomically", async () => {
    const { ownerUserId } = await client.company.findUniqueOrThrow({
      where: { id: first.companyId },
      select: { ownerUserId: true },
    });
    const { ownerUserId: foreignOwner } =
      await client.company.findUniqueOrThrow({
        where: { id: second.companyId },
        select: { ownerUserId: true },
      });
    const at = (hours: number) =>
      new Date(Date.now() + hours * 3_600_000).toISOString();
    const period = { startAt: at(1), endAt: at(2), timeZone: "UTC" };
    const id = randomUUID();
    const input = {
      ...period,
      id,
      kind: "SERVICE" as const,
      mode: "planned" as const,
      title: "Synthetic maintenance lifecycle",
    };
    const create = (actor: string, db = client) =>
      createCompanyMaintenance(db, actor, first.equipmentId, input);
    expect(await create(foreignOwner)).toEqual({ outcome: "not-found" });
    expect(await create(driver)).toEqual({ outcome: "denied" });
    const attempts = await Promise.all([
      create(ownerUserId),
      create(ownerUserId, competitor),
    ]);
    expect(attempts.map((result) => result.outcome).sort()).toEqual([
      "conflict",
      "saved",
    ]);
    const change = (
      action: Parameters<typeof changeCompanyMaintenance>[4],
      db = client,
    ) =>
      changeCompanyMaintenance(db, ownerUserId, first.equipmentId, id, action);
    const booking = await insertEquipment(client, first, {
      start: at(3),
      end: at(4),
    });
    expect(
      await change({
        action: "reschedule",
        revision: 0,
        period: { startAt: at(2.5), endAt: at(3.5), timeZone: "UTC" },
      }),
    ).toEqual({ outcome: "conflict" });
    expect(
      await client.equipmentMaintenance.findUniqueOrThrow({ where: { id } }),
    ).toMatchObject({ status: "PLANNED", revision: 0 });
    const edit = fleetCommandInput.parse({
      action: "maintenance-change",
      equipmentId: first.equipmentId,
      id,
      mutation: {
        action: "edit",
        revision: 0,
        kind: "REPAIR",
        title: "Updated work",
        description: "Synthetic description",
        costRub: "350.25",
      },
    });
    const owner = { userId: ownerUserId, role: "COMPANY_OWNER" as const };
    expect(
      await executeFleetCommand(
        client,
        { userId: foreignOwner, role: "COMPANY_OWNER" },
        edit,
      ),
    ).toEqual({ outcome: "not-found" });
    const saved = await executeFleetCommand(client, owner, edit);
    expect(fleetCommandOutput.parse(saved)).toMatchObject({
      outcome: "saved",
      revision: 1,
    });
    expect(await executeFleetCommand(client, owner, edit)).toEqual({
      outcome: "conflict",
    });
    expect(
      await client.equipmentMaintenance.findUniqueOrThrow({
        where: { id },
        include: { occupancies: true },
      }),
    ).toMatchObject({
      title: "Updated work",
      kind: "REPAIR",
      status: "PLANNED",
      occupancies: [
        {
          reason: "Updated work",
          startAt: new Date(period.startAt),
          endAt: new Date(period.endAt),
          releasedAt: null,
        },
      ],
    });
    const starts = await Promise.all([
      change({ action: "start", revision: 1 }),
      change({ action: "start", revision: 1 }, competitor),
    ]);
    expect(starts.map((result) => result.outcome).sort()).toEqual([
      "conflict",
      "saved",
    ]);
    expect(await change({ action: "complete", revision: 0 })).toEqual({
      outcome: "conflict",
    });
    const runningReserve = await client.equipmentOccupancy.findFirstOrThrow({
      where: { maintenanceId: id },
      select: { startAt: true },
    });
    const extendedEnd = at(2.5);
    expect(
      await change({
        action: "reschedule",
        revision: 2,
        period: {
          startAt: new Date(+runningReserve.startAt + 1000).toISOString(),
          endAt: extendedEnd,
          timeZone: "UTC",
        },
      }),
    ).toEqual({ outcome: "invalid" });
    expect(
      await change({
        action: "reschedule",
        revision: 2,
        period: {
          startAt: runningReserve.startAt.toISOString(),
          endAt: extendedEnd,
          timeZone: "UTC",
        },
      }),
    ).toMatchObject({ outcome: "saved", revision: 3 });
    expect(
      await client.equipmentOccupancy.findFirstOrThrow({
        where: { maintenanceId: id },
      }),
    ).toMatchObject({
      startAt: runningReserve.startAt,
      endAt: new Date(extendedEnd),
      releasedAt: null,
    });
    expect(
      await change({ action: "complete", revision: 3, costRub: "500.25" }),
    ).toMatchObject({ outcome: "saved", revision: 4 });
    const completed = await client.equipmentMaintenance.findUniqueOrThrow({
      where: { id },
      include: { occupancies: true },
    });
    expect(completed).toMatchObject({
      status: "COMPLETED",
      actualStartAt: expect.any(Date),
      actualEndAt: expect.any(Date),
      occupancies: [{ releasedAt: expect.any(Date) }],
    });
    expect(completed.costRub?.toFixed(2)).toBe("500.25");
    expect(
      await readOwnedMaintenance(client, ownerUserId, first.equipmentId, id),
    ).toMatchObject({
      outcome: "found",
      work: {
        id,
        status: "COMPLETED",
        costRub: "500.25",
        revision: 4,
        overdue: false,
        reservation: { releasedAt: expect.any(String) },
      },
    });
    expect(
      await readOwnedMaintenance(client, foreignOwner, first.equipmentId, id),
    ).toEqual({ outcome: "not-found" });
    expect(
      await readOwnedMaintenance(client, ownerUserId, second.equipmentId, id),
    ).toEqual({ outcome: "not-found" });
    expect(
      await listOwnedMaintenance(client, ownerUserId, first.equipmentId),
    ).toMatchObject({
      outcome: "found",
      items: expect.arrayContaining([expect.objectContaining({ id })]),
    });
    expect(
      await listOwnedMaintenance(client, driver, first.equipmentId),
    ).toEqual({ outcome: "not-found" });
    expect(
      await client.outboxEvent.count({
        where: { aggregateId: id, eventType: "maintenance.work.created.v1" },
      }),
    ).toBe(1);
    expect(
      await client.outboxEvent.count({
        where: { aggregateId: id, eventType: "maintenance.work.changed.v1" },
      }),
    ).toBe(4);
    expect(
      await change({ action: "cancel", revision: 4, reason: "Test" }),
    ).toEqual({ outcome: "invalid" });
    await insertEquipment(client, first, {
      start: period.startAt,
      end: period.endAt,
    });
    expect(
      await client.equipmentOccupancy.findUniqueOrThrow({
        where: { id: booking },
      }),
    ).toMatchObject({ releasedAt: null });
  });

  it("retains meter history and isolates independent current readings", async () => {
    const { ownerUserId } = await client.company.findUniqueOrThrow({
      where: { id: first.companyId },
      select: { ownerUserId: true },
    });
    const { ownerUserId: foreignOwner } =
      await client.company.findUniqueOrThrow({
        where: { id: second.companyId },
        select: { ownerUserId: true },
      });
    const source = await client.companyEquipment.findUniqueOrThrow({
      where: { id: first.equipmentId },
      select: { categoryId: true },
    });
    const machine = await client.companyEquipment.create({
      data: {
        companyId: first.companyId,
        categoryId: source.categoryId,
        brand: "Meter",
        model: "Machine",
        registrationNumber: "METER",
      },
    });
    const older = new Date(Date.now() - 3_600_000).toISOString();
    const newer = new Date(Date.now() - 1_800_000).toISOString();
    const input = {
      id: randomUUID(),
      measuredAt: older,
      odometerKm: "12000.50",
    };
    const record = (value: Parameters<typeof recordEquipmentMeter>[3]) =>
      recordEquipmentMeter(client, ownerUserId, machine.id, value);
    expect(
      await recordEquipmentMeter(client, foreignOwner, machine.id, input),
    ).toEqual({ outcome: "not-found" });
    expect(
      await recordEquipmentMeter(client, driver, machine.id, input),
    ).toEqual({ outcome: "denied" });
    expect(await record(input)).toMatchObject({
      outcome: "saved",
      reading: { odometerKm: "12000.50", engineHours: null },
    });
    expect(await record(input)).toEqual({ outcome: "conflict" });
    expect(
      await record({
        id: randomUUID(),
        measuredAt: newer,
        engineHours: "2450.10",
      }),
    ).toMatchObject({ outcome: "saved" });
    expect(
      await record({
        id: randomUUID(),
        measuredAt: older,
        engineHours: "2000",
      }),
    ).toMatchObject({ outcome: "saved" });
    expect(
      await record({
        id: randomUUID(),
        measuredAt: newer,
        odometerKm: "1.234",
      }),
    ).toEqual({ outcome: "invalid" });
    expect(
      await record({
        id: randomUUID(),
        measuredAt: new Date(Date.now() + 60_000).toISOString(),
        engineHours: "0",
      }),
    ).toEqual({ outcome: "invalid" });
    expect(
      await readOwnedEquipmentMeters(client, foreignOwner, machine.id),
    ).toEqual({ outcome: "not-found" });
    expect(await readOwnedEquipmentMeters(client, driver, machine.id)).toEqual({
      outcome: "denied",
    });
    const result = await readOwnedEquipmentMeters(
      client,
      ownerUserId,
      machine.id,
    );
    expect(result).toMatchObject({
      outcome: "found",
      current: {
        odometerKm: "12000.50",
        odometerMeasuredAt: older,
        engineHours: "2450.10",
        engineHoursMeasuredAt: newer,
      },
      hasMore: false,
      items: expect.any(Array),
    });
    if (result.outcome !== "found") throw new Error("Missing meter history");
    expect(result.items).toHaveLength(3);
    expect(result.items[0]?.engineHours).toBe("2450.10");
    expect(
      await setCompanyEquipmentStatus(
        client,
        ownerUserId,
        machine.id,
        "ARCHIVED",
      ),
    ).toEqual({ outcome: "saved" });
    expect(
      await record({
        id: randomUUID(),
        measuredAt: newer,
        engineHours: "2500",
      }),
    ).toEqual({ outcome: "archived" });
    expect(
      await readOwnedEquipmentMeters(client, ownerUserId, machine.id),
    ).toMatchObject({ outcome: "found", items: result.items });
  });

  it("blocks overdue maintenance until moved or cancelled", async () => {
    const { ownerUserId } = await client.company.findUniqueOrThrow({
      where: { id: first.companyId },
      select: { ownerUserId: true },
    });
    const category = await client.equipmentCategory.create({
      data: {
        nameRu: `${prefix} ТО`,
        nameEn: `${prefix} Maintenance`,
      },
    });
    const machine = await client.companyEquipment.create({
      data: {
        companyId: first.companyId,
        categoryId: category.id,
        brand: "Overdue",
        model: "Machine",
        registrationNumber: "OVERDUE",
      },
    });
    const resource = { companyId: first.companyId, equipmentId: machine.id };
    expect(
      await setDriverCategoryRate(
        client,
        ownerUserId,
        driver,
        category.id,
        "100",
      ),
    ).toMatchObject({ outcome: "saved" });
    expect(
      await assignCompanyDriver(client, ownerUserId, driver, machine.id),
    ).toEqual({ outcome: "saved" });
    const at = (hours: number) =>
      new Date(Date.now() + hours * 3_600_000).toISOString();
    const work = await client.equipmentMaintenance.create({
      data: {
        ...resource,
        kind: "REPAIR",
        title: "Overdue repair",
        timeZone: "UTC",
      },
    });
    // Seed a past planned reservation without waiting for wall-clock expiry.
    const reserve = await client.equipmentOccupancy.create({
      data: {
        ...resource,
        kind: "UNAVAILABILITY",
        maintenanceId: work.id,
        startAt: new Date(at(-3)),
        endAt: new Date(at(-2)),
        timeZone: "UTC",
      },
    });
    const next = { startAt: at(24), endAt: at(25), timeZone: "UTC" };
    const availability = () =>
      readOwnedEquipmentAvailability(client, ownerUserId, machine.id, next);
    const pairs = () =>
      findOwnedCalendarPairs(client, ownerUserId, [
        { categoryId: category.id, shifts: [next] },
      ]);
    expect(await availability()).toMatchObject({
      outcome: "found",
      available: false,
      reason: "occupied",
    });
    expect(await pairs()).toEqual({ outcome: "unavailable" });
    expect(
      await setCompanyEquipmentStatus(
        client,
        ownerUserId,
        machine.id,
        "ARCHIVED",
      ),
    ).toEqual({ outcome: "conflict" });
    const change = (action: Parameters<typeof changeCompanyMaintenance>[4]) =>
      changeCompanyMaintenance(
        client,
        ownerUserId,
        machine.id,
        work.id,
        action,
      );
    const moved = { startAt: at(48), endAt: at(49), timeZone: "UTC" };
    expect(
      await change({ action: "reschedule", revision: 0, period: moved }),
    ).toMatchObject({ outcome: "saved", revision: 1 });
    expect(await availability()).toMatchObject({
      outcome: "found",
      available: true,
    });
    expect(await pairs()).toMatchObject({ outcome: "available" });
    expect(
      await change({ action: "cancel", revision: 1, reason: "Postponed" }),
    ).toMatchObject({ outcome: "saved", revision: 2 });
    expect(
      await client.equipmentMaintenance.findUniqueOrThrow({
        where: { id: work.id },
      }),
    ).toMatchObject({ status: "CANCELLED", cancellationReason: "Postponed" });
    expect(
      await client.equipmentOccupancy.findUniqueOrThrow({
        where: { id: reserve.id },
      }),
    ).toMatchObject({ releasedAt: expect.any(Date) });
    await insertEquipment(client, resource, {
      start: moved.startAt,
      end: moved.endAt,
    });
  });

  it("advances only an explicitly selected completed service rule", async () => {
    const { ownerUserId } = await client.company.findUniqueOrThrow({
      where: { id: first.companyId },
      select: { ownerUserId: true },
    });
    const id = randomUUID();
    const rule = {
      id,
      title: "Oil replacement",
      unit: "MONTHS" as const,
      interval: 1,
      dueDate: "2026-01-31",
    };
    expect(
      await createMaintenanceRule(client, driver, first.equipmentId, rule),
    ).toEqual({ outcome: "denied" });
    expect(
      await createMaintenanceRule(client, ownerUserId, first.equipmentId, rule),
    ).toMatchObject({ outcome: "saved", revision: 0 });
    const work = await client.equipmentMaintenance.create({
      data: {
        ...first,
        kind: "SERVICE",
        status: "COMPLETED",
        title: "Oil change",
        timeZone: "UTC",
        actualStartAt: new Date("2026-01-31T08:00:00Z"),
        actualEndAt: new Date("2026-01-31T12:00:00Z"),
      },
    });
    const action = {
      action: "advance" as const,
      revision: 0,
      maintenanceId: work.id,
    };
    const results = await Promise.all([
      changeMaintenanceRule(client, ownerUserId, first.equipmentId, id, action),
      changeMaintenanceRule(
        competitor,
        ownerUserId,
        first.equipmentId,
        id,
        action,
      ),
    ]);
    expect(results.map((result) => result.outcome).sort()).toEqual([
      "conflict",
      "saved",
    ]);
    expect(
      await listOwnedMaintenanceRules(client, ownerUserId, first.equipmentId),
    ).toMatchObject({
      outcome: "found",
      items: expect.arrayContaining([
        expect.objectContaining({
          id,
          dueDate: "2026-02-28",
          cycle: 1,
          revision: 1,
          lastMaintenanceId: work.id,
        }),
      ]),
    });
    expect(
      await changeMaintenanceRule(client, ownerUserId, first.equipmentId, id, {
        ...action,
        revision: 1,
      }),
    ).toEqual({ outcome: "conflict" });
    expect(
      await client.outboxEvent.count({
        where: { aggregateId: id, eventType: "maintenance.rule.advanced.v1" },
      }),
    ).toBe(1);
    const settings = {
      title: "Oil and filter replacement",
      unit: "MONTHS" as const,
      interval: 2,
      dueDate: "2026-03-31",
      warningDays: 5,
    };
    const edit = {
      action: "edit" as const,
      revision: 1,
      settings,
    };
    expect(
      await changeMaintenanceRule(client, ownerUserId, first.equipmentId, id, {
        ...edit,
        settings: { ...settings, unit: "DAYS" },
      }),
    ).toEqual({ outcome: "invalid" });
    expect(
      await changeMaintenanceRule(
        client,
        ownerUserId,
        first.equipmentId,
        id,
        edit,
      ),
    ).toMatchObject({ outcome: "saved", revision: 2, cycle: 1 });
    expect(
      await changeMaintenanceRule(
        client,
        ownerUserId,
        first.equipmentId,
        id,
        edit,
      ),
    ).toEqual({ outcome: "conflict" });
    expect(
      await changeMaintenanceRule(client, ownerUserId, first.equipmentId, id, {
        ...edit,
        revision: 2,
      }),
    ).toMatchObject({ outcome: "saved", revision: 2, cycle: 1 });
    expect(
      await client.equipmentMaintenanceRule.findUniqueOrThrow({
        where: { id },
      }),
    ).toMatchObject({
      dueDate: new Date("2026-03-31T00:00:00.000Z"),
      lastMaintenanceId: work.id,
      warnedAt: null,
      notifiedDueAt: null,
      cycle: 1,
    });
    expect(
      await client.outboxEvent.count({
        where: { aggregateId: id, eventType: "maintenance.rule.edited.v1" },
      }),
    ).toBe(1);
    expect(
      await changeMaintenanceRule(client, ownerUserId, first.equipmentId, id, {
        action: "archive",
        revision: 2,
      }),
    ).toMatchObject({ outcome: "saved", revision: 3 });
  });

  it("emits document expiry events once and ignores inactive documents", async () => {
    const { ownerUserId } = await client.company.findUniqueOrThrow({
      where: { id: first.companyId },
      select: { ownerUserId: true },
    });
    const [clock] = await client.$queryRaw<{ now: Date }[]>`
      SELECT clock_timestamp() AS now
    `;
    if (!clock) throw new Error("Missing database clock");
    const now = clock.now;
    const day = (offset: number) => {
      const date = new Date(now);
      date.setUTCHours(0, 0, 0, 0);
      date.setUTCDate(date.getUTCDate() + offset);
      return date;
    };
    async function document(
      expiresOn: Date | null,
      state: "ready" | "pending" | "archived" = "ready",
    ) {
      return client.companyDocument.create({
        data: {
          ...first,
          kind: "DOCUMENT",
          title: "Synthetic expiry document",
          documentNumber: "TEST-EXPIRY",
          issuedOn: day(-365),
          expiresOn,
          timeZone: "UTC",
          storageKey: `files/${randomUUID()}`,
          contentType: "application/pdf",
          byteSize: 100,
          createdAt: new Date(+now - 60_000),
          readyAt: state === "pending" ? null : new Date(+now - 30_000),
          archivedAt: state === "archived" ? new Date(+now - 1000) : null,
        },
        select: { id: true },
      });
    }
    const upcoming = await document(day(6));
    const today = await document(day(0));
    const expired = await document(day(-1));
    const distant = await document(day(30));
    const perpetual = await document(null);
    const pending = await document(day(-1), "pending");
    const archived = await document(day(-1), "archived");
    const ids = [
      upcoming.id,
      today.id,
      expired.id,
      distant.id,
      perpetual.id,
      pending.id,
      archived.id,
    ];
    const tick = async () => {
      await Promise.all([
        scanDocumentExpiryReminders(client, 100),
        scanDocumentExpiryReminders(competitor, 100),
      ]);
    };
    const events = () =>
      client.outboxEvent.findMany({
        where: { aggregateId: { in: ids } },
        select: { aggregateId: true, eventType: true, payload: true },
      });
    const event = (id: string, type: string) => ({
      aggregateId: id,
      eventType: type,
      payload: { companyId: first.companyId, recipientUserId: ownerUserId },
    });
    await tick();
    await tick();
    expect(await events()).toEqual(
      expect.arrayContaining([
        event(upcoming.id, "document.expiry.upcoming.v1"),
        event(today.id, "document.expiry.upcoming.v1"),
        event(expired.id, "document.expiry.expired.v1"),
      ]),
    );
    expect(await events()).toHaveLength(3);
    const warned = await client.companyDocument.findUniqueOrThrow({
      where: { id: today.id },
    });
    expect(warned.expiryWarnedAt).toBeInstanceOf(Date);
    expect(warned.expiryNotifiedAt).toBeNull();

    // Advance only the synthetic fixture's date to exercise the transition
    // without waiting for midnight or exposing a production clock override.
    await client.companyDocument.update({
      where: { id: today.id },
      data: { expiresOn: day(-1) },
    });
    await tick();
    await tick();
    expect(await events()).toHaveLength(4);
    expect(await events()).toContainEqual(
      event(today.id, "document.expiry.expired.v1"),
    );
    expect(
      await client.companyDocument.findUniqueOrThrow({
        where: { id: today.id },
      }),
    ).toMatchObject({
      expiryWarnedAt: expect.any(Date),
      expiryNotifiedAt: expect.any(Date),
    });
  });

  it("emits at most one reminder of each type per maintenance cycle", async () => {
    const { ownerUserId } = await client.company.findUniqueOrThrow({
      where: { id: first.companyId },
      select: { ownerUserId: true },
    });
    const id = randomUUID();
    expect(
      await createMaintenanceRule(client, ownerUserId, first.equipmentId, {
        id,
        title: "Engine service",
        unit: "ENGINE_HOURS",
        interval: "250",
        dueValue: "2500",
        warningValue: "50",
      }),
    ).toMatchObject({ outcome: "saved" });
    const tick = async () => {
      await client.equipmentMaintenanceRule.update({
        where: { id },
        data: { nextCheckAt: new Date(0) },
      });
      await Promise.all([
        scanMaintenanceReminders(client),
        scanMaintenanceReminders(competitor),
      ]);
    };
    const count = (type: string) =>
      client.outboxEvent.count({ where: { aggregateId: id, eventType: type } });
    const reading = (value: string, measuredAt: Date) =>
      recordEquipmentMeter(client, ownerUserId, first.equipmentId, {
        id: randomUUID(),
        measuredAt: measuredAt.toISOString(),
        engineHours: value,
      });
    const base = Date.now() - 60_000;
    expect(await reading("2470", new Date(base))).toMatchObject({
      outcome: "saved",
    });
    await tick();
    await tick();
    expect(await count("maintenance.reminder.upcoming.v1")).toBe(1);
    expect(await count("maintenance.reminder.due.v1")).toBe(0);
    expect(await reading("2500", new Date(base + 1000))).toMatchObject({
      outcome: "saved",
    });
    await tick();
    await tick();
    expect(await count("maintenance.reminder.upcoming.v1")).toBe(1);
    expect(await count("maintenance.reminder.due.v1")).toBe(1);
    expect(
      await changeMaintenanceRule(client, ownerUserId, first.equipmentId, id, {
        action: "archive",
        revision: 0,
      }),
    ).toMatchObject({ outcome: "saved" });
    await tick();
    expect(await count("maintenance.reminder.due.v1")).toBe(1);
  });

  it("enforces driver conflicts globally and retains released history", async () => {
    const period = interval(2, 8, 14);
    const booking = await client.driverBooking.create({
      data: {
        companyId: first.companyId,
        driverUserId: driver,
        startAt: new Date(period.start),
        endAt: new Date(period.end),
        timeZone: "Europe/Moscow",
      },
    });
    await expect(
      insertDriver(client, second.companyId, driver, interval(2, 12, 16)),
    ).rejects.toMatchObject(sqlError("23P01"));
    await insertDriver(client, second.companyId, driver, interval(2, 14, 16));
    await insertDriver(client, first.companyId, otherDriver, period);
    await client.$executeRaw`
      UPDATE driver_bookings SET released_at = clock_timestamp()
      WHERE id = ${booking.id}::uuid
    `;
    await insertDriver(client, second.companyId, driver, period);
    expect(
      await client.driverBooking.findUniqueOrThrow({
        where: { id: booking.id },
      }),
    ).toMatchObject({
      companyId: first.companyId,
      releasedAt: expect.any(Date),
    });
  });

  it("rejects foreign resources, invalid duration and infinite timestamps", async () => {
    await expect(
      insertEquipment(
        client,
        { ...first, companyId: second.companyId },
        interval(3, 8, 14),
      ),
    ).rejects.toMatchObject(sqlError("23503"));
    await expect(
      insertDriver(client, second.companyId, otherDriver, interval(3, 8, 14)),
    ).rejects.toMatchObject(sqlError("23503"));
    await expect(
      insertEquipment(client, first, interval(3, 8, 8)),
    ).rejects.toMatchObject(sqlError("23514"));
    await expect(
      insertDriver(client, first.companyId, driver, {
        start: interval(3, 8, 14).start,
        end: "infinity",
      }),
    ).rejects.toMatchObject(sqlError("23514"));
  });

  it("compares absolute instants across offsets and permits gaps between shifts", async () => {
    await insertEquipment(client, first, {
      start: "2030-01-04T22:00:00+03:00",
      end: "2030-01-05T06:00:00+03:00",
    });
    await expect(
      insertEquipment(client, first, {
        start: "2030-01-05T00:00:00Z",
        end: "2030-01-05T02:00:00Z",
      }),
    ).rejects.toMatchObject(sqlError("23P01"));
    await insertEquipment(client, first, interval(5, 3, 4));
    await insertEquipment(client, first, interval(6, 8, 16));
    await insertEquipment(client, first, interval(7, 8, 16));
    await insertEquipment(client, first, interval(6, 16, 24));
  });

  it("rolls back a batch if a later resource conflicts", async () => {
    const period = interval(8, 8, 16);
    await insertEquipment(client, second, period);
    await expect(
      client.$transaction(async (tx) => {
        await insertEquipment(tx, first, period);
        await insertEquipment(tx, second, period);
      }),
    ).rejects.toMatchObject(sqlError("23P01"));
    expect(
      await client.equipmentOccupancy.count({
        where: { ...first, startAt: new Date(period.start) },
      }),
    ).toBe(0);
  });

  it("prevents concurrent double booking of a machine and a global driver", async () => {
    const period = interval(9, 8, 16);
    const race = async (operations: [Promise<unknown>, Promise<unknown>]) => {
      const results = await Promise.allSettled(operations);
      expect(results.map((result) => result.status).sort()).toEqual([
        "fulfilled",
        "rejected",
      ]);
      for (const result of results) {
        if (result.status === "rejected") {
          // A simultaneous GiST conflict may be resolved as a deadlock.
          expect(result.reason).toMatchObject({
            code: "P2010",
            meta: { code: expect.stringMatching(/^(23P01|40P01)$/) },
          });
        }
      }
    };
    await race([
      insertEquipment(client, first, period),
      insertEquipment(competitor, first, period, "UNAVAILABILITY"),
    ]);
    await race([
      insertDriver(client, first.companyId, driver, period),
      insertDriver(competitor, second.companyId, driver, period),
    ]);
    expect(
      await client.equipmentOccupancy.count({
        where: { ...first, startAt: new Date(period.start), releasedAt: null },
      }),
    ).toBe(1);
    expect(
      await client.driverBooking.count({
        where: {
          driverUserId: driver,
          startAt: new Date(period.start),
          releasedAt: null,
        },
      }),
    ).toBe(1);
  });

  it("checks availability and manages only the owner's unavailability", async () => {
    const owner = await client.company.findUniqueOrThrow({
      where: { id: first.companyId },
      select: { ownerUserId: true },
    });
    const foreign = await client.company.findUniqueOrThrow({
      where: { id: second.companyId },
      select: { ownerUserId: true },
    });
    const period = {
      startAt: "2030-01-10T08:00:00Z",
      endAt: "2030-01-10T16:00:00Z",
      timeZone: "UTC",
    };
    const check = () =>
      readOwnedEquipmentAvailability(
        client,
        owner.ownerUserId,
        first.equipmentId,
        period,
      );
    expect(await check()).toMatchObject({ outcome: "found", available: true });
    expect(
      await readOwnedEquipmentAvailability(
        client,
        foreign.ownerUserId,
        first.equipmentId,
        period,
      ),
    ).toEqual({ outcome: "not-found" });
    expect(
      await readOwnedEquipmentAvailability(
        client,
        driver,
        first.equipmentId,
        period,
      ),
    ).toEqual({ outcome: "denied" });
    expect(
      await createEquipmentUnavailability(
        client,
        foreign.ownerUserId,
        first.equipmentId,
        period,
      ),
    ).toEqual({ outcome: "not-found" });
    expect(
      await createEquipmentUnavailability(
        client,
        driver,
        first.equipmentId,
        period,
      ),
    ).toEqual({ outcome: "denied" });
    await client.userProfile.update({
      where: { userId: owner.ownerUserId },
      data: { timeZone: "Europe/Moscow" },
    });
    try {
      expect(
        await createEquipmentUnavailability(
          client,
          owner.ownerUserId,
          first.equipmentId,
          period,
        ),
      ).toEqual({ outcome: "invalid" });
      expect(await check()).toMatchObject({ available: true });
    } finally {
      await client.userProfile.update({
        where: { userId: owner.ownerUserId },
        data: { timeZone: "UTC" },
      });
    }
    const created = await createEquipmentUnavailability(
      client,
      owner.ownerUserId,
      first.equipmentId,
      { ...period, reason: "Repair" },
    );
    expect(created.outcome).toBe("saved");
    if (created.outcome !== "saved") throw new Error("Unavailability failed");
    expect(await check()).toMatchObject({
      outcome: "found",
      available: false,
      reason: "occupied",
    });
    expect(
      await createEquipmentUnavailability(
        client,
        owner.ownerUserId,
        first.equipmentId,
        period,
      ),
    ).toEqual({ outcome: "conflict" });
    expect(
      await releaseEquipmentUnavailability(
        client,
        foreign.ownerUserId,
        first.equipmentId,
        created.id,
      ),
    ).toEqual({ outcome: "not-found" });
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(
        await releaseEquipmentUnavailability(
          client,
          owner.ownerUserId,
          first.equipmentId,
          created.id,
        ),
      ).toEqual({ outcome: "saved" });
    }
    expect(await check()).toMatchObject({ available: true });
    expect(
      await client.equipmentOccupancy.findUniqueOrThrow({
        where: { id: created.id },
      }),
    ).toMatchObject({ reason: "Repair", releasedAt: expect.any(Date) });
  });

  it("protects reservations against status changes and manual release", async () => {
    const owner = await client.company.findUniqueOrThrow({
      where: { id: second.companyId },
      select: { ownerUserId: true },
    });
    const period = interval(11, 8, 16);
    const bookingId = await insertEquipment(client, second, period);
    for (const status of ["MAINTENANCE", "ARCHIVED"] as const) {
      expect(
        await setCompanyEquipmentStatus(
          client,
          owner.ownerUserId,
          second.equipmentId,
          status,
        ),
      ).toEqual({ outcome: "conflict" });
    }
    expect(
      await releaseEquipmentUnavailability(
        client,
        owner.ownerUserId,
        second.equipmentId,
        bookingId,
      ),
    ).toEqual({ outcome: "not-found" });
    expect(
      await createEquipmentUnavailability(
        client,
        owner.ownerUserId,
        second.equipmentId,
        { startAt: period.start, endAt: period.end, timeZone: "UTC" },
      ),
    ).toEqual({ outcome: "conflict" });
    expect(
      await client.companyEquipment.findUniqueOrThrow({
        where: { id: second.equipmentId },
      }),
    ).toMatchObject({ status: "ACTIVE" });
  });

  it("serializes archiving with new unavailability for the same machine", async () => {
    const owner = await client.company.findUniqueOrThrow({
      where: { id: first.companyId },
      select: { ownerUserId: true },
    });
    const source = await client.companyEquipment.findUniqueOrThrow({
      where: { id: first.equipmentId },
      select: { categoryId: true },
    });
    const machine = await client.companyEquipment.create({
      data: {
        companyId: first.companyId,
        categoryId: source.categoryId,
        brand: "Synthetic",
        model: "Race",
        registrationNumber: "123",
      },
    });
    const period = {
      startAt: new Date(Date.now() + 86_400_000).toISOString(),
      endAt: new Date(Date.now() + 172_800_000).toISOString(),
      timeZone: "UTC",
    };
    const [archive, unavailable] = await Promise.all([
      setCompanyEquipmentStatus(
        client,
        owner.ownerUserId,
        machine.id,
        "ARCHIVED",
      ),
      createEquipmentUnavailability(
        competitor,
        owner.ownerUserId,
        machine.id,
        period,
      ),
    ]);
    if (archive.outcome === "saved") {
      expect(unavailable).toEqual({ outcome: "archived" });
    } else {
      expect(archive).toEqual({ outcome: "conflict" });
      expect(unavailable.outcome).toBe("saved");
    }
    const stored = await client.companyEquipment.findUniqueOrThrow({
      where: { id: machine.id },
      select: { status: true, occupancies: { where: { releasedAt: null } } },
    });
    expect(stored.status === "ARCHIVED" && stored.occupancies.length > 0).toBe(
      false,
    );
    expect(
      await readOwnedEquipmentAvailability(
        client,
        owner.ownerUserId,
        machine.id,
        period,
      ),
    ).toMatchObject({ outcome: "found", available: false });
  });

  it("uses global driver bookings, rates and real equipment links for matching", async () => {
    const owner = await client.company.findUniqueOrThrow({
      where: { id: first.companyId },
      select: { ownerUserId: true },
    });
    const foreign = await client.company.findUniqueOrThrow({
      where: { id: second.companyId },
      select: { ownerUserId: true },
    });
    const machine = await client.companyEquipment.findUniqueOrThrow({
      where: { id: first.equipmentId },
      select: { categoryId: true },
    });
    const secondMachine = await client.companyEquipment.create({
      data: {
        companyId: first.companyId,
        categoryId: machine.categoryId,
        brand: "Synthetic",
        model: "Matching",
        registrationNumber: "123",
      },
    });
    for (const [userId, equipmentId] of [
      [driver, first.equipmentId],
      [driver, secondMachine.id],
      [otherDriver, first.equipmentId],
    ] as const) {
      expect(
        await assignCompanyDriver(
          client,
          owner.ownerUserId,
          userId,
          equipmentId,
        ),
      ).toEqual({ outcome: "saved" });
    }
    const period = {
      startAt: "2030-01-12T08:00:00Z",
      endAt: "2030-01-12T16:00:00Z",
      timeZone: "UTC",
    };
    const place = { categoryId: machine.categoryId, shifts: [period] };
    const plan = () =>
      findOwnedCalendarPairs(client, owner.ownerUserId, [place, place]);
    expect(await plan()).toEqual({ outcome: "unavailable" });
    for (const userId of [driver, otherDriver]) {
      expect(
        await setDriverCategoryRate(
          client,
          owner.ownerUserId,
          userId,
          machine.categoryId,
          "100",
        ),
      ).toMatchObject({ outcome: "saved" });
    }
    expect(await plan()).toMatchObject({
      outcome: "available",
      pairs: expect.arrayContaining([
        expect.objectContaining({
          equipmentId: secondMachine.id,
          driverUserId: driver,
        }),
        expect.objectContaining({
          equipmentId: first.equipmentId,
          driverUserId: otherDriver,
        }),
      ]),
    });
    const booking = await client.driverBooking.create({
      data: {
        companyId: second.companyId,
        driverUserId: driver,
        startAt: new Date(period.startAt),
        endAt: new Date(period.endAt),
        timeZone: "UTC",
      },
    });
    expect(await plan()).toEqual({ outcome: "unavailable" });
    expect(
      await readOwnedDriverAvailability(
        client,
        owner.ownerUserId,
        driver,
        period,
      ),
    ).toEqual({ outcome: "found", available: false, reason: "occupied" });
    expect(
      await readOwnedDriverAvailability(
        client,
        foreign.ownerUserId,
        otherDriver,
        period,
      ),
    ).toEqual({ outcome: "not-found" });
    expect(
      await readOwnedDriverAvailability(client, driver, driver, period),
    ).toEqual({ outcome: "denied" });
    expect(
      await endCompanyDriverMembership(client, foreign.ownerUserId, driver),
    ).toEqual({ outcome: "conflict" });
    await client.$executeRaw`
      UPDATE driver_bookings SET released_at = clock_timestamp()
      WHERE id = ${booking.id}::uuid
    `;
    expect(await plan()).toMatchObject({ outcome: "available" });
    expect(
      await readOwnedDriverAvailability(
        client,
        owner.ownerUserId,
        driver,
        period,
      ),
    ).toEqual({ outcome: "found", available: true, reason: null });
    await insertDriver(client, first.companyId, driver, interval(12, 8, 16));
    expect(
      await unassignCompanyDriver(
        client,
        owner.ownerUserId,
        driver,
        secondMachine.id,
      ),
    ).toEqual({ outcome: "conflict" });
    expect(
      await endCompanyDriverMembership(client, owner.ownerUserId, driver),
    ).toEqual({ outcome: "conflict" });
    expect(await findOwnedCalendarPairs(client, driver, [place])).toEqual({
      outcome: "denied",
    });
  });

  it("serializes concurrent service requests and keeps released history", async () => {
    const { ownerUserId } = await client.company.findUniqueOrThrow({
      where: { id: first.companyId },
      select: { ownerUserId: true },
    });
    const period = {
      startAt: "2030-01-20T08:00:00Z",
      endAt: "2030-01-20T16:00:00Z",
      timeZone: "UTC",
    };
    const results = await Promise.all([
      createEquipmentUnavailability(
        client,
        ownerUserId,
        first.equipmentId,
        period,
      ),
      createEquipmentUnavailability(
        competitor,
        ownerUserId,
        first.equipmentId,
        period,
      ),
    ]);
    expect(results.map((result) => result.outcome).sort()).toEqual([
      "conflict",
      "saved",
    ]);
    const created = results.find((result) => result.outcome === "saved");
    if (created?.outcome !== "saved") throw new Error("Expected reservation");
    expect(
      await client.equipmentOccupancy.count({
        where: {
          ...first,
          startAt: new Date(period.startAt),
          releasedAt: null,
        },
      }),
    ).toBe(1);
    expect(
      await Promise.all([
        releaseEquipmentUnavailability(
          client,
          ownerUserId,
          first.equipmentId,
          created.id,
        ),
        releaseEquipmentUnavailability(
          competitor,
          ownerUserId,
          first.equipmentId,
          created.id,
        ),
      ]),
    ).toEqual([{ outcome: "saved" }, { outcome: "saved" }]);
    expect(
      await client.equipmentOccupancy.findUniqueOrThrow({
        where: { id: created.id },
      }),
    ).toMatchObject({
      releasedAt: expect.any(Date),
      startAt: new Date(period.startAt),
      endAt: new Date(period.endAt),
    });
    expect(
      await readOwnedEquipmentAvailability(
        client,
        ownerUserId,
        first.equipmentId,
        period,
      ),
    ).toMatchObject({ available: true });
  });

  it("paginates complete bounded event ranges and excludes released and adjacent events", async () => {
    const { ownerUserId } = await client.company.findUniqueOrThrow({
      where: { id: first.companyId },
      select: { ownerUserId: true },
    });
    const base = Date.UTC(2030, 0, 21);
    const at = (minute: number) => new Date(base + minute * 60_000);
    const ids = Array.from({ length: 51 }, () => randomUUID());
    await client.equipmentOccupancy.createMany({
      data: ids.map((id, index) => ({
        id,
        ...first,
        kind: "UNAVAILABILITY",
        startAt: at(index * 10),
        endAt: at(index * 10 + 5),
        timeZone: "UTC",
      })),
    });
    await client.equipmentOccupancy.createMany({
      data: [
        {
          ...first,
          kind: "BOOKING",
          startAt: at(-5),
          endAt: at(0),
          timeZone: "UTC",
        },
        {
          ...first,
          kind: "BOOKING",
          startAt: at(510),
          endAt: at(520),
          timeZone: "UTC",
        },
        {
          ...first,
          kind: "UNAVAILABILITY",
          startAt: at(0),
          endAt: at(5),
          timeZone: "UTC",
          createdAt: new Date("2029-01-01T00:00:00Z"),
          releasedAt: new Date("2029-01-02T00:00:00Z"),
        },
        {
          ...second,
          kind: "BOOKING",
          startAt: at(0),
          endAt: at(5),
          timeZone: "UTC",
        },
      ],
    });
    const query = {
      view: "equipment" as const,
      startAt: at(0).toISOString(),
      endAt: at(510).toISOString(),
      offset: 0,
    };
    const one = await listCalendarEvents(client, ownerUserId, query);
    const two = await listCalendarEvents(client, ownerUserId, {
      ...query,
      offset: 50,
    });
    expect(one).toMatchObject({
      outcome: "found",
      hasMore: true,
      items: ids.slice(0, 50).map((id) => ({ id })),
    });
    expect(two).toMatchObject({
      outcome: "found",
      hasMore: false,
      items: [{ id: ids[50] }],
    });
    expect(
      await listCalendarEvents(client, ownerUserId, {
        ...query,
        view: "overview",
      }),
    ).toMatchObject({
      outcome: "found",
      hasMore: false,
      items: ids.map((id) => ({ id })),
    });
    expect(
      await listCalendarEvents(client, ownerUserId, {
        ...query,
        equipmentId: second.equipmentId,
      }),
    ).toEqual({ outcome: "not-found" });
    for (const invalid of [
      { ...query, offset: -1 },
      { ...query, offset: 10001 },
      { ...query, endAt: query.startAt },
      { ...query, endAt: "2031-01-01T00:00:00.000Z" },
    ]) {
      expect(await listCalendarEvents(client, ownerUserId, invalid)).toEqual({
        outcome: "invalid",
      });
    }
  });

  it("hides foreign driver details and revokes calendar access after membership or profile changes", async () => {
    const { ownerUserId } = await client.company.findUniqueOrThrow({
      where: { id: first.companyId },
      select: { ownerUserId: true },
    });
    const sharedDriver = await profile("DRIVER");
    await client.companyDriver.createMany({
      data: [
        { companyId: first.companyId, driverUserId: sharedDriver },
        { companyId: second.companyId, driverUserId: sharedDriver },
      ],
    });
    const period = interval(23, 8, 16);
    await insertDriver(client, second.companyId, sharedDriver, period);
    await insertDriver(client, first.companyId, otherDriver, period);
    const range = {
      startAt: interval(23, 0, 24).start,
      endAt: interval(23, 0, 24).end,
      offset: 0,
    };
    const query = {
      ...range,
      view: "drivers" as const,
      driverUserId: sharedDriver,
    };
    const busy = {
      kind: "DRIVER_BUSY",
      driverUserId: sharedDriver,
      startAt: new Date(period.start),
      endAt: new Date(period.end),
      driver: { firstName: "Synthetic", lastName: "User" },
    };
    expect(await listCalendarEvents(client, ownerUserId, query)).toEqual({
      outcome: "found",
      hasMore: false,
      items: [busy],
    });
    await insertEquipment(client, first, period);
    expect(
      await listCalendarEvents(client, ownerUserId, {
        ...range,
        view: "overview",
      }),
    ).toMatchObject({
      outcome: "found",
      hasMore: false,
      items: expect.arrayContaining([
        busy,
        expect.objectContaining({
          kind: "BOOKING",
          equipmentId: first.equipmentId,
        }),
        expect.objectContaining({
          kind: "DRIVER_BOOKING",
          driverUserId: otherDriver,
        }),
      ]),
    });
    const personal = () =>
      listCalendarEvents(client, sharedDriver, { ...range, view: "overview" });
    expect(await personal()).toMatchObject({
      outcome: "found",
      hasMore: false,
      items: [{ kind: "MY_BOOKING", companyName: "Synthetic company" }],
    });
    try {
      await client.company.update({
        where: { id: first.companyId },
        data: { status: "BLOCKED" },
      });
      expect(await listCalendarEvents(client, ownerUserId, query)).toEqual({
        outcome: "found",
        hasMore: false,
        items: [],
      });
      expect(
        await createEquipmentUnavailability(
          client,
          ownerUserId,
          first.equipmentId,
          { startAt: period.start, endAt: period.end, timeZone: "UTC" },
        ),
      ).toEqual({ outcome: "denied" });
    } finally {
      await client.company.update({
        where: { id: first.companyId },
        data: { status: "ACTIVE" },
      });
    }
    expect(await listCalendarEvents(client, ownerUserId, query)).toEqual({
      outcome: "found",
      hasMore: false,
      items: [busy],
    });
    expect(
      await endCompanyDriverMembership(client, ownerUserId, sharedDriver),
    ).toEqual({ outcome: "saved" });
    expect(await listCalendarEvents(client, ownerUserId, query)).toEqual({
      outcome: "not-found",
    });
    const remaining = await listCalendarEvents(client, ownerUserId, {
      ...range,
      view: "drivers",
    });
    expect(remaining).toMatchObject({
      outcome: "found",
      hasMore: false,
      items: [{ kind: "DRIVER_BOOKING", driverUserId: otherDriver }],
    });
    expect(await personal()).toMatchObject({
      outcome: "found",
      items: [{ kind: "MY_BOOKING" }],
    });
    await client.userProfile.update({
      where: { userId: sharedDriver },
      data: { status: "DEACTIVATED" },
    });
    expect(await personal()).toEqual({ outcome: "denied" });
  });
});
