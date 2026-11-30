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
  const call = (path, body, cookie, requestOrigin = webOrigin) =>
    runtime.handle(
      new Request(`${origin}${base}${path}`, {
        method: "POST",
        headers: {
          origin: requestOrigin,
          "content-type": "application/json",
          "x-movaro-client-ip": "192.0.2.61",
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
    async function register(role) {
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
      );
      assert.equal(result.status, 200);
      const cookie = result.headers
        .getSetCookie()
        .map((value) => value.split(";")[0])
        .join("; ");
      assert.match(cookie, /session_token=/);
      return cookie;
    }
    const owner = await register("COMPANY_OWNER");
    const foreign = await register("COMPANY_OWNER");
    const driver = await register("DRIVER");
    const dispatcher = await register("DISPATCHER");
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
  } finally {
    await Promise.all([
      runtime.close(),
      pool.end(),
      database.onModuleDestroy(),
    ]);
  }
});
