import {
  orderArchiveSavedOutput,
  orderCommandAllowed,
  orderCommandInput,
  orderCommandOutput,
  orderCommandWrites,
  orderDraftCreatedOutput,
  orderDraftReadOutput,
  orderDraftSavedOutput,
  orderDraftSnapshot,
  orderHistoryOutput,
  orderLabelAssignmentOutput,
  orderLabelCreatedOutput,
  orderLabelDeletedOutput,
  orderLabelsOutput,
  orderLabelUpdatedOutput,
  orderListOutput,
  orderNoteCreatedOutput,
  orderNoteDeletedOutput,
  orderNotesOutput,
  orderNoteUpdatedOutput,
  orderQuoteInput,
  orderQuoteOutput,
  orderReadOutput,
  orderSavedOutput,
  orderSaveInput,
  orderTariffInput,
} from "@freight/auth/contracts";
import { telegramBotCommandInput } from "@freight/auth/telegram-bot-internal";
import { validOrderDraftSnapshot } from "@freight/database";
import { describe, expect, it } from "vitest";
import { openApiSchema } from "../openapi/zod-schema.js";

const id = "e78abed1-e5ec-4ec3-a15a-d80a0db8d3dd";
const line = {
  categoryId: id,
  quantity: 2,
  period: {
    startAt: "2030-01-15T08:00:00.000+03:00",
    endAt: "2030-01-15T16:00:00.000+03:00",
    timeZone: "Europe/Moscow",
  },
  tariff: { unit: "HOUR", rateRub: "1000.50" },
};
const partialPeriod = {
  start: "2030-01-15T08:00",
  end: "",
  timeZone: "Europe/Moscow",
};
const snapshot = {
  version: 1,
  regionIds: [],
  address: "Unfinished site",
  contactName: "",
  contactPhone: "",
  contactComment: "",
  sharedSchedule: true,
  period: partialPeriod,
  lines: [
    {
      categoryId: "",
      quantity: "",
      period: partialPeriod,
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
const order = {
  id,
  source: "COMPANY",
  revision: 0,
  submit: false,
  regionId: id,
  address: "Synthetic address",
  sharedSchedule: true,
  lines: [line],
};
const summary = {
  id,
  source: "COMPANY",
  status: "SUBMITTED",
  revision: 1,
  region: { id, name: "Synthetic region", active: true },
  address: "Synthetic address",
  plannedTotalRub: "16008.00",
  submittedAt: "2030-01-01T10:00:00.000Z",
  archivedAt: null,
  createdAt: "2030-01-01T09:00:00.000Z",
  updatedAt: "2030-01-01T10:00:00.000Z",
  lineCount: 1,
  labels: [],
};

describe("Order command contract", () => {
  it("restricts duplicate to a saved source version and request identity", () => {
    const raw = { action: "duplicate", id, revision: 1, requestId: id };
    const command = orderCommandInput.parse(raw);
    expect(orderCommandWrites(command)).toBe(true);
    for (const role of ["COMPANY_OWNER", "DISPATCHER"]) {
      expect(orderCommandAllowed({ role }, command)).toBe(true);
    }
    for (const role of ["DRIVER", "PLATFORM_ADMIN"]) {
      expect(orderCommandAllowed({ role }, command)).toBe(false);
    }
    for (const extra of [
      { revision: -1 },
      { revision: 2_147_483_648 },
      { requestId: "invalid" },
      { id: "invalid" },
      { companyId: id },
      { source: "MARKETPLACE" },
      { submit: true },
      { snapshot },
    ]) {
      expect(orderCommandInput.safeParse({ ...raw, ...extra }).success).toBe(
        false,
      );
    }
    expect(
      orderCommandInput.safeParse({
        action: "duplicate",
        id,
        revision: 1,
      }).success,
    ).toBe(false);
  });

  it("classifies reads and restricts writes by the authenticated role", () => {
    for (const raw of [
      { action: "list", offset: 0 },
      { action: "read", id },
      { action: "labels" },
      { action: "labels", id },
      { action: "list", offset: 0, labelId: id },
      { action: "read-draft", id },
      { action: "history", id },
      { action: "history", id, beforeRevision: 0 },
      { action: "notes", id },
      { action: "notes", id, beforeId: id },
      { action: "categories", regionId: id, offset: 0 },
      { action: "quote", input: { sharedSchedule: true, lines: [line] } },
    ]) {
      const command = orderCommandInput.parse(raw);
      expect(orderCommandWrites(command)).toBe(false);
      for (const role of ["COMPANY_OWNER", "DISPATCHER"]) {
        expect(orderCommandAllowed({ role }, command)).toBe(true);
      }
      for (const role of ["DRIVER", "PLATFORM_ADMIN"]) {
        expect(orderCommandAllowed({ role }, command)).toBe(false);
      }
    }
    const company = orderCommandInput.parse({ action: "save", input: order });
    const market = orderCommandInput.parse({
      action: "save",
      input: { ...order, source: "MARKETPLACE" },
    });
    expect(orderCommandWrites(company)).toBe(true);
    expect(orderCommandWrites(market)).toBe(true);
    expect(orderCommandAllowed({ role: "COMPANY_OWNER" }, company)).toBe(true);
    expect(orderCommandAllowed({ role: "COMPANY_OWNER" }, market)).toBe(false);
    expect(orderCommandAllowed({ role: "DISPATCHER" }, market)).toBe(true);
    expect(orderCommandAllowed({ role: "DISPATCHER" }, company)).toBe(false);
    expect(orderCommandAllowed({ role: "DRIVER" }, company)).toBe(false);
  });

  it("validates archive commands without granting tenant control", () => {
    const raw = { action: "archive-set", id, revision: 0, archived: true };
    const command = orderCommandInput.parse(raw);
    expect(orderCommandWrites(command)).toBe(true);
    expect(orderCommandAllowed({ role: "COMPANY_OWNER" }, command)).toBe(true);
    expect(orderCommandAllowed({ role: "DISPATCHER" }, command)).toBe(true);
    expect(orderCommandAllowed({ role: "DRIVER" }, command)).toBe(false);
    for (const extra of [
      { archived: "true" },
      { revision: -1 },
      { companyId: id },
      { archivedAt: "2030-01-01T10:00:00.000Z" },
    ]) {
      expect(orderCommandInput.safeParse({ ...raw, ...extra }).success).toBe(
        false,
      );
    }
    expect(
      orderCommandInput.safeParse({
        action: "list",
        offset: 0,
        archived: true,
      }).success,
    ).toBe(true);
  });

  it("validates the strict archive response", () => {
    const saved = {
      outcome: "saved",
      id,
      revision: 1,
      archivedAt: "2030-01-01T10:00:00.000Z",
    };
    expect(orderArchiveSavedOutput.parse(saved)).toEqual(saved);
    expect(orderCommandOutput.parse(saved)).toEqual(saved);
    expect(
      orderArchiveSavedOutput.safeParse({ ...saved, archivedAt: null }).success,
    ).toBe(true);
    for (const extra of [
      { archivedAt: "invalid" },
      { revision: -1 },
      { companyId: id },
      { status: "DRAFT" },
    ]) {
      expect(
        orderArchiveSavedOutput.safeParse({ ...saved, ...extra }).success,
      ).toBe(false);
    }
  });

  it("rejects tenant, calculated values, status and contact injection", () => {
    expect(
      orderSaveInput.safeParse({ ...order, contactPhone: "+7 000 000" })
        .success,
    ).toBe(true);
    for (const extra of [
      { companyId: id },
      { authorUserId: "other" },
      { plannedTotalRub: "1.00" },
      { status: "SUBMITTED" },
      { source: "MARKETPLACE", contactName: "Private contact" },
    ]) {
      expect(orderSaveInput.safeParse({ ...order, ...extra }).success).toBe(
        false,
      );
    }
    expect(
      orderSaveInput.safeParse({
        ...order,
        lines: [{ ...line, durationMs: 1 }],
      }).success,
    ).toBe(false);
  });

  it("validates all tariff variants without coercing money or mixing fields", () => {
    for (const tariff of [
      { unit: "HOUR", rateRub: "0", minimumMinutes: 60 },
      { unit: "DAY", rateRub: "10000" },
      { unit: "SHIFT", rateRub: "8000", shiftMinutes: 480 },
      { unit: "TRIP", rateRub: "100.25", tripsPerUnit: 3 },
      { unit: "FIXED", rateRub: "123.45", deliveryRub: "2.00" },
    ]) {
      expect(orderTariffInput.safeParse(tariff).success).toBe(true);
    }
    for (const tariff of [
      { unit: "HOUR", rateRub: 100 },
      { unit: "HOUR", rateRub: "1e2" },
      { unit: "HOUR", rateRub: "-1" },
      { unit: "HOUR", rateRub: "1\n" },
      { unit: "FIXED", rateRub: "1", minimumMinutes: 60 },
      { unit: "SHIFT", rateRub: "1", shiftMinutes: 0 },
      { unit: "TRIP", rateRub: "1" },
      { unit: "TRIP", rateRub: "1", tripsPerUnit: 100001 },
    ]) {
      expect(orderTariffInput.safeParse(tariff).success).toBe(false);
    }
  });

  it("bounds requests, revisions and page offsets", () => {
    for (const invalid of [
      { revision: null },
      { revision: -1 },
      { revision: 2_147_483_647 },
      { lines: [] },
      { lines: Array.from({ length: 51 }, () => line) },
      { lines: [{ ...line, quantity: 1001 }] },
      { address: " " },
      { address: "line\nbreak" },
    ]) {
      expect(orderSaveInput.safeParse({ ...order, ...invalid }).success).toBe(
        false,
      );
    }
    expect(
      orderCommandInput.safeParse({ action: "list", offset: 10001 }).success,
    ).toBe(false);
    expect(
      orderCommandInput.safeParse({ action: "read", id: "invalid" }).success,
    ).toBe(false);
  });

  it("limits response fields and preserves exact monetary strings", () => {
    const page = { outcome: "found", items: [summary], hasMore: false };
    expect(orderListOutput.parse(page)).toEqual(page);
    expect(
      orderListOutput.safeParse({
        ...page,
        items: [{ ...summary, contactPhone: "Private" }],
      }).success,
    ).toBe(false);
    const detail = {
      outcome: "found",
      order: {
        ...summary,
        sharedSchedule: true,
        contactName: null,
        contactPhone: null,
        contactComment: null,
        lines: [
          {
            id,
            position: 0,
            category: {
              id,
              nameRu: "Synthetic category RU",
              nameEn: "Synthetic category EN",
              active: true,
            },
            quantity: 2,
            startAt: "2030-01-15T05:00:00.000Z",
            endAt: "2030-01-15T13:00:00.000Z",
            timeZone: "Europe/Moscow",
            unit: "HOUR",
            rateRub: "1000.50",
            minimumMinutes: 0,
            shiftMinutes: null,
            tripsPerUnit: null,
            deliveryRub: "0.00",
            idleHourlyRub: null,
            overtimeHourlyRub: null,
            plannedTotalRub: "16008.00",
          },
        ],
      },
    };
    expect(orderReadOutput.parse(detail)).toEqual(detail);
    expect(
      orderReadOutput.safeParse({
        ...detail,
        order: { ...detail.order, companyId: id },
      }).success,
    ).toBe(false);
    const saved = {
      outcome: "saved",
      id,
      revision: 1,
      status: "SUBMITTED",
      plannedTotalRub: "9999999999990000.00",
    };
    expect(orderSavedOutput.parse(saved)).toEqual(saved);
    expect(
      orderSavedOutput.safeParse({ ...saved, plannedTotalRub: 16008 }).success,
    ).toBe(false);
  });

  it("accepts only pricing inputs and exact quote outputs", () => {
    const input = { sharedSchedule: true, lines: [line] };
    expect(orderQuoteInput.safeParse(input).success).toBe(true);
    for (const extra of [
      { id },
      { contactPhone: "Private" },
      { plannedTotalRub: "1.00" },
    ]) {
      expect(orderQuoteInput.safeParse({ ...input, ...extra }).success).toBe(
        false,
      );
    }
    const result = {
      outcome: "calculated",
      lineTotalsRub: ["16008.00"],
      totalRub: "16008.00",
    };
    expect(orderQuoteOutput.parse(result)).toEqual(result);
    expect(
      orderQuoteOutput.safeParse({ ...result, totalRub: 16008 }).success,
    ).toBe(false);
  });

  it("accepts incomplete snapshots with matching database validation", () => {
    const position = snapshot.lines[0];
    const valid = [snapshot, { ...snapshot, lines: [] }];
    const invalid = [
      { ...snapshot, version: 2 },
      { ...snapshot, companyId: id },
      { ...snapshot, regionIds: [id, id] },
      { ...snapshot, address: "x".repeat(501) },
      { ...snapshot, address: "😀".repeat(251) },
      { ...snapshot, contactName: "\u0000" },
      { ...snapshot, address: "\ud800" },
      { ...snapshot, lines: Array(51).fill(position) },
      { ...snapshot, lines: [{ ...position, quantity: 1 }] },
      { ...snapshot, lines: [{ ...position, plannedTotalRub: "1.00" }] },
    ];
    for (const [cases, expected] of [
      [valid, true],
      [invalid, false],
    ] as const) {
      for (const value of cases) {
        expect(orderDraftSnapshot.safeParse(value).success).toBe(expected);
        expect(validOrderDraftSnapshot(value, "COMPANY")).toBe(expected);
      }
    }
  });

  it("restricts draft actions and response shapes", () => {
    const create = { action: "create-draft", requestId: id };
    const save = { action: "save-draft", id, revision: 0, snapshot };
    const note = { action: "note-create", id, requestId: id, body: "Note" };
    for (const raw of [create, save, note]) {
      const command = orderCommandInput.parse(raw);
      expect(orderCommandWrites(command)).toBe(true);
      expect(orderCommandAllowed({ role: "COMPANY_OWNER" }, command)).toBe(
        true,
      );
      expect(orderCommandAllowed({ role: "DISPATCHER" }, command)).toBe(true);
      expect(orderCommandAllowed({ role: "DRIVER" }, command)).toBe(false);
      expect(orderCommandAllowed({ role: "PLATFORM_ADMIN" }, command)).toBe(
        false,
      );
      expect(
        orderCommandInput.safeParse({ ...raw, source: "COMPANY" }).success,
      ).toBe(false);
      expect(
        orderCommandInput.safeParse({ ...raw, companyId: id }).success,
      ).toBe(false);
    }
    expect(
      orderCommandInput.safeParse({ ...save, revision: null }).success,
    ).toBe(false);
    const resolved = {
      outcome: "resolved",
      id,
      source: "COMPANY",
      revision: 0,
      status: "DRAFT",
    };
    expect(orderDraftCreatedOutput.parse(resolved)).toEqual(resolved);
    expect(
      orderDraftCreatedOutput.safeParse({ ...resolved, requestId: id }).success,
    ).toBe(false);
    const found = {
      outcome: "found",
      id,
      source: "COMPANY",
      revision: 1,
      snapshot,
    };
    expect(orderDraftReadOutput.parse(found)).toEqual(found);
    expect(
      orderDraftReadOutput.safeParse({
        ...found,
        source: "MARKETPLACE",
        snapshot: { ...snapshot, contactPhone: "Private" },
      }).success,
    ).toBe(false);
    expect(
      orderDraftSavedOutput.safeParse({
        outcome: "saved",
        id,
        revision: 1,
        status: "SUBMITTED",
        plannedTotalRub: null,
      }).success,
    ).toBe(false);
  });

  it("validates private history commands and bounded revision pages", () => {
    const command = { action: "history", id };
    for (const extra of [
      { beforeRevision: -1 },
      { beforeRevision: 2_147_483_648 },
      { beforeRevision: 1.5 },
      { beforeRevision: "1" },
      { beforeRevision: null },
      { offset: 0 },
      { companyId: id },
      { actorUserId: "other" },
    ]) {
      expect(
        orderCommandInput.safeParse({ ...command, ...extra }).success,
      ).toBe(false);
    }
    const actor = { firstName: "Synthetic", lastName: "Author" };
    const event = {
      revision: 1,
      kind: "UPDATED",
      createdAt: "2030-01-01T10:00:00.000Z",
      actor,
    };
    const result = {
      outcome: "found",
      items: [event],
      hasMore: false,
      nextBeforeRevision: null,
    };
    expect(orderHistoryOutput.parse(result)).toEqual(result);
    const items = Array.from({ length: 50 }, (_, index) => ({
      ...event,
      revision: 50 - index,
    }));
    expect(
      orderHistoryOutput.safeParse({
        ...result,
        items,
        hasMore: true,
        nextBeforeRevision: 1,
      }).success,
    ).toBe(true);
    for (const invalid of [
      { ...result, items: [...items, event] },
      { ...result, items: [event, event] },
      { ...result, items: [{ ...event, kind: "CREATED" }] },
      { ...result, items: [{ ...event, actorUserId: "private" }] },
      {
        ...result,
        items: [{ ...event, actor: { ...actor, email: "private" } }],
      },
      { ...result, hasMore: true, nextBeforeRevision: 1 },
      { ...result, nextBeforeRevision: 1 },
      { ...result, items, hasMore: true, nextBeforeRevision: 2 },
    ]) {
      expect(orderHistoryOutput.safeParse(invalid).success).toBe(false);
    }
  });

  it("validates note input and private paginated output", () => {
    const command = { action: "note-create", id, requestId: id };
    expect(
      orderCommandInput.safeParse({ ...command, body: "Text\nLine" }).success,
    ).toBe(true);
    for (const body of [" ", "😀".repeat(1001), "\u0000", "\ud800"]) {
      expect(orderCommandInput.safeParse({ ...command, body }).success).toBe(
        false,
      );
    }
    expect(
      orderCommandInput.safeParse({
        ...command,
        body: "Private",
        authorUserId: "other",
      }).success,
    ).toBe(false);
    const note = {
      id,
      body: "Private",
      revision: 0,
      createdAt: "2030-01-01T10:00:00.000Z",
      editedAt: null,
      author: { firstName: "Synthetic", lastName: "Author" },
    };
    expect(orderNoteCreatedOutput.parse({ outcome: "created", note })).toEqual({
      outcome: "created",
      note,
    });
    const result = {
      outcome: "found",
      items: [note],
      hasMore: false,
      nextBeforeId: null,
    };
    expect(orderNotesOutput.parse(result)).toEqual(result);
    for (const invalid of [
      { ...result, items: [note, note] },
      { ...result, nextBeforeId: id },
      { ...result, hasMore: true, nextBeforeId: id },
      { ...result, items: [{ ...note, requestId: id }] },
      { ...result, items: [{ ...note, revision: 1 }] },
      { ...result, items: [{ ...note, editedAt: note.createdAt }] },
    ]) {
      expect(orderNotesOutput.safeParse(invalid).success).toBe(false);
    }
  });

  it("requires a note revision and classifies changes as writes", () => {
    const target = { id, noteId: id, revision: 0 };
    const edit = { ...target, action: "note-edit", body: "Changed" };
    const remove = { ...target, action: "note-delete" };
    for (const raw of [edit, remove]) {
      const command = orderCommandInput.parse(raw);
      expect(orderCommandWrites(command)).toBe(true);
      expect(orderCommandAllowed({ role: "COMPANY_OWNER" }, command)).toBe(
        true,
      );
      expect(orderCommandAllowed({ role: "DISPATCHER" }, command)).toBe(true);
      expect(orderCommandAllowed({ role: "DRIVER" }, command)).toBe(false);
      for (const extra of [
        { revision: -1 },
        { revision: 2_147_483_647 },
        { revision: 1.5 },
        { revision: undefined },
        { noteId: "invalid" },
        { authorUserId: "foreign" },
      ]) {
        expect(orderCommandInput.safeParse({ ...raw, ...extra }).success).toBe(
          false,
        );
      }
    }
    expect(
      orderCommandInput.safeParse({ ...remove, body: "unexpected" }).success,
    ).toBe(false);
    expect(orderCommandInput.safeParse({ ...edit, body: " " }).success).toBe(
      false,
    );
    expect(
      orderNoteUpdatedOutput.parse({ outcome: "updated", id, revision: 1 }),
    ).toEqual({ outcome: "updated", id, revision: 1 });
    expect(
      orderNoteDeletedOutput.parse({ outcome: "deleted", id, revision: 1 }),
    ).toEqual({ outcome: "deleted", id, revision: 1 });
    expect(
      orderNoteDeletedOutput.safeParse({
        outcome: "deleted",
        id,
        revision: 0,
      }).success,
    ).toBe(false);
    expect(
      orderNoteUpdatedOutput.safeParse({ outcome: "deleted", id, revision: 1 })
        .success,
    ).toBe(false);
  });

  it("validates private label commands, colors and bounded outputs", () => {
    const read = orderCommandInput.parse({ action: "labels", id });
    expect(orderCommandWrites(read)).toBe(false);
    expect(orderCommandAllowed({ role: "COMPANY_OWNER" }, read)).toBe(true);
    const commands = [
      { action: "label-create", name: "Urgent", color: "RED" },
      {
        action: "label-edit",
        labelId: id,
        expectedName: "Urgent",
        expectedColor: "RED",
        name: "Important",
        color: "BLUE",
      },
      {
        action: "label-delete",
        labelId: id,
        expectedName: "Important",
        expectedColor: "BLUE",
      },
      { action: "label-set", id, labelId: id, assigned: true },
      { action: "label-set", id, labelId: id, assigned: false },
    ];
    for (const raw of commands) {
      const command = orderCommandInput.parse(raw);
      expect(orderCommandWrites(command)).toBe(true);
      expect(orderCommandAllowed({ role: "COMPANY_OWNER" }, command)).toBe(
        true,
      );
      expect(orderCommandAllowed({ role: "DISPATCHER" }, command)).toBe(true);
      expect(orderCommandAllowed({ role: "DRIVER" }, command)).toBe(false);
      expect(
        orderCommandInput.safeParse({ ...raw, authorUserId: "foreign" })
          .success,
      ).toBe(false);
    }
    for (const invalid of [
      { action: "label-create", name: " ", color: "RED" },
      { action: "label-create", name: "Bad\nName", color: "RED" },
      { action: "label-create", name: "Urgent", color: "ORANGE" },
      { action: "label-create", name: "x".repeat(49), color: "RED" },
      { action: "label-create", name: `${"😀".repeat(24)} `, color: "RED" },
      { action: "label-set", id, labelId: "invalid", assigned: true },
      {
        action: "label-delete",
        labelId: id,
        expectedName: "Urgent",
        expectedColor: "ORANGE",
      },
    ]) {
      expect(orderCommandInput.safeParse(invalid).success).toBe(false);
    }
    const label = { id, name: "Urgent", color: "RED" };
    const catalog = { outcome: "found", items: [label], assignedIds: [id] };
    expect(orderLabelsOutput.parse(catalog)).toEqual(catalog);
    for (const invalid of [
      { ...catalog, items: Array(101).fill(label) },
      { ...catalog, items: [label, label] },
      { ...catalog, items: [], assignedIds: [id] },
      { ...catalog, assignedIds: [id, id] },
      { ...catalog, items: [{ ...label, name: " Urgent " }] },
      { ...catalog, items: [{ ...label, name: "😀".repeat(25) }] },
    ]) {
      expect(orderLabelsOutput.safeParse(invalid).success).toBe(false);
    }
    expect(
      orderLabelCreatedOutput.parse({ outcome: "created", label }),
    ).toEqual({ outcome: "created", label });
    expect(
      orderLabelUpdatedOutput.parse({ outcome: "updated", label }),
    ).toEqual({ outcome: "updated", label });
    expect(orderLabelDeletedOutput.parse({ outcome: "deleted", id })).toEqual({
      outcome: "deleted",
      id,
    });
    const assignment = {
      outcome: "assigned",
      orderId: id,
      labelId: id,
      assigned: true,
    };
    expect(orderLabelAssignmentOutput.parse(assignment)).toEqual(assignment);
    expect(
      orderLabelAssignmentOutput.safeParse({
        ...assignment,
        companyId: id,
      }).success,
    ).toBe(false);
  });

  it("scopes template commands to owners and dispatchers and preserves write classification", () => {
    const id = "71e20ac0-0732-4c80-8c00-000000000002";
    const list = orderCommandInput.parse({ action: "templates", offset: 0 });
    const use = orderCommandInput.parse({
      action: "template-use",
      id,
      revision: 0,
      requestId: id,
    });
    expect(orderCommandWrites(list)).toBe(false);
    expect(orderCommandWrites(use)).toBe(true);
    expect(orderCommandAllowed({ role: "COMPANY_OWNER" }, use)).toBe(true);
    expect(orderCommandAllowed({ role: "DISPATCHER" }, use)).toBe(true);
    expect(orderCommandAllowed({ role: "DRIVER" }, use)).toBe(false);
    expect(orderCommandInput.safeParse({ ...use, submit: true }).success).toBe(
      false,
    );
    expect(
      orderCommandInput.safeParse({
        action: "template-rename",
        id,
        revision: 0,
        name: "  ",
      }).success,
    ).toBe(false);
  });

  it("validates recurrence selectors and protects the server-only processing path", () => {
    const id = "71e20ac0-0732-4c80-8c00-000000000002";
    const settings = {
      name: "Weekly work",
      frequency: "WEEKLY",
      weekdays: [1, 3],
      monthDay: null,
      startDate: "2030-01-01",
      endDate: null,
      leadDays: 1,
    };
    const command = orderCommandInput.parse({
      action: "series-create",
      requestId: id,
      templateId: id,
      templateRevision: 0,
      settings,
    });
    expect(orderCommandWrites(command)).toBe(true);
    expect(orderCommandAllowed({ role: "COMPANY_OWNER" }, command)).toBe(true);
    expect(orderCommandAllowed({ role: "DRIVER" }, command)).toBe(false);
    expect(
      orderCommandWrites(
        orderCommandInput.parse({
          action: "series-occurrences",
          id,
          offset: 0,
        }),
      ),
    ).toBe(false);
    expect(
      orderCommandInput.safeParse({ action: "series-process", id }).success,
    ).toBe(false);
    for (const invalid of [
      { weekdays: [1, 1] },
      { weekdays: [] },
      { monthDay: 3 },
      { leadDays: 31 },
      { startDate: "2030-02-30" },
      { endDate: "2029-01-01" },
    ])
      expect(
        orderCommandInput.safeParse({
          ...command,
          settings: { ...settings, ...invalid },
        }).success,
      ).toBe(false);
    expect(
      orderCommandInput.safeParse({ ...command, actorUserId: "another" })
        .success,
    ).toBe(false);
  });

  it("converts both wire schemas with the existing OpenAPI adapter", () => {
    expect(openApiSchema(orderCommandInput).oneOf).toHaveLength(30);
    expect(openApiSchema(orderCommandOutput).anyOf).toHaveLength(26);
  });
});

describe("Telegram order command boundary", () => {
  const actor = { chatType: "private", chatId: "123", userId: "123" };
  const base = { action: "order-command", actor, source: "COMPANY" };
  it("only accepts matching private chat identities and a bounded allowlist", () => {
    const valid = { ...base, input: { action: "create-draft", requestId: id } };
    expect(telegramBotCommandInput.safeParse(valid).success).toBe(true);
    for (const payload of [
      { ...valid, actor: { ...actor, chatId: "456" } },
      { ...valid, actor: { ...actor, chatType: "group" } },
      { ...valid, actor: { ...actor, role: "COMPANY_OWNER" } },
      { ...valid, source: "DRIVER" },
      {
        ...base,
        input: { action: "archive-set", id, revision: 0, archived: true },
      },
      {
        ...base,
        input: {
          action: "quote",
          input: { sharedSchedule: true, lines: Array(11).fill(line) },
        },
      },
    ])
      expect(telegramBotCommandInput.safeParse(payload).success).toBe(false);
  });
});
