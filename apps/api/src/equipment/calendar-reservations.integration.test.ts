import { randomUUID } from "node:crypto";
import {
  assignCompanyDriver,
  createDatabaseClient,
  createEquipmentUnavailability,
  type DatabaseClient,
  type DatabaseTransaction,
  endCompanyDriverMembership,
  findOwnedCalendarPairs,
  readOwnedDriverAvailability,
  readOwnedEquipmentAvailability,
  releaseEquipmentUnavailability,
  setCompanyEquipmentStatus,
  setDriverCategoryRate,
  unassignCompanyDriver,
} from "@freight/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseApiConfig } from "../config/api-config.js";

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
    expect(
      await findOwnedCalendarPairs(client, driver, [place]),
    ).toEqual({ outcome: "denied" });
  });
});
