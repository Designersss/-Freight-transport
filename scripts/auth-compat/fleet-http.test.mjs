import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import pg from "pg";
import { DatabaseService } from "../../apps/api/dist/database/database.service.js";
import { issueRegistrationEmailProof } from "../../packages/auth/dist/registration-email-proof.js";
import {
  createAuthHttpRuntime,
  parseAuthConfig,
} from "../../packages/auth/dist/runtime.js";

const origin = "http://127.0.0.1:4000";
const webOrigin = "http://127.0.0.1:3000";
const base = "/api/v1/auth";

test("fleet HTTP uses real sessions and isolates owners and drivers", async () => {
  const databaseUrl = process.env.AUTH_COMPAT_DATABASE_URL;
  assert.ok(databaseUrl);
  const target = new URL(databaseUrl);
  assert.equal(target.hostname, "127.0.0.1");
  assert.equal(target.pathname, "/freight_auth_compat");
  const config = parseAuthConfig({
    NODE_ENV: "test",
    AUTH_BASE_URL: origin,
    AUTH_WEB_ORIGIN: webOrigin,
    AUTH_SECRET: randomBytes(32).toString("hex"),
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: process.env.AUTH_COMPAT_SMTP_PORT,
    SMTP_SECURITY: "local",
    SMTP_FROM: "auth@movaro.test",
  });
  const database = new DatabaseService(databaseUrl);
  const runtime = createAuthHttpRuntime(
    config,
    databaseUrl,
    undefined,
    database,
    database,
    database,
    database,
  );
  const pool = new pg.Pool({ connectionString: databaseUrl });
  const clientIps = new Map();
  const call = (
    path,
    body,
    cookie,
    requestOrigin = webOrigin,
    ip = clientIps.get(cookie) ?? "192.0.2.61",
  ) =>
    runtime.handle(
      new Request(`${origin}${base}${path}`, {
        method: "POST",
        headers: {
          origin: requestOrigin,
          "content-type": "application/json",
          "x-movaro-client-ip": ip,
          ...(cookie ? { cookie } : {}),
        },
        body: JSON.stringify(body),
      }),
    );
  const fleet = (body, cookie, requestOrigin) =>
    call("/fleet", body, cookie, requestOrigin);
  try {
    const { rows } = await pool.query(
      "SELECT id FROM regions WHERE country_code = 'RU' AND active LIMIT 1",
    );
    assert.equal(rows.length, 1);
    async function register(role, ip) {
      const suffix = randomBytes(8).toString("hex");
      const email = `fleet_${suffix}@example.test`;
      const browser = randomBytes(32).toString("base64url");
      const password = randomBytes(24).toString("hex");
      const token = await issueRegistrationEmailProof(
        pool,
        email,
        browser,
        password,
      );
      const result = await call(
        "/registration/email/complete",
        {
          token,
          locale: "ru",
          registration: {
            username: `fleet_${suffix}`,
            profile: {
              firstName: "Fleet",
              lastName: "Test",
              birthDate: "1998-05-15",
              role,
              ...(role === "COMPANY_OWNER"
                ? {
                    companyName: `Fleet ${suffix}`,
                    regionIds: [rows[0].id],
                  }
                : {}),
            },
          },
        },
        `movaro-registration-browser=${browser}`,
        webOrigin,
        ip,
      );
      assert.equal(result.status, 200);
      const cookie = result.headers
        .getSetCookie()
        .map((value) => value.split(";")[0])
        .join("; ");
      assert.match(cookie, /session_token=/);
      clientIps.set(cookie, ip);
      return cookie;
    }
    // Each synthetic browser keeps its own ingress IP and rate-limit budget.
    const owner = await register("COMPANY_OWNER", "192.0.2.62");
    const foreign = await register("COMPANY_OWNER", "192.0.2.63");
    const driver = await register("DRIVER", "192.0.2.64");
    const dispatcher = await register("DISPATCHER", "192.0.2.65");
    const list = { action: "equipment-list", offset: 0, archived: false };
    assert.equal((await fleet(list)).status, 401);
    assert.equal((await fleet(list, dispatcher)).status, 403);
    assert.equal((await fleet(list, driver)).status, 403);
    assert.equal(
      (await fleet(list, owner, "https://untrusted.invalid")).status,
      403,
    );
    assert.equal(
      (await fleet({ ...list, ownerUserId: "other" }, owner)).status,
      400,
    );
    const mine = await fleet(list, owner);
    assert.equal(mine.status, 200);
    assert.equal(mine.headers.get("cache-control"), "no-store");
    assert.deepEqual(await mine.json(), {
      outcome: "found",
      companyStatus: "ACTIVE",
      items: [],
      hasMore: false,
    });
    const created = await fleet({ action: "invitation-create" }, owner);
    assert.equal(created.status, 200);
    const invitation = await created.json();
    assert.match(invitation.token, /^[A-Za-z0-9_-]{43}$/);
    const accepted = await fleet(
      { action: "invitation-accept", token: invitation.token },
      driver,
    );
    assert.equal(accepted.status, 200);
    const membership = await accepted.json();
    assert.equal(membership.outcome, "joined");
    const repeated = await fleet(
      { action: "invitation-accept", token: invitation.token },
      driver,
    );
    assert.equal(repeated.status, 400);
    const ownCompanies = await fleet(
      { action: "my-companies", offset: 0 },
      driver,
    );
    assert.equal(ownCompanies.status, 200);
    const companies = await ownCompanies.json();
    assert.equal(companies.items.length, 1);
    assert.equal(companies.items[0].company.id, membership.companyId);
    const foreignDrivers = await fleet(
      { action: "driver-list", offset: 0, ended: false },
      foreign,
    );
    assert.equal(foreignDrivers.status, 200);
    assert.deepEqual((await foreignDrivers.json()).items, []);
    const invitations = await fleet(
      { action: "invitation-list", offset: 0 },
      owner,
    );
    assert.equal(invitations.status, 200);
    const body = await invitations.text();
    assert.ok(!body.includes(invitation.token));
    assert.ok(!body.includes("tokenHash"));

    // The same real driver can join a second company through a distinct link.
    const foreignInvite = await fleet({ action: "invitation-create" }, foreign);
    assert.equal(foreignInvite.status, 200);
    const secondInvitation = await foreignInvite.json();
    const secondJoin = await fleet(
      { action: "invitation-accept", token: secondInvitation.token },
      driver,
    );
    assert.equal(secondJoin.status, 200);
    const secondMembership = await secondJoin.json();
    assert.notEqual(secondMembership.companyId, membership.companyId);

    const driverList = await fleet(
      { action: "driver-list", offset: 0, ended: false },
      owner,
    );
    assert.equal(driverList.status, 200);
    const { items } = await driverList.json();
    assert.equal(items.length, 1);
    const driverUserId = items[0].driverUserId;
    const categoryName = `Fleet ${randomBytes(8).toString("hex")}`;
    const category = await database.createCategory({
      nameRu: categoryName,
      nameEn: categoryName,
    });
    assert.equal(category.outcome, "saved");
    const categoryId = category.category.id;
    const machine = {
      action: "equipment-create",
      categoryId,
      brand: "JCB",
      model: "3CX",
      registrationNumber: "A 123 / test",
    };
    assert.equal(
      (await fleet({ ...machine, registrationNumber: " " }, owner)).status,
      400,
    );
    const firstMachine = await fleet(machine, owner);
    const secondMachine = await fleet(machine, foreign);
    assert.equal(firstMachine.status, 200);
    assert.equal(secondMachine.status, 200);
    const firstEquipmentId = (await firstMachine.json()).equipmentId;
    const secondEquipmentId = (await secondMachine.json()).equipmentId;
    assert.notEqual(firstEquipmentId, secondEquipmentId);
    const assign = { action: "driver-assign", driverUserId };
    assert.equal(
      (await fleet({ ...assign, equipmentId: secondEquipmentId }, owner))
        .status,
      404,
    );
    assert.equal(
      (await fleet({ ...assign, equipmentId: firstEquipmentId }, owner)).status,
      200,
    );
    assert.equal(
      (await fleet({ ...assign, equipmentId: secondEquipmentId }, foreign))
        .status,
      200,
    );
    const rate = { action: "driver-rate", driverUserId, categoryId };
    assert.equal(
      (await fleet({ ...rate, hourlyRate: "800.25" }, owner)).status,
      200,
    );
    assert.equal(
      (await fleet({ ...rate, hourlyRate: "1200.50" }, foreign)).status,
      200,
    );
    async function readOwnCompany(companyId) {
      const result = await fleet({ action: "my-company", companyId }, driver);
      assert.equal(result.status, 200);
      return (await result.json()).driver;
    }
    const firstCard = await readOwnCompany(membership.companyId);
    const secondCard = await readOwnCompany(secondMembership.companyId);
    assert.deepEqual(
      firstCard.equipment.map((item) => item.id),
      [firstEquipmentId],
    );
    assert.deepEqual(
      secondCard.equipment.map((item) => item.id),
      [secondEquipmentId],
    );
    assert.equal(firstCard.rates[0].hourlyRate, "800.25");
    assert.equal(secondCard.rates[0].hourlyRate, "1200.50");
    assert.deepEqual(
      firstCard.eligibleCategories.map((item) => item.id),
      [categoryId],
    );
    assert.deepEqual(
      secondCard.eligibleCategories.map((item) => item.id),
      [categoryId],
    );
    const end = await fleet({ action: "driver-end", driverUserId }, owner);
    assert.equal(end.status, 200);
    assert.equal(
      (
        await fleet(
          { action: "my-company", companyId: membership.companyId },
          driver,
        )
      ).status,
      404,
    );
    const remaining = await fleet(
      { action: "my-companies", offset: 0 },
      driver,
    );
    assert.equal(remaining.status, 200);
    assert.deepEqual(
      (await remaining.json()).items.map((item) => item.company.id),
      [secondMembership.companyId],
    );
    assert.deepEqual(
      await readOwnCompany(secondMembership.companyId),
      secondCard,
    );
  } finally {
    await Promise.all([
      runtime.close(),
      pool.end(),
      database.onModuleDestroy(),
    ]);
  }
});
