import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import pg from "pg";
import { registerTelegramBotInternalRoute } from "../../apps/api/dist/auth/register-telegram-bot-internal-route.js";
import { DatabaseService } from "../../apps/api/dist/database/database.service.js";
import { createBotHandler } from "../../apps/bot/dist/handler.js";
import { createBotInternalApi } from "../../apps/bot/dist/internal-api.js";
import { handleTelegramBotCommand } from "../../packages/auth/dist/telegram-bot-internal.js";
import {
  confirmTelegramBotApproval,
  createTelegramBrowserCapability,
  startTelegramBotRequest,
} from "../../packages/auth/dist/telegram-bot-requests.js";

test("Internal bot commands validate ownership and require browser confirmation", async () => {
  const databaseUrl = process.env.AUTH_COMPAT_DATABASE_URL;
  assert.ok(databaseUrl);
  const target = new URL(databaseUrl);
  assert.equal(target.hostname, "127.0.0.1");
  assert.equal(target.pathname, "/freight_auth_compat");
  const pool = new pg.Pool({ connectionString: databaseUrl });
  const userId = String(randomBytes(6).readUIntBE(0, 6) + 1);
  const actor = { chatType: "private", chatId: userId, userId };
  const otherId = String(Number(userId) + 1);
  const other = { chatType: "private", chatId: otherId, userId: otherId };
  const browser = createTelegramBrowserCapability();
  const rateLimitSecret = randomBytes(32).toString("hex");

  async function send(command, status = 200) {
    const response = await handleTelegramBotCommand(
      pool,
      command,
      rateLimitSecret,
    );
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("set-cookie"), null);
    return response.json();
  }

  try {
    const list = {
      action: "fleet-list",
      actor,
      input: { action: "my-companies", offset: 0 },
    };
    assert.equal((await send(list)).result, null);
    assert.deepEqual(
      await send(
        {
          ...list,
          input: { action: "invitation-create" },
        },
        400,
      ),
      { code: "INVALID_REQUEST" },
    );
    assert.deepEqual(
      await send(
        {
          ...list,
          input: { ...list.input, companyId: browser },
        },
        400,
      ),
      { code: "INVALID_REQUEST" },
    );
    assert.deepEqual(
      await send(
        {
          ...list,
          actor: { ...actor, chatId: otherId },
        },
        400,
      ),
      { code: "INVALID_REQUEST" },
    );
    const request = await startTelegramBotRequest(pool, browser, {
      intent: "register",
      locale: "ru",
    });
    const requestId = request.id;
    const claim = {
      action: "claim",
      actor,
      deepLink: request.deepLink,
      names: { firstName: "Synthetic", lastName: "Driver" },
    };
    for (const invalid of [
      { ...claim, action: "unknown" },
      { ...claim, browserCapability: browser },
      { ...claim, actor: { ...actor, chatId: otherId } },
      { ...claim, actor: { ...actor, chatType: "group" } },
      { ...claim, names: { firstName: "x".repeat(129) } },
      { action: "draft-read", actor, draftId: "invalid" },
    ]) {
      assert.deepEqual(await send(invalid, 400), {
        code: "INVALID_REQUEST",
      });
    }
    const claimed = (await send(claim)).result;
    assert.equal(claimed.id, requestId);
    assert.equal(claimed.needsContact, true);
    assert.equal(claimed.browserHash, undefined);
    assert.equal(
      (await send({ action: "approve", actor: other, requestId })).result,
      null,
    );
    const contact = {
      userId,
      phoneNumber: "+12025550123",
      forwarded: false,
    };
    assert.deepEqual(
      await send(
        {
          action: "contact",
          actor,
          requestId,
          contact: { ...contact, forwarded: true },
        },
        400,
      ),
      { code: "INVALID_REQUEST" },
    );
    assert.equal(
      (await send({ action: "contact", actor, requestId, contact })).result,
      true,
    );
    const proof = (await send({ action: "approve", actor, requestId })).result;
    assert.match(proof, /^[A-Za-z0-9_-]{43}$/);
    const begin = { action: "draft-begin", actor, requestId, channel: "bot" };
    assert.equal((await send(begin)).result, null);
    assert.equal(
      await confirmTelegramBotApproval(pool, browser, requestId, proof),
      true,
    );
    assert.equal((await send(begin)).result, requestId);
    const read = { action: "draft-read", actor, draftId: requestId };
    const draft = (await send(read)).result;
    assert.equal(draft.id, requestId);
    assert.equal(draft.phoneNumber, undefined);
    assert.equal(draft.telegramUserId, undefined);
    assert.equal(draft.browserHash, undefined);
    assert.equal((await send({ ...read, actor: other })).result, null);
    const update = {
      action: "draft-update",
      actor,
      draftId: requestId,
      mutation: { action: "edit", revision: 0, firstName: "Edited" },
    };
    assert.equal((await send(update)).result.revision, 1);
    assert.equal((await send(update)).result, null);
    assert.equal(
      (
        await send({
          action: "draft-cancel",
          actor,
          draftId: requestId,
          revision: 1,
        })
      ).result,
      true,
    );
    assert.equal((await send(read)).result, null);
  } finally {
    await pool.end();
  }
});

