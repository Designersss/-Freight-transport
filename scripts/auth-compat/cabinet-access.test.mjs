import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { hashPassword } from "better-auth/crypto";
import pg from "pg";
import { DatabaseService } from "../../apps/api/dist/database/database.service.js";
import { createFirstAdmin } from "../../packages/auth/dist/admin-bootstrap.js";
import {
  createAuthHttpRuntime,
  parseAuthConfig,
} from "../../packages/auth/dist/runtime.js";

test("public cabinets require a live completed profile of the exact role", async () => {
  const target = new URL(process.env.AUTH_COMPAT_DATABASE_URL);
  assert.equal(target.hostname, "127.0.0.1");
  assert.equal(target.pathname, "/freight_auth_compat");
  const pool = new pg.Pool({ connectionString: target.href });
  const origin = "http://127.0.0.1:4000";
  const webOrigin = "http://127.0.0.1:3000";
  const config = parseAuthConfig({
    NODE_ENV: "test",
    AUTH_BASE_URL: origin,
    AUTH_WEB_ORIGIN: webOrigin,
    AUTH_SECRET: randomBytes(32).toString("hex"),
    AUTH_ADMIN_ORIGIN: "http://127.0.0.1:3001",
    AUTH_ADMIN_SECRET: randomBytes(32).toString("hex"),
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: process.env.AUTH_COMPAT_SMTP_PORT,
    SMTP_SECURITY: "local",
    SMTP_FROM: "auth@movaro.test",
  });
  const database = new DatabaseService(target.href);
  const runtime = createAuthHttpRuntime(
    config,
    target.href,
    undefined,
    database,
    database,
    database,
  );
  const companyIds = [];
  const password = "cabinet-access-test-password";
  const passwordHash = await hashPassword(password);
  const roles = [
    ["COMPANY_OWNER", "/cabinet/company-owner"],
    ["DISPATCHER", "/cabinet/dispatcher"],
    ["DRIVER", "/cabinet/driver"],
  ];

  const call = (path, cookie, body, ip = "192.0.2.201") =>
    runtime.handle(
      new Request(`${origin}/api/v1/auth${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          origin: webOrigin,
          "content-type": "application/json",
          "x-movaro-client-ip": ip,
          ...(cookie ? { cookie } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );

  async function createIdentity(role, ip) {
    const id = randomUUID();
    const email = `${id}@example.test`;
    await pool.query(
      'INSERT INTO "user" (id, name, email, "emailVerified", username) VALUES ($1, $2, $3, true, $4)',
      [id, "Test User", email, `rb_${id.replaceAll("-", "").slice(0, 20)}`],
    );
    if (role)
      await pool.query(
        `INSERT INTO user_profiles (user_id, first_name, last_name, role, birth_date, company_name)
         VALUES ($1, 'Test', 'User', $2, '1998-05-15', $3)`,
        [id, role, role === "COMPANY_OWNER" ? "Test Equipment" : null],
      );
    await pool.query(
      'INSERT INTO "account" (id, "userId", "providerId", "accountId", password) VALUES ($1, $2, $3, $4, $5)',
      [randomUUID(), id, "credential", id, passwordHash],
    );
    const login = await call(
      "/sign-in/email",
      undefined,
      { email, password },
      ip,
    );
    return {
      id,
      login,
      cookie: login.headers
        .getSetCookie()
        .map((value) => value.split(";")[0])
        .join("; "),
    };
  }
  try {
    const search = { query: "Экскаватор", offset: 0 };
    const { rows: regions } = await pool.query(
      "SELECT id FROM regions WHERE country_code = 'RU' AND active ORDER BY id LIMIT 2",
    );
    assert.equal(regions.length, 2);
    const regionIds = regions.map((region) => region.id);
    const companySettings = { name: "Updated equipment", regionIds };
    assert.equal((await call("/company")).status, 401);
    assert.equal(
      (await call("/company", undefined, companySettings)).status,
      401,
    );
    assert.equal(
      (await call("/equipment-categories/search", undefined, search)).status,
      401,
    );
    for (const [, path] of roles) {
      assert.equal((await call(path)).status, 401);
    }
    for (const [index, [role, ownPath]] of roles.entries()) {
      const ip = `192.0.2.${210 + index}`;
      const { id, login, cookie } = await createIdentity(role, ip);
      assert.equal(login.status, 200);
      assert.match(cookie, /session_token=/);
      const categories = await call(
        "/equipment-categories/search",
        cookie,
        search,
        ip,
      );
      assert.equal(categories.status, 200);
      assert.ok(
        (await categories.json()).items.some(
          (item) => item.nameRu === "Экскаватор" && item.active,
        ),
      );
      assert.equal(
        (
          await call(
            "/equipment-categories/search",
            cookie,
            { ...search, activeOnly: false },
            ip,
          )
        ).status,
        400,
      );
      if (role === "COMPANY_OWNER") {
        const companyId = randomUUID();
        companyIds.push(companyId);
        await pool.query(
          "INSERT INTO companies (id, owner_user_id, name) VALUES ($1, $2, $3)",
          [companyId, id, "Test Equipment"],
        );
        await pool.query(
          "INSERT INTO company_regions (company_id, region_id) VALUES ($1, $2)",
          [companyId, regionIds[0]],
        );
        const before = await call("/company", cookie, undefined, ip);
        assert.equal(before.status, 200);
        assert.equal((await before.json()).id, companyId);
        for (const extra of [
          { companyId: randomUUID() },
          { ownerUserId: randomUUID() },
          { status: "BLOCKED" },
        ]) {
          assert.equal(
            (
              await call(
                "/company",
                cookie,
                { ...companySettings, ...extra },
                ip,
              )
            ).status,
            400,
          );
        }
        const updated = await call("/company", cookie, companySettings, ip);
        assert.equal(updated.status, 200);
        const saved = await updated.json();
        assert.equal(saved.id, companyId);
        assert.equal(saved.name, companySettings.name);
        assert.deepEqual(
          saved.regions.map((region) => region.id).sort(),
          [...regionIds].sort(),
        );
        const invalid = await call(
          "/company",
          cookie,
          { name: "Must not change", regionIds: [randomUUID()] },
          ip,
        );
        assert.equal(invalid.status, 400);
        assert.deepEqual(await invalid.json(), { code: "INVALID_REGIONS" });
        assert.deepEqual(
          await (await call("/company", cookie, undefined, ip)).json(),
          saved,
        );
        await pool.query(
          "UPDATE companies SET status = 'BLOCKED' WHERE id = $1",
          [companyId],
        );
        const blocked = await call("/company", cookie, companySettings, ip);
        assert.equal(blocked.status, 403);
        assert.deepEqual(await blocked.json(), { code: "COMPANY_BLOCKED" });
        assert.equal(
          (await (await call("/company", cookie, undefined, ip)).json()).status,
          "BLOCKED",
        );
      } else {
        assert.equal(
          (await call("/company", cookie, undefined, ip)).status,
          403,
        );
        assert.equal(
          (await call("/company", cookie, companySettings, ip)).status,
          403,
        );
      }
      for (const [required, path] of roles) {
        const result = await call(path, cookie, undefined, ip);
        assert.equal(result.status, role === required ? 200 : 403);
        if (role === required) assert.deepEqual(await result.json(), { role });
      }
      assert.equal(
        (await call(`${ownPath}?role=PLATFORM_ADMIN`, cookie, undefined, ip))
          .status,
        400,
      );
      assert.equal(
        (await call(ownPath, cookie, { role: "PLATFORM_ADMIN" }, ip)).status,
        405,
      );
      assert.equal(
        (await call("/cabinet/admin", cookie, undefined, ip)).status,
        404,
      );
      await pool.query(
        "UPDATE user_profiles SET status = 'DEACTIVATED' WHERE user_id = $1",
        [id],
      );
      assert.equal((await call(ownPath, cookie, undefined, ip)).status, 403);
      assert.equal((await call("/company", cookie, undefined, ip)).status, 403);
      await pool.query(
        "UPDATE user_profiles SET status = 'ACTIVE' WHERE user_id = $1",
        [id],
      );
      await pool.query('DELETE FROM "session" WHERE "userId" = $1', [id]);
      assert.equal((await call(ownPath, cookie, undefined, ip)).status, 401);
      assert.equal((await call("/company", cookie, undefined, ip)).status, 401);
    }
    const incomplete = await createIdentity(null, "192.0.2.220");
    assert.equal(incomplete.login.status, 200);
    assert.equal(
      (
        await call(
          "/cabinet/driver",
          incomplete.cookie,
          undefined,
          "192.0.2.220",
        )
      ).status,
      403,
    );
    const input = {
      email: `${randomUUID()}@example.test`,
      password: "admin-test-password-2026",
      firstName: "Test",
      lastName: "Admin",
      birthDate: "1998-05-15",
    };
    const created = await Promise.all([
      createFirstAdmin(pool, input),
      createFirstAdmin(pool, input),
    ]);
    assert.deepEqual(created.sort(), [false, true]);
    const publicLogin = await call(
      "/sign-in/email",
      undefined,
      { email: input.email, password: input.password },
      "192.0.2.221",
    );
    assert.equal(publicLogin.status, 401);
    const adminCall = (
      path,
      body,
      cookie,
      requestOrigin = config.AUTH_ADMIN_ORIGIN,
    ) =>
      runtime.handle(
        new Request(`${origin}/api/v1/auth/admin${path}`, {
          method: body === undefined ? "GET" : "POST",
          headers: {
            origin: requestOrigin,
            "content-type": "application/json",
            "x-movaro-client-ip": "192.0.2.222",
            ...(cookie ? { cookie } : {}),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      );
    const credentials = { email: input.email, password: input.password };
    assert.equal(
      (await adminCall("/sign-in/email", credentials, undefined, webOrigin))
        .status,
      403,
    );
    assert.equal((await adminCall("/sign-up/email", credentials)).status, 404);
    const login = await adminCall("/sign-in/email", credentials);
    assert.equal(login.status, 200);
    const cookie = login.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    assert.match(cookie, /movaro-admin\.session_token=/);
    const session = await adminCall("/get-session", undefined, cookie);
    assert.equal(session.status, 200);
    assert.equal((await session.json()).role, "PLATFORM_ADMIN");
    assert.equal((await call("/cabinet/driver", cookie)).status, 401);
    assert.equal((await call("/company", cookie)).status, 401);
    const path = "/equipment-categories";
    const list = { action: "search", query: "", offset: 0 };
    assert.equal((await adminCall(path, list)).status, 401);
    assert.equal((await adminCall(path, list, incomplete.cookie)).status, 401);
    assert.equal((await adminCall(path, list, cookie, webOrigin)).status, 403);
    assert.equal(
      (await call("/equipment-categories/search", cookie, search)).status,
      401,
    );
    const listResponse = await adminCall(path, list, cookie);
    assert.equal(listResponse.status, 200);
    assert.ok(
      (await listResponse.json()).items.some(
        (item) => item.nameRu === "Экскаватор",
      ),
    );
    const prefix = randomUUID();
    const create = {
      action: "create",
      nameRu: `${prefix} Тест`,
      nameEn: `${prefix} Test`,
    };
    try {
      const saved = await adminCall(path, create, cookie);
      assert.equal(saved.status, 200);
      const { category } = await saved.json();
      assert.equal(category.active, true);
      assert.equal((await adminCall(path, create, cookie)).status, 409);
      assert.equal(
        (await adminCall(path, { ...create, active: false }, cookie)).status,
        400,
      );
      assert.equal(
        (
          await adminCall(
            path,
            { action: "set-active", id: category.id, active: false },
            cookie,
          )
        ).status,
        200,
      );
      const renamed = await adminCall(
        path,
        {
          action: "rename",
          id: category.id,
          nameRu: `${prefix} Новая`,
          nameEn: `${prefix} New`,
        },
        cookie,
      );
      assert.equal(renamed.status, 200);
      assert.equal((await renamed.json()).category.active, false);
      const disabled = await adminCall(
        path,
        { ...list, query: prefix },
        cookie,
      );
      assert.equal(disabled.status, 200);
      assert.deepEqual(
        (await disabled.json()).items.map((item) => [item.id, item.active]),
        [[category.id, false]],
      );
      assert.equal(
        (
          await adminCall(
            path,
            { action: "set-active", id: randomUUID(), active: true },
            cookie,
          )
        ).status,
        404,
      );
    } finally {
      await pool.query(
        "DELETE FROM equipment_categories WHERE name_ru LIKE $1",
        [`${prefix}%`],
      );
    }
    assert.equal((await adminCall("/sign-out", {}, cookie)).status, 200);
    assert.equal((await adminCall(path, list, cookie)).status, 401);
    assert.equal(
      await (await adminCall("/get-session", undefined, cookie)).json(),
      null,
    );
  } finally {
    try {
      await pool.query(
        "DELETE FROM company_regions WHERE company_id = ANY($1::uuid[])",
        [companyIds],
      );
      await pool.query("DELETE FROM companies WHERE id = ANY($1::uuid[])", [
        companyIds,
      ]);
    } finally {
      await runtime.close();
      await database.onModuleDestroy();
      await pool.end();
    }
  }
});
