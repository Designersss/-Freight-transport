import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { test } from "node:test";
import pg from "pg";
import { createEmailAuth } from "../../packages/auth/dist/auth.js";
import { handleEmailRegistration } from "../../packages/auth/dist/registration-email-http.js";
import {
  issueRegistrationEmailProof,
  readRegistrationEmailProof,
} from "../../packages/auth/dist/registration-email-proof.js";
import {
  createAuthHttpRuntime,
  parseAuthConfig,
} from "../../packages/auth/dist/runtime.js";

test("registration creates only the mailbox owner account", async () => {
  const database = new URL(process.env.AUTH_COMPAT_DATABASE_URL);
  assert.equal(database.hostname, "127.0.0.1");
  assert.equal(database.pathname, "/freight_auth_compat");
  const pool = new pg.Pool({ connectionString: database.href });
  const origin = "http://127.0.0.1:4000";
  const webOrigin = "http://127.0.0.1:3000";
  const secret = randomBytes(32).toString("hex");
  const runtime = createAuthHttpRuntime(
    parseAuthConfig({
      NODE_ENV: "test",
      AUTH_BASE_URL: origin,
      AUTH_WEB_ORIGIN: webOrigin,
      AUTH_SECRET: secret,
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: process.env.AUTH_COMPAT_SMTP_PORT,
      SMTP_SECURITY: "local",
      SMTP_FROM: "auth@movaro.test",
    }),
    database.href,
  );
  const email = `${randomBytes(12).toString("hex")}@example.test`;
  const password = randomBytes(24).toString("hex");
  const browser = randomBytes(32).toString("base64url");
  const browserCookie = `movaro-registration-browser=${browser}`;
  const registration = {
    username: `owner_${randomBytes(8).toString("hex")}`,
    profile: {
      firstName: "Mailbox",
      lastName: "Owner",
      role: "DRIVER",
      birthDate: "1998-05-15",
    },
  };
  const call = (path, body, ip = "192.0.2.90", cookie = browserCookie) =>
    runtime.handle(
      new Request(`${origin}/api/v1/auth/${path}`, {
        method: "POST",
        headers: {
          origin: webOrigin,
          "content-type": "application/json",
          "x-movaro-client-ip": ip,
          cookie,
        },
        body: JSON.stringify(body),
      }),
    );
  try {
    const untrustedPassword = randomBytes(24).toString("hex");
    assert.equal(
      (
        await call("sign-up/email", {
          email,
          password: untrustedPassword,
          registration,
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await call("registration/email/complete", {
          token: "a".repeat(43),
          registration,
          locale: "en",
        })
      ).status,
      400,
    );
    const token = await issueRegistrationEmailProof(
      pool,
      email,
      browser,
      password,
    );
    const otherBrowser = `movaro-registration-browser=${randomBytes(32).toString("base64url")}`;
    assert.equal(
      (
        await call(
          "registration/email/read",
          { token },
          "192.0.2.91",
          otherBrowser,
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await call(
          "registration/email/complete",
          { token, registration, locale: "en" },
          "192.0.2.91",
          otherBrowser,
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await call("registration/email/complete", {
          token,
          password: untrustedPassword,
          registration,
          locale: "en",
        })
      ).status,
      400,
    );
    for (const locale of [undefined, "de", null]) {
      const invalid = await call("registration/email/complete", {
        token,
        registration,
        locale,
      });
      assert.equal(invalid.status, 400);
    }
    const read = await call("registration/email/read", { token });
    assert.equal(read.status, 200);
    assert.deepEqual(await read.json(), { email });
    assert.equal(read.headers.get("set-cookie"), null);
    const before = await pool.query('SELECT id FROM "user" WHERE email = $1', [
      email,
    ]);
    assert.equal(before.rowCount, 0);
    const competing = await Promise.all([
      call("registration/email/complete", {
        token,
        registration,
        locale: "en",
      }),
      call(
        "registration/email/complete",
        { token, registration, locale: "en" },
        "192.0.2.91",
      ),
    ]);
    const result = competing.find((response) => response.ok);
    assert.ok(result);
    assert.equal(competing.filter((response) => response.ok).length, 1);
    const rejected = competing.find((response) => !response.ok);
    assert.ok(rejected);
    assert.ok([400, 409].includes(rejected.status));
    assert.equal(rejected.headers.get("set-cookie"), null);
    assert.equal(result.status, 200);
    assert.match(result.headers.get("set-cookie") ?? "", /session_token=/);
    assert.deepEqual(await result.json(), { success: true, signedIn: true });
    const sessions = await pool.query(
      `SELECT s."adminSession", s."emailLoginProof", s."emailLoginRevision"
       FROM "session" s JOIN "user" u ON u.id = s."userId"
       WHERE u.email = $1`,
      [email],
    );
    assert.deepEqual(sessions.rows, [
      { adminSession: false, emailLoginProof: null, emailLoginRevision: null },
    ]);
    const direct = await call("registration/finish-login", {});
    assert.equal(direct.status, 404);
    assert.equal(direct.headers.get("set-cookie"), null);
    const after = await pool.query(
      `SELECT u."emailVerified", u.username, p.role,
         p.first_name, p.locale, a."registrationProofHash", a."registrationProfile"
       FROM "user" u JOIN user_profiles p ON p.user_id = u.id
       JOIN "account" a ON a."userId" = u.id AND a."providerId" = 'credential'
       WHERE u.email = $1`,
      [email],
    );
    assert.deepEqual(after.rows, [
      {
        emailVerified: true,
        username: registration.username,
        role: "DRIVER",
        first_name: "Mailbox",
        locale: "en",
        registrationProofHash: null,
        registrationProfile: null,
      },
    ]);
    assert.equal(
      (await call("registration/email/read", { token })).status,
      400,
    );
    assert.equal(
      (
        await call("registration/email/complete", {
          token,
          password: untrustedPassword,
          registration,
          locale: "en",
        })
      ).status,
      400,
    );
    assert.equal(
      (await call("sign-in/email", { email, password: untrustedPassword }))
        .status,
      401,
    );
    const duplicateProof = await issueRegistrationEmailProof(
      pool,
      email,
      browser,
      untrustedPassword,
    );
    assert.equal(
      (await call("registration/email/read", { token: duplicateProof })).status,
      409,
    );
    const duplicate = await call("registration/email/complete", {
      token: duplicateProof,
      locale: "ru",
      registration: {
        ...registration,
        username: `other_${randomBytes(8).toString("hex")}`,
      },
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.headers.get("set-cookie"), null);
    const login = await call("sign-in/email", {
      email,
      password,
    });
    assert.equal(login.status, 200);
    assert.ok(login.headers.get("set-cookie"));
    // Invalid proofs are charged before lookup; a different source can
    // still confirm. Mapped IPv4 shares the original address budget.
    for (let i = 0; i < 10; i++) {
      const attempt = await call(
        "registration/email/complete",
        { token: "b".repeat(43), registration, locale: "en" },
        "192.0.2.93",
      );
      assert.equal(attempt.status, 400);
    }
    const limited = await call(
      "registration/email/complete",
      { token: "b".repeat(43), registration, locale: "en" },
      "::ffff:192.0.2.93",
    );
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) > 0);
    const otherSource = await call(
      "registration/email/complete",
      { token: "b".repeat(43), registration, locale: "en" },
      "192.0.2.94",
    );
    assert.equal(otherSource.status, 400);

    const ownerEmail = `${randomBytes(12).toString("hex")}@example.test`;
    const ownerToken = await issueRegistrationEmailProof(
      pool,
      ownerEmail,
      browser,
      password,
    );
    const { rows: regions } = await pool.query(
      "SELECT id FROM regions WHERE country_code = 'RU' AND active ORDER BY id LIMIT 2",
    );
    const regionIds = regions.map((region) => region.id);
    assert.equal(regionIds.length, 2);
    const owner = {
      username: `company_${randomBytes(8).toString("hex")}`,
      profile: {
        ...registration.profile,
        role: "COMPANY_OWNER",
        companyName: "New Company",
      },
    };
    const completeOwner = (profile) =>
      call(
        "registration/email/complete",
        {
          token: ownerToken,
          registration: { ...owner, profile },
          locale: "en",
        },
        "192.0.2.97",
      );
    assert.equal((await completeOwner(owner.profile)).status, 400);
    const invalidRegion = await completeOwner({
      ...owner.profile,
      regionIds: ["7c5e1ba2-3f65-4122-875d-55a1c03a0d42"],
    });
    assert.equal(invalidRegion.status, 400);
    assert.deepEqual(await invalidRegion.json(), { code: "INVALID_REGIONS" });
    assert.equal(
      (await pool.query('SELECT id FROM "user" WHERE email = $1', [ownerEmail]))
        .rowCount,
      0,
    );
    assert.equal(
      await readRegistrationEmailProof(pool, ownerToken, browser),
      ownerEmail,
    );
    const ownerResult = await completeOwner({ ...owner.profile, regionIds });
    assert.equal(ownerResult.status, 200);
    const company = await pool.query(
      `SELECT c.name, array_agg(cr.region_id ORDER BY cr.region_id) AS regions
       FROM "user" u JOIN companies c ON c.owner_user_id = u.id
       JOIN company_regions cr ON cr.company_id = c.id
       WHERE u.email = $1 GROUP BY c.id`,
      [ownerEmail],
    );
    assert.deepEqual(company.rows, [
      { name: "New Company", regions: [...regionIds].sort() },
    ]);

    // Independent links for the same mailbox must not create two accounts.
    const anotherEmail = `${randomBytes(12).toString("hex")}@example.test`;
    const passwords = [
      randomBytes(24).toString("hex"),
      randomBytes(24).toString("hex"),
    ];
    const links = await Promise.all(
      passwords.map((value) =>
        issueRegistrationEmailProof(pool, anotherEmail, browser, value),
      ),
    );
    const accounts = links.map((token, index) => ({
      token,
      password: passwords[index],
      registration: {
        ...registration,
        username: `race_${randomBytes(8).toString("hex")}`,
        profile: { ...registration.profile, firstName: `Owner ${index}` },
      },
    }));
    const outcomes = await Promise.all(
      accounts.map(({ token, registration }, index) =>
        call(
          "registration/email/complete",
          { token, registration, locale: "en" },
          `192.0.2.${95 + index}`,
        ),
      ),
    );
    assert.deepEqual(outcomes.map(({ status }) => status).sort(), [200, 409]);
    const winner = outcomes[0].ok ? accounts[0] : accounts[1];
    const loser = outcomes[0].ok ? accounts[1] : accounts[0];
    const committed = await pool.query(
      `SELECT u.username, p.first_name
       FROM "user" u JOIN user_profiles p ON p.user_id = u.id
       WHERE u.email = $1`,
      [anotherEmail],
    );
    assert.deepEqual(committed.rows, [
      {
        username: winner.registration.username,
        first_name: winner.registration.profile.firstName,
      },
    ]);
    const losingRead = await call("registration/email/read", {
      token: loser.token,
    });
    assert.equal(losingRead.status, 409);
    const losingLogin = await call(
      "sign-in/email",
      { email: anotherEmail, password: loser.password },
      "192.0.2.97",
    );
    assert.equal(losingLogin.status, 401);
    const winningLogin = await call(
      "sign-in/email",
      { email: anotherEmail, password: winner.password },
      "192.0.2.97",
    );
    assert.equal(winningLogin.status, 200);

    const reader = "192.0.2.98";
    const readerDigest = createHmac("sha256", secret)
      .update(reader)
      .digest("hex");
    // Seed only this synthetic reader's bucket to its last allowed attempt.
    await pool.query(
      `INSERT INTO auth_mail_rate_limits (key, count, expires_at)
       VALUES ($1, 59, now() + interval '1 minute')`,
      [`registration:read:ip:${readerDigest}`],
    );
    const readableEmail = `${randomBytes(12).toString("hex")}@example.test`;
    const readableToken = await issueRegistrationEmailProof(
      pool,
      readableEmail,
      browser,
      password,
    );
    const lastRead = await call(
      "registration/email/read",
      { token: readableToken },
      reader,
    );
    assert.equal(lastRead.status, 200);
    assert.deepEqual(await lastRead.json(), { email: readableEmail });
    const blockedRead = await call(
      "registration/email/read",
      { token: "c".repeat(43) },
      `::ffff:${reader}`,
    );
    assert.equal(blockedRead.status, 429);
    assert.ok(Number(blockedRead.headers.get("retry-after")) > 0);
    const independentRead = await call(
      "registration/email/read",
      { token: readableToken },
      "192.0.2.99",
    );
    assert.equal(independentRead.status, 200);
    assert.equal(
      (
        await call(
          "registration/email/complete",
          { token: "c".repeat(43), registration, locale: "en" },
          reader,
        )
      ).status,
      400,
    );
  } finally {
    await runtime.close();
    await pool.end();
  }
});

test("failed registration mail preserves earlier proof", async () => {
  const database = new URL(process.env.AUTH_COMPAT_DATABASE_URL);
  assert.equal(database.hostname, "127.0.0.1");
  assert.equal(database.pathname, "/freight_auth_compat");
  const pool = new pg.Pool({ connectionString: database.href });
  const email = `${randomBytes(12).toString("hex")}@example.test`;
  const config = parseAuthConfig({
    NODE_ENV: "test",
    AUTH_BASE_URL: "http://127.0.0.1:4000",
    AUTH_WEB_ORIGIN: "http://127.0.0.1:3000",
    AUTH_SECRET: randomBytes(32).toString("hex"),
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: process.env.AUTH_COMPAT_SMTP_PORT,
    SMTP_SECURITY: "local",
    SMTP_FROM: "auth@movaro.test",
  });
  const delivered = [];
  const browser = randomBytes(32).toString("base64url");
  const password = randomBytes(24).toString("hex");
  // Inject the transport error only in this test. The handler, SQL and
  // auth instance are real; the successful SMTP path is covered by Mailpit.
  const mailer = {
    async send(kind, recipient, url) {
      delivered.push({ kind, recipient, url });
      throw new Error("Synthetic SMTP failure");
    },
  };
  const auth = createEmailAuth(config, pool, mailer);
  const startUrl = new URL(
    "/api/v1/auth/registration/email/start",
    config.AUTH_BASE_URL,
  );
  const start = () =>
    handleEmailRegistration(
      new Request(startUrl, {
        method: "POST",
        headers: {
          origin: config.AUTH_WEB_ORIGIN,
          "content-type": "application/json",
          "x-movaro-client-ip": "192.0.2.100",
        },
        body: JSON.stringify({ email, password }),
      }),
      config,
      auth,
      pool,
      mailer,
    );
  try {
    const earlier = await issueRegistrationEmailProof(
      pool,
      email,
      browser,
      password,
    );
    const failed = await start();
    assert.equal(failed.status, 503);
    assert.deepEqual(await failed.json(), { code: "AUTH_REQUEST_FAILED" });
    assert.equal(failed.headers.get("set-cookie"), null);
    assert.equal(delivered.length, 1);
    const message = delivered[0];
    assert.equal(message.kind, "registration-email");
    assert.equal(message.recipient, email);
    const link = new URL(message.url);
    assert.equal(link.origin, config.AUTH_WEB_ORIGIN);
    assert.equal(link.pathname, "/signup/confirm");
    assert.equal(link.search, "");
    const failedToken = new URLSearchParams(link.hash.slice(1)).get("token");
    assert.ok(failedToken);
    const failedProof = await pool.query(
      "SELECT token_hash FROM registration_email_proofs WHERE token_hash = $1",
      [createHash("sha256").update(failedToken).digest("hex")],
    );
    assert.equal(failedProof.rowCount, 0);
    assert.equal(
      await readRegistrationEmailProof(pool, earlier, browser),
      email,
    );
    const users = await pool.query('SELECT id FROM "user" WHERE email = $1', [
      email,
    ]);
    assert.equal(users.rowCount, 0);
    const retry = await start();
    assert.equal(retry.status, 429);
    assert.ok(Number(retry.headers.get("retry-after")) > 0);
    assert.equal(delivered.length, 1);
  } finally {
    try {
      await pool.query(
        "DELETE FROM registration_email_proofs WHERE email = $1",
        [email],
      );
    } finally {
      await pool.end();
    }
  }
});
