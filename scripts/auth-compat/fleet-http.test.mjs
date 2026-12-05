import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import pg from "pg";
import { DatabaseService } from "../../apps/api/dist/database/database.service.js";
import { issueRegistrationEmailProof } from "../../packages/auth/dist/registration-email-proof.js";
import {
  createAuthHttpRuntime,
  parseAuthConfig,
  parseStorageConfig,
} from "../../packages/auth/dist/runtime.js";
import { handleTelegramBotCommand } from "../../packages/auth/dist/telegram-bot-internal.js";
import { finishTelegramBotLink } from "../../packages/auth/dist/telegram-bot-link.js";
import {
  claimTelegramBotRequest,
  confirmTelegramBotApproval,
  createTelegramBrowserCapability,
  prepareTelegramBotApproval,
  startTelegramBotRequest,
} from "../../packages/auth/dist/telegram-bot-requests.js";
import { PrivateStorage } from "../../packages/storage/dist/index.js";

const origin = "http://127.0.0.1:4000";
const webOrigin = "http://127.0.0.1:3000";
const base = "/api/v1/auth";

test("fleet HTTP uses real sessions and isolates owners and drivers", async () => {
  const databaseUrl = process.env.AUTH_COMPAT_DATABASE_URL;
  assert.ok(databaseUrl);
  const target = new URL(databaseUrl);
  assert.equal(target.hostname, "127.0.0.1");
  assert.equal(target.pathname, "/freight_auth_compat");
  const secret = randomBytes(32).toString("hex");
  const config = parseAuthConfig({
    NODE_ENV: "test",
    AUTH_BASE_URL: origin,
    AUTH_WEB_ORIGIN: webOrigin,
    AUTH_SECRET: secret,
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: process.env.AUTH_COMPAT_SMTP_PORT,
    SMTP_SECURITY: "local",
    SMTP_FROM: "auth@movaro.test",
  });
  const storageConfig = parseStorageConfig(process.env);
  assert.equal(new URL(storageConfig.S3_ENDPOINT).hostname, "127.0.0.1");
  const storage = new PrivateStorage(storageConfig);
  const documentIds = [randomUUID(), randomUUID(), randomUUID()];
  const [documentId, replacementId, invalidId] = documentIds;
  const attachmentIds = [randomUUID(), randomUUID(), randomUUID()];
  const [attachmentId, invalidAttachmentId, foreignAttachmentId] =
    attachmentIds;
  const database = new DatabaseService(databaseUrl);
  const runtime = createAuthHttpRuntime(
    config,
    databaseUrl,
    storageConfig,
    database,
    database,
    database,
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

    const orders = (command, cookie, requestOrigin) =>
      call("/orders", command, cookie, requestOrigin);
    const orderList = { action: "list", offset: 0 };
    assert.equal((await orders(orderList)).status, 401);
    assert.equal((await orders(orderList, driver)).status, 403);
    assert.equal(
      (await orders(orderList, owner, "https://untrusted.invalid")).status,
      403,
    );
    assert.equal(
      (await orders({ ...orderList, companyId: membership.companyId }, owner))
        .status,
      400,
    );
    const categories = await orders(
      { action: "categories", regionId: rows[0].id, offset: 0 },
      owner,
    );
    assert.equal(categories.status, 200);
    assert.ok(
      (await categories.json()).items.some(({ id }) => id === categoryId),
    );

    const orderInput = {
      id: randomUUID(),
      source: "COMPANY",
      revision: 0,
      submit: false,
      regionId: rows[0].id,
      address: "Synthetic work site",
      contactPhone: "Synthetic contact",
      sharedSchedule: true,
      lines: [
        {
          categoryId,
          quantity: 2,
          period: {
            startAt: "2030-01-15T08:00:00.000+03:00",
            endAt: "2030-01-15T16:00:00.000+03:00",
            timeZone: "Europe/Moscow",
          },
          tariff: { unit: "HOUR", rateRub: "1000.50" },
        },
      ],
    };
    const quote = {
      action: "quote",
      input: { sharedSchedule: true, lines: orderInput.lines },
    };
    assert.equal((await orders(quote)).status, 401);
    assert.equal((await orders(quote, driver)).status, 403);
    for (const actor of [owner, dispatcher]) {
      const result = await orders(quote, actor);
      assert.equal(result.status, 200);
      assert.deepEqual(await result.json(), {
        outcome: "calculated",
        lineTotalsRub: ["16008.00"],
        totalRub: "16008.00",
      });
    }
    const beforeSave = await orders(orderList, owner);
    assert.equal(beforeSave.status, 200);
    assert.deepEqual(await beforeSave.json(), {
      outcome: "found",
      items: [],
      hasMore: false,
    });
    assert.equal(
      (
        await orders(
          { action: "save", input: { ...orderInput, revision: null } },
          owner,
        )
      ).status,
      400,
    );
    assert.equal(
      (await orders({ action: "save", input: orderInput }, owner)).status,
      404,
    );
    const create = { action: "create-draft", requestId: randomUUID() };
    assert.equal((await orders(create)).status, 401);
    assert.equal((await orders(create, driver)).status, 403);
    assert.equal(
      (await orders({ ...create, source: "COMPANY" }, owner)).status,
      400,
    );
    const createdDraft = await orders(create, owner);
    assert.equal(createdDraft.status, 200);
    const identity = await createdDraft.json();
    const orderId = identity.id;
    assert.notEqual(orderId, create.requestId);
    assert.deepEqual(identity, {
      outcome: "resolved",
      id: orderId,
      source: "COMPANY",
      revision: 0,
      status: "DRAFT",
    });
    assert.deepEqual(await (await orders(create, owner)).json(), identity);
    const readDraft = { action: "read-draft", id: orderId };
    assert.equal((await orders(readDraft, foreign)).status, 404);
    assert.deepEqual(await (await orders(readDraft, owner)).json(), {
      outcome: "found",
      id: orderId,
      source: "COMPANY",
      revision: 0,
      snapshot: null,
    });
    const partial = {
      version: 1,
      regionIds: [],
      address: "Unfinished work site",
      contactName: "",
      contactPhone: "Synthetic unfinished contact",
      contactComment: "",
      sharedSchedule: true,
      period: { start: "2030-01-15T08:00", end: "", timeZone: "Europe/Moscow" },
      lines: [],
    };
    const update = {
      action: "save-draft",
      id: orderId,
      revision: 0,
      snapshot: partial,
    };
    assert.equal((await orders(update, foreign)).status, 404);
    assert.equal(
      (await orders({ ...update, revision: null }, owner)).status,
      400,
    );
    const stored = await orders(update, owner);
    assert.equal(stored.status, 200);
    assert.deepEqual(await stored.json(), {
      outcome: "saved",
      id: orderId,
      revision: 1,
      status: "DRAFT",
      plannedTotalRub: null,
    });
    assert.equal((await orders(update, owner)).status, 409);
    const unchanged = await orders({ ...update, revision: 1 }, owner);
    assert.equal(unchanged.status, 200);
    assert.deepEqual(await unchanged.json(), {
      outcome: "saved",
      id: orderId,
      revision: 1,
      status: "DRAFT",
      plannedTotalRub: null,
    });
    const restored = await orders(readDraft, owner);
    assert.equal(restored.status, 200);
    assert.equal(restored.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await restored.json(), {
      outcome: "found",
      id: orderId,
      source: "COMPANY",
      revision: 1,
      snapshot: partial,
    });
    const ordinary = await orders({ action: "read", id: orderId }, owner);
    assert.equal(ordinary.status, 200);
    assert.ok(
      !JSON.stringify(await ordinary.json()).includes(partial.contactPhone),
    );

    orderInput.id = orderId;
    orderInput.revision = 1;
    const save = { action: "save", input: orderInput };
    assert.equal((await orders(save, dispatcher)).status, 403);
    const draft = await orders(save, owner);
    assert.equal(draft.status, 200);
    assert.deepEqual(await draft.json(), {
      outcome: "saved",
      id: orderId,
      revision: 2,
      status: "DRAFT",
      plannedTotalRub: null,
    });
    const replay = await orders(save, owner);
    assert.equal(replay.status, 409);
    assert.deepEqual(await replay.json(), { code: "ORDER_CONFLICT" });
    const readOrder = { action: "read", id: orderId };
    assert.equal((await orders(readOrder, foreign)).status, 404);
    assert.equal((await orders(readOrder, dispatcher)).status, 404);
    const submitted = await orders(
      { action: "save", input: { ...orderInput, revision: 2, submit: true } },
      owner,
    );
    assert.equal(submitted.status, 200);
    assert.equal((await submitted.json()).plannedTotalRub, "16008.00");
    assert.equal((await orders(readDraft, owner)).status, 409);
    assert.equal((await orders(update, owner)).status, 409);
    assert.deepEqual(await (await orders(create, owner)).json(), {
      ...identity,
      revision: 3,
      status: "SUBMITTED",
    });
    const detail = await orders(readOrder, owner);
    assert.equal(detail.status, 200);
    assert.equal(detail.headers.get("cache-control"), "private, no-store");
    assert.equal((await detail.json()).order.contactPhone, "Synthetic contact");
    const historyCommand = { action: "history", id: orderId };
    assert.equal((await orders(historyCommand)).status, 401);
    assert.equal((await orders(historyCommand, driver)).status, 403);
    assert.equal((await orders(historyCommand, foreign)).status, 404);
    assert.equal((await orders(historyCommand, dispatcher)).status, 404);
    assert.equal(
      (await orders({ ...historyCommand, beforeRevision: -1 }, owner)).status,
      400,
    );
    const historyResponse = await orders(historyCommand, owner);
    assert.equal(historyResponse.status, 200);
    assert.equal(
      historyResponse.headers.get("cache-control"),
      "private, no-store",
    );
    const history = await historyResponse.json();
    assert.equal(history.outcome, "found");
    assert.equal(history.hasMore, false);
    assert.equal(history.nextBeforeRevision, null);
    assert.deepEqual(
      history.items.map(({ revision, kind }) => [revision, kind]),
      [
        [3, "SUBMITTED"],
        [2, "UPDATED"],
        [1, "UPDATED"],
        [0, "CREATED"],
      ],
    );
    for (const item of history.items) {
      assert.deepEqual(Object.keys(item).sort(), [
        "actor",
        "createdAt",
        "kind",
        "revision",
      ]);
      assert.deepEqual(Object.keys(item.actor).sort(), [
        "firstName",
        "lastName",
      ]);
    }
    const older = await orders({ ...historyCommand, beforeRevision: 1 }, owner);
    assert.equal(older.status, 200);
    assert.deepEqual(
      (await older.json()).items.map(({ revision }) => revision),
      [0],
    );

    const orderPage = await orders(orderList, owner);
    assert.equal(orderPage.status, 200);
    const orderItems = (await orderPage.json()).items;
    assert.equal(orderItems.length, 1);
    assert.equal(orderItems[0].id, orderId);
    assert.ok(!Object.hasOwn(orderItems[0], "contactPhone"));

    const marketCreated = await orders(
      { action: "create-draft", requestId: randomUUID() },
      dispatcher,
    );
    assert.equal(marketCreated.status, 200);
    const marketIdentity = await marketCreated.json();
    assert.equal(marketIdentity.source, "MARKETPLACE");
    const marketplace = {
      ...orderInput,
      id: marketIdentity.id,
      source: "MARKETPLACE",
      revision: 0,
      submit: true,
    };
    delete marketplace.contactPhone;
    assert.equal(
      (await orders({ action: "save", input: marketplace }, owner)).status,
      403,
    );
    const published = await orders(
      { action: "save", input: marketplace },
      dispatcher,
    );
    assert.equal(published.status, 200);
    assert.equal(
      (await orders({ action: "read", id: marketplace.id }, owner)).status,
      404,
    );
    assert.equal((await orders(orderList, foreign)).status, 200);

    const attachmentPath = "/orders/attachments";
    const attachmentList = { action: "list", orderId: marketplace.id };
    const attachmentRef = { orderId: marketplace.id, id: attachmentId };
    const attachmentBytes = Buffer.from("%PDF-1.7\nSynthetic order\n%%EOF");
    const attachmentUpload = {
      ...attachmentRef,
      fileName: "Synthetic order.pdf",
      contentType: "application/pdf",
      base64: attachmentBytes.toString("base64"),
    };
    assert.equal((await call(attachmentPath, attachmentList)).status, 401);
    assert.equal(
      (await call(attachmentPath, attachmentList, driver)).status,
      403,
    );
    assert.equal(
      (await call(attachmentPath, attachmentList, owner)).status,
      404,
    );
    assert.equal(
      (
        await call(
          attachmentPath,
          attachmentList,
          dispatcher,
          "https://untrusted.invalid",
        )
      ).status,
      403,
    );
    assert.deepEqual(
      await (await call(attachmentPath, attachmentList, dispatcher)).json(),
      { outcome: "found", items: [] },
    );
    const attachmentUploadPath = `${attachmentPath}/upload`;
    const attachmentDownloadPath = `${attachmentPath}/download`;
    assert.equal(
      (
        await call(
          attachmentUploadPath,
          {
            ...attachmentUpload,
            id: invalidAttachmentId,
            base64: Buffer.from("not a PDF").toString("base64"),
          },
          dispatcher,
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await call(
          attachmentUploadPath,
          { ...attachmentUpload, id: foreignAttachmentId },
          foreign,
        )
      ).status,
      404,
    );
    const savedAttachment = await call(
      attachmentUploadPath,
      attachmentUpload,
      dispatcher,
    );
    assert.equal(savedAttachment.status, 200);
    assert.deepEqual(await savedAttachment.json(), {
      outcome: "saved",
      id: attachmentId,
    });
    assert.equal(
      (await call(attachmentUploadPath, attachmentUpload, dispatcher)).status,
      409,
    );
    const attachments = await call(attachmentPath, attachmentList, dispatcher);
    assert.equal(attachments.status, 200);
    const attachmentPage = await attachments.json();
    assert.equal(attachmentPage.items.length, 1);
    const item = attachmentPage.items[0];
    assert.equal(item.id, attachmentId);
    assert.equal(item.fileName, attachmentUpload.fileName);
    assert.equal(item.contentType, attachmentUpload.contentType);
    assert.equal(item.byteSize, attachmentBytes.length);
    assert.ok(!JSON.stringify(attachmentPage).includes("storageKey"));
    assert.equal(
      (await call(attachmentDownloadPath, attachmentRef, owner)).status,
      404,
    );
    assert.equal(
      (await call(attachmentDownloadPath, attachmentRef, driver)).status,
      403,
    );
    const downloadedAttachment = await call(
      attachmentDownloadPath,
      attachmentRef,
      dispatcher,
    );
    assert.equal(downloadedAttachment.status, 200);
    assert.equal(
      downloadedAttachment.headers.get("cache-control"),
      "private, no-store",
    );
    assert.equal(
      downloadedAttachment.headers.get("content-disposition"),
      'attachment; filename="attachment.pdf"',
    );
    assert.equal(
      downloadedAttachment.headers.get("x-content-type-options"),
      "nosniff",
    );
    assert.deepEqual(
      Buffer.from(await downloadedAttachment.arrayBuffer()),
      attachmentBytes,
    );
    const removeAttachment = { action: "remove", ...attachmentRef };
    assert.equal(
      (await call(attachmentPath, removeAttachment, owner)).status,
      404,
    );
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const removed = await call(attachmentPath, removeAttachment, dispatcher);
      assert.equal(removed.status, 200);
      assert.deepEqual(await removed.json(), {
        outcome: "removed",
        id: attachmentId,
      });
    }
    assert.equal(
      (await call(attachmentDownloadPath, attachmentRef, dispatcher)).status,
      404,
    );
    assert.deepEqual(
      await (await call(attachmentPath, attachmentList, dispatcher)).json(),
      { outcome: "found", items: [] },
    );

    // Seed a long journal only in the isolated compatibility database.
    // Avoid exceeding real per-user write quotas while testing HTTP paging.
    const longDraft = await orders(
      { action: "create-draft", requestId: randomUUID() },
      dispatcher,
    );
    assert.equal(longDraft.status, 200);
    const longIdentity = await longDraft.json();
    const seeded = await pool.query(
      `WITH changed AS (
         UPDATE service_orders SET revision = 50
         WHERE id = $1::uuid AND status = 'DRAFT' AND revision = 0
         RETURNING id, author_user_id
       )
       INSERT INTO service_order_history
         (order_id, revision, kind, actor_user_id)
       SELECT changed.id, revisions.revision, 'UPDATED', changed.author_user_id
       FROM changed CROSS JOIN generate_series(1, 50) AS revisions(revision)`,
      [longIdentity.id],
    );
    assert.equal(seeded.rowCount, 50);
    const longHistory = { action: "history", id: longIdentity.id };
    const recent = await orders(longHistory, dispatcher);
    assert.equal(recent.status, 200);
    const recentPage = await recent.json();
    assert.equal(recentPage.hasMore, true);
    assert.equal(recentPage.nextBeforeRevision, 1);
    assert.deepEqual(
      recentPage.items.map(({ revision }) => revision),
      Array.from({ length: 50 }, (_, index) => 50 - index),
    );
    const nextCommand = {
      ...longHistory,
      beforeRevision: recentPage.nextBeforeRevision,
    };
    assert.equal((await orders(nextCommand, owner)).status, 404);
    const last = await orders(nextCommand, dispatcher);
    assert.equal(last.status, 200);
    const lastPage = await last.json();
    assert.equal(lastPage.hasMore, false);
    assert.equal(lastPage.nextBeforeRevision, null);
    assert.deepEqual(
      lastPage.items.map(({ revision, kind }) => [revision, kind]),
      [[0, "CREATED"]],
    );

    const privateNote = {
      action: "note-create",
      id: longIdentity.id,
      requestId: randomUUID(),
      body: "Private dispatcher note",
    };
    const noteResult = await orders(privateNote, dispatcher);
    assert.equal(noteResult.status, 200);
    const note = await noteResult.json();
    assert.equal(note.outcome, "created");
    assert.equal(note.note.body, privateNote.body);
    const noteReplay = await orders(privateNote, dispatcher);
    assert.equal(noteReplay.status, 200);
    assert.deepEqual(await noteReplay.json(), note);
    assert.equal(
      (await orders({ ...privateNote, body: "Changed" }, dispatcher)).status,
      409,
    );
    const notesCommand = { action: "notes", id: longIdentity.id };
    assert.equal((await orders(notesCommand)).status, 401);
    assert.equal((await orders(notesCommand, driver)).status, 403);
    assert.equal((await orders(notesCommand, owner)).status, 404);
    assert.equal((await orders(privateNote, owner)).status, 404);
    const notesResponse = await orders(notesCommand, dispatcher);
    assert.equal(notesResponse.status, 200);
    assert.equal(
      notesResponse.headers.get("cache-control"),
      "private, no-store",
    );
    assert.deepEqual(await notesResponse.json(), {
      outcome: "found",
      items: [note.note],
      hasMore: false,
      nextBeforeId: null,
    });

    assert.equal(note.note.revision, 0);
    assert.equal(note.note.editedAt, null);
    const editNote = {
      action: "note-edit",
      id: longIdentity.id,
      noteId: note.note.id,
      revision: 0,
      body: "Edited private note",
    };
    assert.equal((await orders(editNote, driver)).status, 403);
    assert.equal((await orders(editNote, owner)).status, 404);
    const editedNote = await orders(editNote, dispatcher);
    assert.equal(editedNote.status, 200);
    assert.deepEqual(await editedNote.json(), {
      outcome: "updated",
      id: note.note.id,
      revision: 1,
    });
    assert.equal((await orders(editNote, dispatcher)).status, 409);
    const editedNotes = await orders(notesCommand, dispatcher);
    assert.equal(editedNotes.status, 200);
    const editedPage = await editedNotes.json();
    assert.equal(editedPage.items.length, 1);
    assert.equal(editedPage.items[0].body, editNote.body);
    assert.equal(editedPage.items[0].revision, 1);
    assert.ok(editedPage.items[0].editedAt);
    const deleteNote = {
      action: "note-delete",
      id: longIdentity.id,
      noteId: note.note.id,
      revision: 1,
    };
    assert.equal((await orders(deleteNote, owner)).status, 404);
    const removed = await orders(deleteNote, dispatcher);
    assert.equal(removed.status, 200);
    const removedResult = await removed.json();
    assert.deepEqual(removedResult, {
      outcome: "deleted",
      id: note.note.id,
      revision: 2,
    });
    const removedReplay = await orders(deleteNote, dispatcher);
    assert.equal(removedReplay.status, 200);
    assert.deepEqual(await removedReplay.json(), removedResult);
    const emptyNotes = await orders(notesCommand, dispatcher);
    assert.equal(emptyNotes.status, 200);
    assert.deepEqual(await emptyNotes.json(), {
      outcome: "found",
      items: [],
      hasMore: false,
      nextBeforeId: null,
    });

    // Use the second owner's unused order write budget for label scenarios.
    const labelDraft = await orders(
      { action: "create-draft", requestId: randomUUID() },
      foreign,
    );
    assert.equal(labelDraft.status, 200);
    const labelOrderId = (await labelDraft.json()).id;
    const labelCreate = {
      action: "label-create",
      name: "  Synthetic priority  ",
      color: "RED",
    };
    assert.equal((await orders(labelCreate)).status, 401);
    assert.equal((await orders(labelCreate, driver)).status, 403);
    assert.equal(
      (await orders({ ...labelCreate, authorUserId: "other" }, foreign)).status,
      400,
    );
    const labelCreated = await orders(labelCreate, foreign);
    assert.equal(labelCreated.status, 200);
    assert.equal(
      labelCreated.headers.get("cache-control"),
      "private, no-store",
    );
    const labelResult = await labelCreated.json();
    const label = labelResult.label;
    assert.deepEqual(labelResult, {
      outcome: "created",
      label: { id: label.id, name: "Synthetic priority", color: "RED" },
    });
    const labelReplay = await orders(labelCreate, foreign);
    assert.equal(labelReplay.status, 200);
    assert.deepEqual(await labelReplay.json(), labelResult);
    assert.equal(
      (await orders({ ...labelCreate, color: "BLUE" }, foreign)).status,
      409,
    );
    const labelAssign = {
      action: "label-set",
      id: labelOrderId,
      labelId: label.id,
      assigned: true,
    };
    assert.equal((await orders(labelAssign, owner)).status, 404);
    assert.equal(
      (await orders({ ...labelAssign, id: orderId }, foreign)).status,
      404,
    );
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await orders(labelAssign, foreign);
      assert.equal(result.status, 200);
      assert.deepEqual(await result.json(), {
        outcome: "assigned",
        orderId: labelOrderId,
        labelId: label.id,
        assigned: true,
      });
    }
    const labelsCommand = { action: "labels", id: labelOrderId };
    assert.equal((await orders(labelsCommand, owner)).status, 404);
    const catalog = await orders(labelsCommand, foreign);
    assert.equal(catalog.status, 200);
    assert.deepEqual(await catalog.json(), {
      outcome: "found",
      items: [label],
      assignedIds: [label.id],
    });
    const filter = { ...orderList, labelId: label.id };
    assert.equal((await orders(filter, owner)).status, 404);
    const filtered = await orders(filter, foreign);
    assert.equal(filtered.status, 200);
    const filteredPage = await filtered.json();
    assert.deepEqual(
      filteredPage.items.map(({ id }) => id),
      [labelOrderId],
    );
    assert.deepEqual(filteredPage.items[0].labels, [label]);
    const editLabel = {
      action: "label-edit",
      labelId: label.id,
      expectedName: label.name,
      expectedColor: label.color,
      name: "Synthetic renamed",
      color: "GREEN",
    };
    const editedLabel = await orders(editLabel, foreign);
    assert.equal(editedLabel.status, 200);
    const renamed = (await editedLabel.json()).label;
    assert.deepEqual(renamed, {
      id: label.id,
      name: editLabel.name,
      color: editLabel.color,
    });
    assert.equal((await orders(editLabel, foreign)).status, 409);
    const readLabelOrder = await orders(
      { action: "read", id: labelOrderId },
      foreign,
    );
    assert.equal(readLabelOrder.status, 200);
    const labelDetail = (await readLabelOrder.json()).order;
    assert.equal(labelDetail.revision, 0);
    assert.deepEqual(labelDetail.labels, [renamed]);
    const removeLabel = {
      action: "label-delete",
      labelId: label.id,
      expectedName: renamed.name,
      expectedColor: renamed.color,
    };
    assert.equal((await orders(removeLabel, foreign)).status, 200);
    assert.equal((await orders(filter, foreign)).status, 404);
    const afterLabelDelete = await orders(
      { action: "read", id: labelOrderId },
      foreign,
    );
    assert.equal(afterLabelDelete.status, 200);
    assert.deepEqual((await afterLabelDelete.json()).order.labels, []);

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
    const subject = { kind: "equipment", equipmentId: firstEquipmentId };
    const documents = {
      action: "list",
      companyId: membership.companyId,
      subject,
      offset: 0,
    };
    const bytes = Buffer.from("%PDF-1.7\nSynthetic attachment\n%%EOF");
    const upload = {
      id: documentId,
      subject,
      metadata: {
        kind: "DOCUMENT",
        title: "Synthetic registration",
        documentNumber: "TEST-1",
        issuedOn: "2026-01-01",
      },
      contentType: "application/pdf",
      base64: bytes.toString("base64"),
    };
    assert.equal((await call("/documents", documents)).status, 401);
    assert.equal((await call("/documents", documents, dispatcher)).status, 403);
    assert.equal((await call("/documents/upload", upload, driver)).status, 403);
    assert.equal(
      (await call("/documents/upload", upload, foreign)).status,
      404,
    );
    assert.equal(
      (
        await call(
          "/documents/upload",
          {
            ...upload,
            id: invalidId,
            base64: Buffer.from("not a PDF").toString("base64"),
          },
          owner,
        )
      ).status,
      400,
    );
    const uploaded = await call("/documents/upload", upload, owner);
    assert.equal(uploaded.status, 200);
    assert.deepEqual(await uploaded.json(), {
      outcome: "saved",
      id: documentId,
    });
    assert.equal((await call("/documents/upload", upload, owner)).status, 409);
    const listed = await call("/documents", documents, driver);
    assert.equal(listed.status, 200);
    const listedBody = await listed.json();
    assert.equal(listedBody.items.length, 1);
    assert.equal(listedBody.items[0].id, documentId);
    assert.ok(!JSON.stringify(listedBody).includes("storageKey"));
    assert.deepEqual(
      (await (await call("/documents", documents, foreign)).json()).items,
      [],
    );
    assert.equal(
      (await call("/documents/download", { id: documentId }, foreign)).status,
      404,
    );
    const downloaded = await call(
      "/documents/download",
      { id: documentId },
      driver,
    );
    assert.equal(downloaded.status, 200);
    assert.equal(downloaded.headers.get("cache-control"), "private, no-store");
    assert.equal(
      downloaded.headers.get("content-disposition"),
      'attachment; filename="document.pdf"',
    );
    assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), bytes);
    const replaced = await call(
      "/documents/upload",
      { ...upload, id: replacementId, replacesId: documentId },
      owner,
    );
    assert.equal(replaced.status, 200);
    assert.equal(
      (await call("/documents/download", { id: documentId }, driver)).status,
      404,
    );
    const historical = await call(
      "/documents/download",
      { id: documentId },
      owner,
    );
    assert.equal(historical.status, 200);
    assert.deepEqual(Buffer.from(await historical.arrayBuffer()), bytes);
    assert.equal(
      (
        await call(
          "/documents",
          {
            action: "archive",
            subject,
            id: replacementId,
          },
          driver,
        )
      ).status,
      403,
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
    // Bind the existing real sessions using the same single-use grant flow.
    async function linkedActor(id) {
      const userId = String(randomBytes(6).readUIntBE(0, 6) + 1);
      const actor = { chatType: "private", chatId: userId, userId };
      const sessions = await pool.query(
        'SELECT id FROM "session" WHERE "userId" = $1',
        [id],
      );
      assert.equal(sessions.rows.length, 1);
      const identity = { userId: id, sessionId: sessions.rows[0].id };
      const browser = createTelegramBrowserCapability();
      const request = await startTelegramBotRequest(pool, browser, {
        intent: "link",
        locale: "ru",
        link: { ...identity, revision: 0 },
      });
      assert.ok(
        await claimTelegramBotRequest(pool, request.deepLink, actor, {}),
      );
      const proof = await prepareTelegramBotApproval(pool, request.id, actor);
      assert.ok(proof);
      assert.equal(
        await confirmTelegramBotApproval(pool, browser, request.id, proof),
        true,
      );
      assert.equal(
        await finishTelegramBotLink(pool, browser, request.id, identity),
        "linked",
      );
      return actor;
    }
    const ownerIdentity = await pool.query(
      "SELECT owner_user_id FROM companies WHERE id = $1",
      [membership.companyId],
    );
    assert.equal(ownerIdentity.rows.length, 1);
    const ownerActor = await linkedActor(ownerIdentity.rows[0].owner_user_id);
    const driverActor = await linkedActor(driverUserId);
    async function botCalendar(actor, input) {
      const result = await handleTelegramBotCommand(
        pool,
        { action: "fleet-calendar", actor, input },
        secret,
        undefined,
        database,
      );
      assert.equal(result.status, 200);
      assert.equal(result.headers.get("cache-control"), "no-store");
      return (await result.json()).result;
    }
    const range = {
      startAt: "2030-01-15T00:00:00.000Z",
      endAt: "2030-01-16T00:00:00.000Z",
    };
    const equipmentCalendar = {
      action: "calendar-list",
      ...range,
      scope: { view: "equipment", equipmentId: firstEquipmentId },
      offset: 0,
    };
    assert.equal((await fleet(equipmentCalendar)).status, 401);
    assert.equal((await fleet(equipmentCalendar, foreign)).status, 404);
    assert.equal((await fleet(equipmentCalendar, driver)).status, 403);
    assert.equal((await fleet(equipmentCalendar, dispatcher)).status, 403);
    const downtime = {
      action: "unavailability-create",
      equipmentId: firstEquipmentId,
      startAt: "2030-01-15T11:00:00.000+03:00",
      endAt: "2030-01-15T19:00:00.000+03:00",
      timeZone: "Europe/Moscow",
      reason: "Synthetic repair",
    };
    assert.equal((await fleet(downtime, foreign)).status, 404);
    assert.equal((await fleet(downtime, driver)).status, 403);
    const staleZone = {
      ...downtime,
      startAt: "2030-01-15T08:00:00.000Z",
      endAt: "2030-01-15T16:00:00.000Z",
      timeZone: "UTC",
    };
    assert.equal((await fleet(staleZone, owner)).status, 400);
    assert.equal(await botCalendar(ownerActor, staleZone), null);
    const createdDowntime = await fleet(downtime, owner);
    assert.equal(createdDowntime.status, 200);
    const { id: downtimeId } = await createdDowntime.json();
    assert.equal((await fleet(downtime, owner)).status, 409);
    const calendar = await fleet(equipmentCalendar, owner);
    assert.equal(calendar.status, 200);
    const events = await calendar.json();
    assert.equal(events.items.length, 1);
    assert.equal(events.items[0].id, downtimeId);
    assert.equal(events.items[0].kind, "UNAVAILABILITY");
    assert.equal(events.items[0].reason, downtime.reason);
    assert.equal(events.items[0].startAt, "2030-01-15T08:00:00.000Z");
    assert.equal(events.items[0].endAt, "2030-01-15T16:00:00.000Z");
    assert.equal(events.items[0].timeZone, "Europe/Moscow");
    assert.deepEqual(await botCalendar(ownerActor, equipmentCalendar), events);
    assert.equal(await botCalendar(driverActor, equipmentCalendar), null);
    const release = {
      action: "unavailability-release",
      equipmentId: firstEquipmentId,
      id: downtimeId,
    };
    assert.equal((await fleet(release, foreign)).status, 404);
    assert.equal(await botCalendar(driverActor, release), null);
    assert.deepEqual(await botCalendar(ownerActor, release), {
      outcome: "saved",
    });
    assert.equal((await fleet(release, owner)).status, 200);
    const cleared = await fleet(equipmentCalendar, owner);
    assert.equal(cleared.status, 200);
    assert.deepEqual((await cleared.json()).items, []);
    const botCreated = await botCalendar(ownerActor, downtime);
    assert.equal(botCreated?.outcome, "saved");
    assert.notEqual(botCreated.id, downtimeId);
    const fromBot = await fleet(equipmentCalendar, owner);
    assert.equal(fromBot.status, 200);
    assert.deepEqual(
      (await fromBot.json()).items.map((item) => item.id),
      [botCreated.id],
    );
    assert.equal(
      (await fleet({ ...release, id: botCreated.id }, owner)).status,
      200,
    );

    const foreignBooking = await pool.query(
      `INSERT INTO driver_bookings
        (id, company_id, driver_user_id, start_at, end_at, time_zone)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, 'UTC')
       RETURNING id`,
      [
        secondMembership.companyId,
        driverUserId,
        downtime.startAt,
        downtime.endAt,
      ],
    );
    const driverCalendar = {
      action: "calendar-list",
      ...range,
      scope: { view: "drivers", driverUserId },
      offset: 0,
    };
    const busy = await fleet(driverCalendar, owner);
    assert.equal(busy.status, 200);
    const busyBody = await busy.json();
    assert.equal(busyBody.items.length, 1);
    assert.deepEqual(busyBody.items[0], {
      kind: "DRIVER_BUSY",
      startAt: "2030-01-15T08:00:00.000Z",
      endAt: "2030-01-15T16:00:00.000Z",
      driverUserId,
      driver: { firstName: "Fleet", lastName: "Test" },
    });
    assert.ok(!JSON.stringify(busyBody).includes(foreignBooking.rows[0].id));
    const myCalendar = {
      ...driverCalendar,
      scope: { view: "mine" },
    };
    assert.equal((await fleet(myCalendar, owner)).status, 403);
    const personal = await fleet(myCalendar, driver);
    assert.equal(personal.status, 200);
    const personalEvents = await personal.json();
    assert.equal(personalEvents.items.length, 1);
    assert.equal(personalEvents.items[0].kind, "MY_BOOKING");
    assert.equal(personalEvents.items[0].id, foreignBooking.rows[0].id);
    assert.deepEqual(
      await botCalendar(driverActor, myCalendar),
      personalEvents,
    );
    assert.deepEqual(await botCalendar(ownerActor, driverCalendar), busyBody);
    assert.equal(await botCalendar(ownerActor, myCalendar), null);
    assert.equal(
      (
        await fleet(
          { ...equipmentCalendar, endAt: "2031-01-01T00:00:00.000Z" },
          owner,
        )
      ).status,
      400,
    );
    const end = await fleet({ action: "driver-end", driverUserId }, owner);
    assert.equal(end.status, 200);
    assert.equal(
      (await call("/documents/download", { id: replacementId }, driver)).status,
      404,
    );
    assert.equal(
      (
        await call(
          "/documents",
          {
            action: "archive",
            subject,
            id: replacementId,
          },
          owner,
        )
      ).status,
      200,
    );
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

    // Use the second owner's independent write budget for archive tests.
    const activeBeforeArchive = await orders(orderList, foreign);
    assert.equal(activeBeforeArchive.status, 200);
    const otherActiveOrders = (await activeBeforeArchive.json()).items;
    const archiveDraft = await orders(
      { action: "create-draft", requestId: randomUUID() },
      foreign,
    );
    assert.equal(archiveDraft.status, 200);
    const archiveIdentity = await archiveDraft.json();
    const archive = {
      action: "archive-set",
      id: archiveIdentity.id,
      revision: 0,
      archived: true,
    };
    assert.equal((await orders(archive)).status, 401);
    assert.equal((await orders(archive, driver)).status, 403);
    assert.equal((await orders(archive, dispatcher)).status, 404);
    assert.equal(
      (await orders({ ...archive, archived: "true" }, foreign)).status,
      400,
    );
    assert.equal(
      (await orders(archive, foreign, "https://untrusted.invalid")).status,
      403,
    );
    const archivedResponse = await orders(archive, foreign);
    assert.equal(archivedResponse.status, 200);
    const archivedDraft = await archivedResponse.json();
    assert.equal(archivedDraft.outcome, "saved");
    assert.equal(archivedDraft.id, archive.id);
    assert.equal(archivedDraft.revision, 1);
    assert.ok(Number.isFinite(Date.parse(archivedDraft.archivedAt)));
    assert.deepEqual(
      await (await orders(archive, foreign)).json(),
      archivedDraft,
    );

    const archiveList = { ...orderList, archived: true };
    const archivePage = await orders(archiveList, foreign);
    assert.equal(archivePage.status, 200);
    assert.deepEqual(
      (await archivePage.json()).items.map(({ id }) => id),
      [archive.id],
    );
    const activeAfterArchive = await orders(orderList, foreign);
    assert.equal(activeAfterArchive.status, 200);
    assert.deepEqual(
      (await activeAfterArchive.json()).items,
      otherActiveOrders,
    );
    const archiveRead = { action: "read", id: archive.id };
    assert.equal((await orders(archiveRead, dispatcher)).status, 404);
    const archiveDetail = await orders(archiveRead, foreign);
    assert.equal(archiveDetail.status, 200);
    assert.equal(
      (await archiveDetail.json()).order.archivedAt,
      archivedDraft.archivedAt,
    );
    assert.equal(
      (await orders({ action: "read-draft", id: archive.id }, foreign)).status,
      409,
    );
    assert.equal(
      (
        await orders(
          {
            action: "save-draft",
            id: archive.id,
            revision: 1,
            snapshot: partial,
          },
          foreign,
        )
      ).status,
      409,
    );
    assert.equal(
      (await orders({ ...archive, archived: false }, foreign)).status,
      409,
    );
    const restoreCommand = { ...archive, revision: 1, archived: false };
    const restoreResponse = await orders(restoreCommand, foreign);
    assert.equal(restoreResponse.status, 200);
    assert.deepEqual(await restoreResponse.json(), {
      outcome: "saved",
      id: archive.id,
      revision: 2,
      archivedAt: null,
    });
    assert.equal((await orders(archive, foreign)).status, 409);
    assert.deepEqual(
      (await (await orders(archiveList, foreign)).json()).items,
      [],
    );
    const archiveHistory = await orders(
      { action: "history", id: archive.id },
      foreign,
    );
    assert.equal(archiveHistory.status, 200);
    assert.deepEqual(
      (await archiveHistory.json()).items.map(({ revision, kind }) => [
        revision,
        kind,
      ]),
      [
        [2, "RESTORED"],
        [1, "ARCHIVED"],
        [0, "CREATED"],
      ],
    );
    assert.equal(
      (
        await orders(
          {
            action: "archive-set",
            id: marketplace.id,
            revision: 1,
            archived: true,
          },
          dispatcher,
        )
      ).status,
      409,
    );
    // A separate synthetic owner keeps the duplicate tests within the real write limit.
    const duplicateOwner = await register("COMPANY_OWNER", "192.0.2.66");
    const sourceResponse = await orders(
      { action: "create-draft", requestId: randomUUID() },
      duplicateOwner,
    );
    assert.equal(sourceResponse.status, 200);
    const duplicateSource = await sourceResponse.json();
    const sourceSave = await orders(
      {
        action: "save-draft",
        id: duplicateSource.id,
        revision: 0,
        snapshot: partial,
      },
      duplicateOwner,
    );
    assert.equal(sourceSave.status, 200);
    const duplicate = {
      action: "duplicate",
      id: duplicateSource.id,
      revision: 1,
      requestId: randomUUID(),
    };
    assert.equal((await orders(duplicate)).status, 401);
    assert.equal((await orders(duplicate, driver)).status, 403);
    assert.equal((await orders(duplicate, dispatcher)).status, 404);
    assert.equal(
      (await orders({ ...duplicate, submit: true }, duplicateOwner)).status,
      400,
    );
    const copyResponse = await orders(duplicate, duplicateOwner);
    assert.equal(copyResponse.status, 200);
    const copy = await copyResponse.json();
    assert.equal(copy.outcome, "resolved");
    assert.notEqual(copy.id, duplicate.id);
    assert.equal(copy.revision, 0);
    assert.equal(copy.status, "DRAFT");
    assert.deepEqual(
      await (await orders(duplicate, duplicateOwner)).json(),
      copy,
    );
    assert.equal(
      (await orders({ ...duplicate, revision: 0 }, duplicateOwner)).status,
      409,
    );
    assert.equal(
      (
        await orders(
          { action: "create-draft", requestId: duplicate.requestId },
          duplicateOwner,
        )
      ).status,
      409,
    );
    const copyRead = await orders(
      { action: "read", id: copy.id },
      duplicateOwner,
    );
    assert.equal(copyRead.status, 200);
    const copiedOrder = (await copyRead.json()).order;
    assert.equal(copiedOrder.archivedAt, null);
    assert.equal(copiedOrder.submittedAt, null);
    assert.equal(copiedOrder.plannedTotalRub, null);
    const sourceRead = await orders(
      { action: "read-draft", id: duplicateSource.id },
      duplicateOwner,
    );
    assert.equal(sourceRead.status, 200);
    const originalSnapshot = await sourceRead.json();
    assert.equal(originalSnapshot.revision, 1);
    assert.deepEqual(originalSnapshot.snapshot, partial);
    const copySnapshot = await orders(
      { action: "read-draft", id: copy.id },
      duplicateOwner,
    );
    assert.equal(copySnapshot.status, 200);
    assert.deepEqual((await copySnapshot.json()).snapshot, partial);

    const templateCreate = {
      action: "template-create",
      requestId: randomUUID(),
      name: "Synthetic template",
      snapshot: partial,
    };
    assert.equal((await orders(templateCreate)).status, 401);
    assert.equal((await orders(templateCreate, driver)).status, 403);
    const templateResponse = await orders(templateCreate, duplicateOwner);
    assert.equal(templateResponse.status, 200);
    const template = await templateResponse.json();
    assert.equal(template.template.id, templateCreate.requestId);
    assert.deepEqual(
      await (await orders(templateCreate, duplicateOwner)).json(),
      template,
    );
    const templateList = await orders(
      { action: "templates", offset: 0 },
      duplicateOwner,
    );
    assert.equal(templateList.status, 200);
    assert.deepEqual(await templateList.json(), {
      outcome: "found",
      items: [template.template],
      hasMore: false,
    });
    const useTemplate = {
      action: "template-use",
      id: template.template.id,
      revision: 0,
      requestId: randomUUID(),
    };
    assert.equal((await orders(useTemplate, dispatcher)).status, 404);
    const materialized = await orders(useTemplate, duplicateOwner);
    assert.equal(materialized.status, 200);
    const templateOrder = await materialized.json();
    assert.equal(templateOrder.status, "DRAFT");
    assert.equal(templateOrder.revision, 0);
    assert.deepEqual(
      await (await orders(useTemplate, duplicateOwner)).json(),
      templateOrder,
    );
    const templateDraft = await orders(
      { action: "read-draft", id: templateOrder.id },
      duplicateOwner,
    );
    assert.equal(templateDraft.status, 200);
    assert.deepEqual((await templateDraft.json()).snapshot, partial);
    const archiveTemplate = await orders(
      { action: "template-archive", id: template.template.id, revision: 0 },
      duplicateOwner,
    );
    assert.equal(archiveTemplate.status, 200);
    assert.equal(
      (
        await orders(
          { ...useTemplate, requestId: randomUUID(), revision: 1 },
          duplicateOwner,
        )
      ).status,
      404,
    );
    assert.deepEqual(
      await (await orders(useTemplate, duplicateOwner)).json(),
      templateOrder,
    );

    const seriesOwner = await register("COMPANY_OWNER", "192.0.2.67");
    const future = new Date(Date.now() + 60 * 86400000)
      .toISOString()
      .slice(0, 10);
    const period = {
      start: `${future}T08:00`,
      end: `${future}T16:00`,
      timeZone: "UTC",
    };
    const seriesTemplateId = randomUUID();
    const seriesTemplate = await orders(
      {
        action: "template-create",
        requestId: seriesTemplateId,
        name: "Synthetic recurring template",
        snapshot: {
          ...partial,
          period,
          lines: [
            {
              categoryId: "",
              quantity: "1",
              period,
              unit: "HOUR",
              rateRub: "1000",
              deliveryRub: "",
              idleHourlyRub: "",
              overtimeHourlyRub: "",
              minimumMinutes: "0",
              shiftMinutes: "480",
              tripsPerUnit: "1",
            },
          ],
        },
      },
      seriesOwner,
    );
    assert.equal(seriesTemplate.status, 200);
    const preview = await orders(
      { action: "series-template", id: seriesTemplateId },
      seriesOwner,
    );
    assert.equal(preview.status, 200);
    assert.deepEqual((await preview.json()).schedule, {
      anchorDate: future,
      earliestDate: future,
      timeZone: "UTC",
    });
    assert.equal(
      (
        await orders(
          { action: "series-template", id: seriesTemplateId },
          dispatcher,
        )
      ).status,
      404,
    );
    const seriesCommand = {
      action: "series-create",
      requestId: randomUUID(),
      templateId: seriesTemplateId,
      templateRevision: 0,
      settings: {
        name: "Synthetic recurring series",
        frequency: "DAILY",
        weekdays: [],
        monthDay: null,
        startDate: future,
        endDate: future,
        leadDays: 1,
      },
    };
    assert.equal((await orders(seriesCommand)).status, 401);
    assert.equal((await orders(seriesCommand, driver)).status, 403);
    assert.equal(
      (
        await orders(
          {
            ...seriesCommand,
            settings: { ...seriesCommand.settings, leadDays: 31 },
          },
          seriesOwner,
        )
      ).status,
      400,
    );
    const seriesResponse = await orders(seriesCommand, seriesOwner);
    assert.equal(seriesResponse.status, 200);
    const series = await seriesResponse.json();
    assert.equal(series.series.state, "ACTIVE");
    assert.equal(series.series.nextDate, future);
    assert.deepEqual(
      await (await orders(seriesCommand, seriesOwner)).json(),
      series,
    );
    const listSeries = await orders(
      { action: "series-list", offset: 0 },
      seriesOwner,
    );
    assert.equal(listSeries.status, 200);
    assert.deepEqual(await listSeries.json(), {
      outcome: "found",
      items: [series.series],
      hasMore: false,
    });
    assert.equal(
      (
        await orders(
          { action: "series-occurrences", id: series.series.id, offset: 0 },
          duplicateOwner,
        )
      ).status,
      404,
    );
    assert.deepEqual(
      await (
        await orders(
          { action: "series-occurrences", id: series.series.id, offset: 0 },
          seriesOwner,
        )
      ).json(),
      { outcome: "found", series: series.series, items: [], hasMore: false },
    );
    const pauseSeries = {
      action: "series-change",
      id: series.series.id,
      revision: 0,
      change: { action: "pause" },
    };
    assert.equal((await orders(pauseSeries, duplicateOwner)).status, 404);
    const pausedSeries = await orders(pauseSeries, seriesOwner);
    assert.equal(pausedSeries.status, 200);
    assert.equal((await pausedSeries.json()).series.state, "PAUSED");
    assert.equal((await orders(pauseSeries, seriesOwner)).status, 409);
    const stoppedSeries = await orders(
      { ...pauseSeries, revision: 1, change: { action: "stop" } },
      seriesOwner,
    );
    assert.equal(stoppedSeries.status, 200);
    assert.equal((await stoppedSeries.json()).series.state, "STOPPED");
  } finally {
    try {
      // Only remove this test's server-generated keys from the local bucket.
      const objects = await pool.query(
        `SELECT storage_key FROM company_documents WHERE id = ANY($1::uuid[])
         UNION ALL
         SELECT storage_key FROM service_order_attachments
         WHERE id = ANY($2::uuid[])`,
        [documentIds, attachmentIds],
      );
      for (const object of objects.rows) {
        await storage.delete(object.storage_key);
      }
    } finally {
      storage.close();
      await Promise.all([
        runtime.close(),
        pool.end(),
        database.onModuleDestroy(),
      ]);
    }
  }
});