test("Region search requires the live owner draft in the bot channel", async () => {
  const databaseUrl = process.env.AUTH_COMPAT_DATABASE_URL;
  assert.ok(databaseUrl);
  const target = new URL(databaseUrl);
  assert.equal(target.hostname, "127.0.0.1");
  assert.equal(target.pathname, "/freight_auth_compat");
  const pool = new pg.Pool({ connectionString: databaseUrl });
  const database = new DatabaseService(databaseUrl);
  const userId = String(randomBytes(6).readUIntBE(0, 6) + 1);
  const actor = { chatType: "private", chatId: userId, userId };
  const otherId = String(Number(userId) + 1);
  const other = { chatType: "private", chatId: otherId, userId: otherId };
  const browser = createTelegramBrowserCapability();
  const secret = randomBytes(32).toString("hex");

  async function send(command, status = 200) {
    const response = await handleTelegramBotCommand(
      pool,
      command,
      secret,
      database,
    );
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "no-store");
    return response.json();
  }

  async function result(command) {
    return (await send(command)).result;
  }

  let draftId;
  try {
    const request = await startTelegramBotRequest(pool, browser, {
      intent: "register",
      locale: "ru",
    });
    draftId = request.id;
    assert.ok(
      await result({
        action: "claim",
        actor,
        deepLink: request.deepLink,
        names: { firstName: "Synthetic", lastName: "Owner" },
      }),
    );
    assert.equal(
      await result({
        action: "contact",
        actor,
        requestId: draftId,
        contact: {
          userId,
          phoneNumber: "+12025550123",
          forwarded: false,
        },
      }),
      true,
    );
    const proof = await result({
      action: "approve",
      actor,
      requestId: draftId,
    });
    assert.equal(
      await confirmTelegramBotApproval(pool, browser, draftId, proof),
      true,
    );
    assert.equal(
      await result({
        action: "draft-begin",
        actor,
        requestId: draftId,
        channel: "bot",
      }),
      draftId,
    );
    const search = {
      action: "draft-search-regions",
      actor,
      draftId,
      query: "рязанская",
      offset: 0,
    };
    assert.equal(await result(search), null);
    assert.equal(
      (
        await result({
          action: "draft-update",
          actor,
          draftId,
          mutation: { action: "edit", revision: 0, role: "COMPANY_OWNER" },
        })
      ).revision,
      1,
    );
    const page = await result(search);
    const region = page.items.find((item) => item.name === "Рязанская область");
    assert.ok(region);
    assert.equal(region.countryCode, "RU");
    assert.deepEqual(Object.keys(region).sort(), ["countryCode", "id", "name"]);
    assert.equal(page.hasMore, false);
    assert.equal(await result({ ...search, actor: other }), null);
    assert.equal((await result({ ...search, offset: 200 })).items.length, 0);
    for (const invalid of [
      { ...search, query: "x".repeat(101) },
      { ...search, offset: -1 },
      { ...search, regionId: region.id },
    ]) {
      assert.deepEqual(await send(invalid, 400), {
        code: "INVALID_REQUEST",
      });
    }
    assert.equal(
      (
        await result({
          action: "draft-update",
          actor,
          draftId,
          mutation: { action: "switch", revision: 1, channel: "web" },
        })
      ).channel,
      "web",
    );
    assert.equal(await result(search), null);
    assert.equal(
      (
        await result({
          action: "draft-update",
          actor,
          draftId,
          mutation: { action: "switch", revision: 2, channel: "bot" },
        })
      ).channel,
      "bot",
    );
    assert.deepEqual(await result(search), page);
    await pool.query(
      "UPDATE telegram_registration_drafts SET created_at = clock_timestamp() - interval '1 hour', expires_at = clock_timestamp() - interval '1 second' WHERE id = $1",
      [draftId],
    );
    assert.equal(await result(search), null);
  } finally {
    try {
      if (draftId) {
        await pool.query(
          "DELETE FROM telegram_registration_drafts WHERE id = $1",
          [draftId],
        );
      }
    } finally {
      await database.onModuleDestroy();
      await pool.end();
    }
  }
});

test("Chat-only continuation never attaches the unconfirmed browser", async () => {
  const databaseUrl = process.env.AUTH_COMPAT_DATABASE_URL;
  assert.ok(databaseUrl);
  const target = new URL(databaseUrl);
  assert.equal(target.hostname, "127.0.0.1");
  assert.equal(target.pathname, "/freight_auth_compat");
  const pool = new pg.Pool({ connectionString: databaseUrl });
  const userId = String(randomBytes(6).readUIntBE(0, 6) + 1);
  const actor = { chatType: "private", chatId: userId, userId };
  const browser = createTelegramBrowserCapability();
  const rateLimitSecret = randomBytes(32).toString("hex");

  async function send(command) {
    const response = await handleTelegramBotCommand(
      pool,
      command,
      rateLimitSecret,
    );
    assert.equal(response.status, 200);
    return (await response.json()).result;
  }

  try {
    const request = await startTelegramBotRequest(pool, browser, {
      intent: "register",
      locale: "en",
    });
    const requestId = request.id;
    assert.ok(
      await send({
        action: "claim",
        actor,
        deepLink: request.deepLink,
        names: { firstName: "Synthetic", lastName: "Driver" },
      }),
    );
    const begin = { action: "draft-begin-chat", actor, requestId };
    assert.equal(await send(begin), null);
    assert.equal(
      await send({
        action: "contact",
        actor,
        requestId,
        contact: {
          userId,
          phoneNumber: "+12025550123",
          forwarded: false,
        },
      }),
      true,
    );
    const proof = await send({ action: "approve", actor, requestId });
    assert.ok(proof);
    const competing = await Promise.all([send(begin), send(begin)]);
    assert.equal(competing.filter((value) => value === requestId).length, 1);
    assert.equal(
      await confirmTelegramBotApproval(pool, browser, requestId, proof),
      false,
    );
    const result = await pool.query(
      "SELECT browser_hash, channel FROM telegram_registration_drafts WHERE id = $1",
      [requestId],
    );
    assert.deepEqual(result.rows, [{ browser_hash: null, channel: "bot" }]);
    const username = await send({
      action: "draft-suggest-username",
      actor,
      draftId: requestId,
    });
    assert.match(username, /^[a-z][a-z0-9_]{2,31}$/);
  } finally {
    await pool.end();
  }
});

test("Only a claimed private actor may change intent; a bot actor has a bounded budget", async () => {
  const databaseUrl = process.env.AUTH_COMPAT_DATABASE_URL;
  assert.ok(databaseUrl);
  const target = new URL(databaseUrl);
  assert.equal(target.hostname, "127.0.0.1");
  assert.equal(target.pathname, "/freight_auth_compat");
  const pool = new pg.Pool({ connectionString: databaseUrl });
  const userId = String(randomBytes(6).readUIntBE(0, 6) + 1);
  const actor = { chatType: "private", chatId: userId, userId };
  const secret = randomBytes(32).toString("hex");
  const browser = createTelegramBrowserCapability();
  const send = (payload) => handleTelegramBotCommand(pool, payload, secret);
  async function result(payload) {
    const response = await send(payload);
    assert.equal(response.status, 200);
    return (await response.json()).result;
  }
  try {
    const request = await startTelegramBotRequest(pool, browser, {
      intent: "login",
      locale: "en",
    });
    const command = {
      action: "change-intent",
      actor,
      requestId: request.id,
      intent: "register",
      names: { firstName: "Synthetic", lastName: "Driver" },
    };
    assert.equal(await result(command), null);
    const claimed = await result({
      action: "claim",
      actor,
      deepLink: request.deepLink,
      names: {},
    });
    assert.equal(claimed.accountState, "unregistered");
    const otherId = String(Number(userId) + 1);
    assert.equal(
      await result({
        ...command,
        actor: { chatType: "private", chatId: otherId, userId: otherId },
      }),
      null,
    );
    const changed = await result(command);
    assert.equal(changed.intent, "register");
    assert.equal(changed.needsContact, true);
    assert.equal(await result(command), null);
    assert.equal(await result({ ...command, intent: "login" }), null);
    // Five valid calls above were charged to this actor, including denied operations.
    for (let index = 0; index < 55; index++) {
      assert.equal(
        await result({ action: "account-state", actor }),
        "unregistered",
      );
    }
    const limited = await send({ action: "account-state", actor });
    assert.equal(limited.status, 429);
    assert.match(limited.headers.get("retry-after"), /^[1-9][0-9]*$/);
  } finally {
    await pool.end();
  }
});

test("Real bot /start crosses the authenticated HTTP route and PostgreSQL", async () => {
  const databaseUrl = process.env.AUTH_COMPAT_DATABASE_URL;
  assert.ok(databaseUrl);
  const target = new URL(databaseUrl);
  assert.equal(target.hostname, "127.0.0.1");
  assert.equal(target.pathname, "/freight_auth_compat");
  const pool = new pg.Pool({ connectionString: databaseUrl });
  const secret = randomBytes(32).toString("hex");
  const rateLimitSecret = randomBytes(32).toString("hex");
  const userId = randomBytes(6).readUIntBE(0, 6) + 1;
  const actor = {
    chatType: "private",
    chatId: String(userId),
    userId: String(userId),
  };
  const requireApi = createRequire(
    new URL("../../apps/api/package.json", import.meta.url),
  );
  const app = requireApi("fastify")({ logger: false, trustProxy: false });
  const commands = [];
  const sent = [];
  try {
    registerTelegramBotInternalRoute(
      app,
      {
        handleTelegramBotCommand(payload) {
          commands.push(payload);
          return handleTelegramBotCommand(pool, payload, rateLimitSecret);
        },
      },
      secret,
    );
    const origin = await app.listen({ host: "127.0.0.1", port: 0 });
    const blocked = await fetch(new URL("/internal/telegram-bot", origin), {
      method: "POST",
      headers: {
        authorization: `Bearer ${secret}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ action: "draft-find", actor }),
    });
    assert.equal(blocked.status, 403);
    await blocked.arrayBuffer();
    assert.equal(commands.length, 0);

    const config = {
      NODE_ENV: "test",
      TELEGRAM_BOT_TOKEN: "123456:synthetic-token-for-tests",
      AUTH_TELEGRAM_BOT_INTERNAL_SECRET: secret,
      TELEGRAM_BOT_API_ORIGIN: origin,
      AUTH_WEB_ORIGIN: "https://movaro.test",
    };
    const handler = createBotHandler(config, createBotInternalApi(config), {
      async getUpdates() {
        return [];
      },
      async answerCallback() {},
      async sendMessage(chatId, text, markup) {
        sent.push({ chatId, text, markup });
        return sent.length;
      },
    });
    await handler({
      update_id: 1,
      message: {
        message_id: 1,
        date: Math.floor(Date.now() / 1000),
        chat: { id: userId, type: "private" },
        from: {
          id: userId,
          is_bot: false,
          first_name: "Synthetic",
          language_code: "en",
        },
        text: "/start",
      },
    });
    assert.deepEqual(commands, [
      { action: "draft-find", actor },
      { action: "account-state", actor },
    ]);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].chatId, actor.chatId);
    assert.match(sent[0].text, /Добро пожаловать/);
    const buttons = sent[0].markup.inline_keyboard.flat();
    assert.equal(buttons[0].text, "➕ Создать аккаунт");
    assert.equal(
      buttons.find((button) => button.url)?.url,
      config.AUTH_WEB_ORIGIN,
    );
  } finally {
    try {
      await app.close();
    } finally {
      await pool.end();
    }
  }
});

test("Cabinet read is limited to the active linked Telegram identity", async () => {
  const databaseUrl = process.env.AUTH_COMPAT_DATABASE_URL;
  assert.ok(databaseUrl);
  const target = new URL(databaseUrl);
  assert.equal(target.hostname, "127.0.0.1");
  assert.equal(target.pathname, "/freight_auth_compat");
  const pool = new pg.Pool({ connectionString: databaseUrl });
  const database = new DatabaseService(databaseUrl);
  const userId = String(randomBytes(6).readUIntBE(0, 6) + 1);
  const actor = { chatType: "private", chatId: userId, userId };
  const secret = randomBytes(32).toString("hex");
  const username = `cabinet_${userId}`;
  async function send(command, status = 200, directory = database) {
    const response = await handleTelegramBotCommand(
      pool,
      command,
      secret,
      undefined,
      directory,
    );
    assert.equal(response.status, status);
    return response.json();
  }
  const cabinet = { action: "cabinet-read", actor };
  const companies = {
    action: "fleet-list",
    actor,
    input: { action: "my-companies", offset: 0 },
  };
  try {
    assert.equal((await send(cabinet)).result, null);
    assert.deepEqual(await send({ ...cabinet, userId }, 400), {
      code: "INVALID_REQUEST",
    });
    const draftId = (
      await send({
        action: "draft-begin-bot",
        actor,
        contact: {
          userId,
          phoneNumber: "+12025550123",
          forwarded: false,
        },
        names: { firstName: "Synthetic", lastName: "Driver" },
      })
    ).result;
    assert.ok(draftId);
    const draft = (await send({ action: "draft-read", actor, draftId })).result;
    const updated = (
      await send({
        action: "draft-update",
        actor,
        draftId,
        mutation: {
          action: "edit",
          revision: draft.revision,
          role: "DRIVER",
          birthDate: "1990-01-01",
          username,
        },
      })
    ).result;
    assert.ok(updated);
    assert.equal(
      (
        await send({
          action: "draft-complete",
          actor,
          draftId,
          revision: updated.revision,
        })
      ).result,
      "created",
    );
    assert.deepEqual((await send(cabinet)).result, {
      role: "DRIVER",
      firstName: "Synthetic",
      lastName: "Driver",
      username,
      companyName: null,
      timeZone: "Europe/Moscow",
    });
    assert.deepEqual((await send(companies)).result, {
      outcome: "found",
      items: [],
      hasMore: false,
    });

    const calendar = {
      action: "fleet-calendar",
      actor,
      input: {
        action: "calendar-list",
        startAt: "2030-01-01T00:00:00.000Z",
        endAt: "2030-01-02T00:00:00.000Z",
        offset: 0,
        scope: { view: "mine" },
      },
    };
    assert.deepEqual((await send(calendar)).result, {
      outcome: "found",
      items: [],
      hasMore: false,
    });
    assert.equal(
      (
        await send({
          ...calendar,
          input: { ...calendar.input, scope: { view: "equipment" } },
        })
      ).result,
      null,
    );
    assert.deepEqual(
      await send(
        {
          ...calendar,
          input: {
            ...calendar.input,
            scope: { view: "mine", driverUserId: "another-driver" },
          },
        },
        400,
      ),
      { code: "INVALID_REQUEST" },
    );

    // Exercise the transport boundary with a full synthetic upstream page.
    // The actor is still resolved against the real linked account above.
    const memberships = Array.from({ length: 12 }, (_, index) => ({
      company: {
        id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
        name: `Company ${index + 1}`,
      },
      joinedAt: "2026-01-01T00:00:00.000Z",
    }));
    const directory = {
      async executeFleet(principal, command) {
        assert.equal(principal.role, "DRIVER");
        assert.equal(command.action, "my-companies");
        return {
          outcome: "found",
          items: memberships.slice(command.offset),
          hasMore: false,
        };
      },
    };
    assert.deepEqual((await send(companies, 200, directory)).result, {
      outcome: "found",
      items: memberships.slice(0, 10),
      hasMore: true,
    });
    assert.deepEqual(
      (
        await send(
          { ...companies, input: { ...companies.input, offset: 10 } },
          200,
          directory,
        )
      ).result,
      {
        outcome: "found",
        items: memberships.slice(10),
        hasMore: false,
      },
    );
    assert.equal(
      (
        await send({
          ...companies,
          input: { action: "equipment-list", archived: false, offset: 0 },
        })
      ).result,
      null,
    );
    // Paginate the private card without changing the shared Web command.
    const companyId = "00000000-0000-4000-8000-000000000001";
    const category = {
      id: companyId,
      nameRu: "Экскаватор",
      nameEn: "Excavator",
      active: true,
    };
    const equipment = Array.from({ length: 6 }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      brand: "Synthetic",
      model: `Machine ${index + 1}`,
      registrationNumber: "Test number",
      status: "ACTIVE",
      category,
    }));
    const driverCard = {
      driverUserId: "synthetic-driver",
      joinedAt: "2026-01-01T00:00:00.000Z",
      endedAt: null,
      driver: {
        userId: "synthetic-driver",
        firstName: "Synthetic",
        lastName: "Driver",
        status: "ACTIVE",
        user: { username },
      },
      company: { id: companyId, name: "Synthetic", status: "ACTIVE" },
      equipment,
      rates: [],
      eligibleCategories: [],
    };
    const cardDirectory = {
      async executeFleet(principal, command) {
        assert.equal(principal.role, "DRIVER");
        assert.deepEqual(command, { action: "my-company", companyId });
        return { outcome: "found", driver: driverCard };
      },
    };
    const cardCommand = {
      action: "fleet-card",
      actor,
      input: { action: "my-company", companyId },
    };
    const firstCard = (await send(cardCommand, 200, cardDirectory)).result;
    assert.deepEqual(firstCard.driver.equipment, equipment.slice(0, 5));
    assert.equal(firstCard.truncated, true);
    const secondCard = (
      await send(
        { ...cardCommand, input: { ...cardCommand.input, offset: 5 } },
        200,
        cardDirectory,
      )
    ).result;
    assert.deepEqual(secondCard.driver.equipment, equipment.slice(5));
    assert.equal(secondCard.truncated, false);
    assert.deepEqual(
      await send(
        { ...cardCommand, input: { ...cardCommand.input, offset: -1 } },
        400,
      ),
      { code: "INVALID_REQUEST" },
    );
    const otherId = String(Number(userId) + 1);
    assert.equal(
      (
        await send({
          ...companies,
          actor: { chatType: "private", chatId: otherId, userId: otherId },
        })
      ).result,
      null,
    );
    assert.equal(
      (
        await send({
          ...cabinet,
          actor: { chatType: "private", chatId: otherId, userId: otherId },
        })
      ).result,
      null,
    );
    assert.equal(
      (
        await send({
          action: "fleet-categories",
          actor,
          input: { query: "", offset: 0 },
        })
      ).result,
      null,
    );
    const maintenance = {
      action: "fleet-maintenance",
      actor,
      input: {
        action: "maintenance-list",
        equipmentId: companyId,
        offset: 0,
      },
    };
    assert.equal((await send(maintenance)).result, null);
    assert.deepEqual(
      await send(
        {
          ...maintenance,
          input: { ...maintenance.input, companyId },
        },
        400,
      ),
      { code: "INVALID_REQUEST" },
    );
    assert.deepEqual(
      await send(
        {
          ...maintenance,
          input: { ...maintenance.input, action: "maintenance-rule-list" },
        },
        400,
      ),
      { code: "INVALID_REQUEST" },
    );
    const mutation = {
      action: "fleet-mutation",
      actor,
      input: {
        action: "equipment-status",
        equipmentId: "00000000-0000-4000-8000-000000000001",
        status: "ARCHIVED",
      },
    };
    assert.equal((await send(mutation)).result, null);
    assert.deepEqual(
      await send(
        {
          ...mutation,
          input: { ...mutation.input, companyId: mutation.input.equipmentId },
        },
        400,
      ),
      { code: "INVALID_REQUEST" },
    );
    assert.deepEqual(
      await send(
        {
          ...mutation,
          input: { action: "invitation-create" },
        },
        400,
      ),
      { code: "INVALID_REQUEST" },
    );
    const change = {
      action: "profile-update",
      actor,
      input: { firstName: "Updated" },
    };
    assert.deepEqual((await send(change)).result, {
      firstName: "Updated",
      lastName: "Driver",
      role: "DRIVER",
      birthDate: "1990-01-01",
      timeZone: "Europe/Moscow",
    });
    const zoneChange = { ...change, input: { timeZone: "Asia/Yekaterinburg" } };
    assert.equal(
      (await send(zoneChange)).result.timeZone,
      "Asia/Yekaterinburg",
    );
    assert.deepEqual(
      await send({ ...change, input: { timeZone: "Invalid/Zone" } }, 400),
      { code: "INVALID_REQUEST" },
    );
    const display = await pool.query(
      'SELECT name FROM "user" WHERE username = $1',
      [username],
    );
    assert.equal(display.rows[0].name, "Updated Driver");
    assert.deepEqual(
      await send({ ...change, input: { role: "PLATFORM_ADMIN" } }, 400),
      { code: "INVALID_REQUEST" },
    );
    const newUsername = `updated_${userId}`;
    const rename = {
      action: "username-change",
      actor,
      input: { username: newUsername },
    };
    assert.equal((await send(rename)).result.username, newUsername);
    assert.equal(
      (await send({ ...rename, input: { username } })).result.code,
      "USERNAME_CHANGE_COOLDOWN",
    );
    await pool.query(
      `UPDATE user_profiles SET status = 'DEACTIVATED'
       WHERE user_id = (SELECT id FROM "user" WHERE username = $1)`,
      [newUsername],
    );
    assert.equal((await send(cabinet)).result, null);
    assert.equal((await send(companies)).result, null);
    assert.equal((await send(calendar)).result, null);
    assert.equal((await send(change)).result, null);
    assert.equal((await send(rename)).result.code, "AUTH_REQUEST_FAILED");
  } finally {
    await Promise.all([pool.end(), database.onModuleDestroy()]);
  }
});
