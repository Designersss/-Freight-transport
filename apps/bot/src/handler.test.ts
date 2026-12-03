import type { TelegramBotCommand } from "@freight/auth/telegram-bot-internal";
import { describe, expect, it, vi } from "vitest";
import type { BotConfig } from "./config.js";
import { createBotHandler } from "./handler.js";
import type { BotInternalApi } from "./internal-api.js";
import type { Draft, Role } from "./results.js";
import type {
  InlineMarkup,
  ReplyMarkup,
  TelegramTransport,
} from "./telegram.js";

const config: BotConfig = {
  NODE_ENV: "test",
  TELEGRAM_BOT_TOKEN: "123456:synthetic-token-for-tests",
  AUTH_TELEGRAM_BOT_INTERNAL_SECRET: "a".repeat(64),
  TELEGRAM_BOT_API_ORIGIN: "http://127.0.0.1:4000",
  AUTH_WEB_ORIGIN: "https://movaro.test",
};
const requestId = "1b7a89d1-1b4a-4a76-8a5a-548744bcac44";
const deepLink = "a".repeat(43);
const proof = "b".repeat(43);
const actor = { chatType: "private", chatId: "123456", userId: "123456" };
const user = {
  id: 123456,
  is_bot: false,
  first_name: "Synthetic",
  language_code: "en",
};
const message = () => ({
  message_id: 1,
  date: Math.floor(Date.now() / 1000),
  chat: { id: user.id, type: "private" },
  from: user,
});

const regionIds = [
  "00000000-0000-4000-8000-000000000001",
  "00000000-0000-4000-8000-000000000002",
];
const testRegions = [
  { id: regionIds[0], name: "Москва", countryCode: "RU" },
  { id: regionIds[1], name: "Рязанская область", countryCode: "RU" },
];

function fixture(
  failApproval = false,
  draft?: Draft,
  canEdit = true,
  role?: Role,
  fleetResponse?: (
    command: Extract<
      TelegramBotCommand,
      {
        action:
          | "fleet-list"
          | "fleet-card"
          | "fleet-calendar"
          | "fleet-maintenance";
      }
    >,
  ) => unknown,
) {
  let current = draft;
  let timeZone = "Europe/Moscow";
  const commands: TelegramBotCommand[] = [];
  const api: BotInternalApi = {
    async send(command, schema) {
      commands.push(command);
      if (failApproval && command.action === "approve") {
        throw new Error("Synthetic internal failure");
      }
      if (
        command.action === "draft-update" &&
        command.mutation.action === "edit" &&
        command.mutation.regionIds !== undefined
      ) {
        if (!current || command.mutation.revision !== current.revision)
          return schema.parse(null);
        current = {
          ...current,
          revision: current.revision + 1,
          regionIds: command.mutation.regionIds,
        };
        return schema.parse(current);
      }
      if (command.action === "profile-update") {
        timeZone = command.input.timeZone ?? timeZone;
        return schema.parse(
          role
            ? {
                role,
                firstName: command.input.firstName ?? "Synthetic",
                lastName: command.input.lastName ?? "User",
                birthDate: command.input.birthDate ?? "1990-01-01",
                timeZone,
              }
            : null,
        );
      }
      if (command.action === "draft-begin-bot") {
        current = {
          id: requestId,
          channel: "bot",
          locale: "ru",
          revision: 0,
          expiresAt: new Date(Date.now() + 300000).toISOString(),
          firstName: command.names.firstName ?? null,
          lastName: command.names.lastName ?? null,
          role: null,
          birthDate: null,
          companyName: null,
          regionIds: [],
          username: null,
        };
        return schema.parse(current.id);
      }
      if (command.action === "draft-complete") {
        role = current?.role ?? role;
        current = undefined;
        return schema.parse("created");
      }
      if (command.action === "fleet-categories") {
        return schema.parse({
          items: [
            {
              id: requestId,
              nameRu: "Экскаватор",
              nameEn: "Excavator",
              active: true,
            },
          ],
          hasMore: false,
        });
      }
      if (command.action === "fleet-mutation") {
        return schema.parse(
          command.input.action === "equipment-create"
            ? { outcome: "saved", equipmentId: requestId }
            : { outcome: "saved" },
        );
      }
      if (command.action === "fleet-invitation") {
        return schema.parse(
          command.input.action === "invitation-create"
            ? {
                url: `https://t.me/movaro_test_bot?start=invite_${deepLink}`,
                expiresAt: new Date(Date.now() + 604800000).toISOString(),
              }
            : { outcome: "joined", companyId: requestId },
        );
      }
      if (
        fleetResponse &&
        (command.action === "fleet-list" ||
          command.action === "fleet-card" ||
          command.action === "fleet-calendar" ||
          command.action === "fleet-maintenance")
      ) {
        return schema.parse(fleetResponse(command));
      }
      if (command.action === "fleet-card") {
        return schema.parse(null);
      }
      if (command.action === "fleet-list") {
        return schema.parse(
          command.input.action === "my-companies"
            ? { outcome: "found", items: [], hasMore: false }
            : {
                outcome: "found",
                companyStatus: "ACTIVE",
                items: [],
                hasMore: false,
              },
        );
      }
      if (command.action === "cabinet-read") {
        return schema.parse(
          role
            ? {
                role,
                firstName: "Synthetic",
                lastName: "User",
                username: "synthetic_user",
                companyName: role === "COMPANY_OWNER" ? "Test Company" : null,
                timeZone,
              }
            : null,
        );
      }
      const result =
        command.action === "draft-search-regions"
          ? { items: testRegions, hasMore: false }
          : command.action === "claim"
            ? {
                id: requestId,
                intent: "login",
                locale: "en",
                displayCode: "123456",
                expiresAt: new Date(Date.now() + 300000).toISOString(),
                needsContact: false,
                accountState: "active",
              }
            : command.action === "approve"
              ? proof
              : command.action === "draft-find" ||
                  command.action === "draft-read"
                ? (current ?? null)
                : command.action === "draft-cancel"
                  ? true
                  : command.action === "account-state"
                    ? role
                      ? "active"
                      : "unregistered"
                    : null;
      return schema.parse(result);
    },
  };
  let messageId = 100;
  const sent: { id: number; markup: ReplyMarkup | undefined }[] = [];
  const telegram: TelegramTransport = {
    getUpdates: vi.fn(async () => []),
    sendMessage: vi.fn(
      async (_chatId: string, _text: string, markup?: ReplyMarkup) => {
        const id = ++messageId;
        sent.push({ id, markup });
        return id;
      },
    ),
    editScreen: vi.fn(
      async (
        _chatId: string,
        id: number,
        _text: string,
        markup: InlineMarkup,
      ) => {
        if (!canEdit) return false;
        sent.push({ id, markup });
        return true;
      },
    ),
    deleteMessages: vi.fn(async () => undefined),
    answerCallback: vi.fn(async () => undefined),
  };
  return {
    commands,
    sent,
    telegram,
    handle: createBotHandler(config, api, telegram),
  };
}

describe("Telegram private chat handler", () => {
  for (const canEdit of [true, false]) {
    it(`navigates welcome and back with edit available: ${canEdit}`, async () => {
      const { handle, sent, telegram, commands } = fixture(
        false,
        undefined,
        canEdit,
      );
      await handle({
        update_id: 1,
        message: { ...message(), text: "/start" },
      });
      const first = sent[0];
      if (!first) throw new Error("Expected welcome");
      expect(telegram.sendMessage).toHaveBeenCalledWith(
        actor.chatId,
        expect.stringContaining("Добро пожаловать"),
        expect.anything(),
        true,
      );
      function click(label: string) {
        const screen = sent.at(-1);
        const markup = screen?.markup;
        if (!screen || !markup || !("inline_keyboard" in markup))
          throw new Error("Expected menu");
        const button = markup.inline_keyboard
          .flat()
          .find((b) => b.text === label);
        if (!button || !("callback_data" in button))
          throw new Error("Expected navigation button");
        return {
          id: "navigation",
          from: user,
          message: { ...message(), message_id: screen.id },
          data: button.callback_data,
        };
      }
      const about = click("ℹ️ О сервисе");
      await handle({ update_id: 2, callback_query: about });
      await handle({ update_id: 3, callback_query: about });
      expect(telegram.editScreen).toHaveBeenCalledTimes(1);
      expect(telegram.editScreen).toHaveBeenLastCalledWith(
        actor.chatId,
        first.id,
        expect.stringContaining("Orvano · О сервисе"),
        expect.anything(),
        true,
      );
      expect(telegram.sendMessage).toHaveBeenCalledTimes(canEdit ? 1 : 2);
      await handle({ update_id: 4, callback_query: click("⬅️ Назад") });
      expect(telegram.editScreen).toHaveBeenCalledTimes(2);
      expect(telegram.sendMessage).toHaveBeenCalledTimes(canEdit ? 1 : 3);
      if (canEdit) expect(sent.at(-1)?.id).toBe(first.id);
      expect(commands.filter((c) => c.action === "account-state")).toHaveLength(
        2,
      );
      expect(click("➕ Создать аккаунт")).toBeDefined();
    });
  }

  it("opens registration below the contact reply and retires old bot messages", async () => {
    const { handle, sent, commands, telegram } = fixture();
    await handle({
      update_id: 1,
      message: { ...message(), text: "/start" },
    });
    const welcome = sent[0];
    const markup = welcome?.markup;
    if (!welcome || !markup || !("inline_keyboard" in markup))
      throw new Error("Expected welcome");
    const register = markup.inline_keyboard
      .flat()
      .find((button) => button.text === "➕ Создать аккаунт");
    if (!register || !("callback_data" in register))
      throw new Error("Expected register callback");
    await handle({
      update_id: 2,
      callback_query: {
        id: "register",
        from: user,
        message: { ...message(), message_id: welcome.id },
        data: register.callback_data,
      },
    });
    const contactPrompt = sent.at(-1);
    if (!contactPrompt) throw new Error("Expected contact prompt");
    expect(contactPrompt.markup).toHaveProperty("keyboard");
    const contactReply = {
      ...message(),
      message_id: 200,
      from: { ...user, last_name: "User" },
      contact: { user_id: user.id, phone_number: "+12025550123" },
    };
    await handle({ update_id: 3, message: contactReply });
    await handle({ update_id: 4, message: contactReply });
    expect(telegram.deleteMessages).toHaveBeenLastCalledWith(actor.chatId, [
      welcome.id,
      contactPrompt.id,
    ]);
    expect(telegram.editScreen).not.toHaveBeenCalled();
    expect(telegram.sendMessage).toHaveBeenCalledWith(
      actor.chatId,
      "Запрос контакта завершён.",
      { remove_keyboard: true },
    );
    expect(telegram.sendMessage).toHaveBeenLastCalledWith(
      actor.chatId,
      expect.stringContaining("Выберите роль"),
      expect.anything(),
      false,
    );
    expect(sent.at(-1)?.id).toBeGreaterThan(contactPrompt.id);
    expect(
      commands.filter((command) => command.action === "draft-begin-bot"),
    ).toHaveLength(1);
  });

  it.each(["COMPANY_OWNER", "DISPATCHER", "DRIVER"] as const)(
    "shows only available sections for %s",
    async (role) => {
      const { handle, sent, commands, telegram } = fixture(
        false,
        undefined,
        true,
        role,
      );
      await handle({
        update_id: 1,
        message: { ...message(), text: "/start" },
      });
      const screen = sent[0];
      const markup = screen?.markup;
      if (!screen || !markup || !("inline_keyboard" in markup))
        throw new Error("Expected cabinet");
      const items = markup.inline_keyboard.flat();
      expect(items.map((item) => item.text)).toContain("👤 Мой профиль");
      expect(items.some((item) => item.text === "🏢 Моя компания")).toBe(
        role === "COMPANY_OWNER",
      );
      expect(items.some((item) => item.text === "Спецтехника")).toBe(
        role === "COMPANY_OWNER",
      );
      expect(items.some((item) => item.text === "Водители")).toBe(
        role === "COMPANY_OWNER",
      );
      expect(items.some((item) => item.text === "Мои компании")).toBe(
        role === "DRIVER",
      );
      const profile = items.find((item) => item.text === "👤 Мой профиль");
      if (!profile || !("callback_data" in profile))
        throw new Error("Expected profile button");
      await handle({
        update_id: 2,
        callback_query: {
          id: "profile",
          from: user,
          message: { ...message(), message_id: screen.id },
          data: profile.callback_data,
        },
      });
      expect(telegram.editScreen).toHaveBeenLastCalledWith(
        actor.chatId,
        screen.id,
        expect.stringContaining("@synthetic_user"),
        expect.anything(),
        true,
      );
      expect(commands.filter((c) => c.action === "cabinet-read")).toHaveLength(
        2,
      );
    },
  );

  it("opens the appropriate calendar scope for each public role", async () => {
    for (const role of ["COMPANY_OWNER", "DRIVER", "DISPATCHER"] as const) {
      const { handle, sent, commands } = fixture(
        false,
        undefined,
        true,
        role,
        (command) => {
          if (command.action !== "fleet-calendar")
            throw new Error("Unexpected command");
          return { outcome: "found", items: [], hasMore: false };
        },
      );
      await handle({ update_id: 1, message: { ...message(), text: "/start" } });
      let updateId = 2;
      function button(label: string) {
        const screen = sent.at(-1);
        const markup = screen?.markup;
        if (!screen || !markup || !("inline_keyboard" in markup))
          throw new Error("Expected menu");
        const item = markup.inline_keyboard
          .flat()
          .find((b) => b.text === label);
        if (!item || !("callback_data" in item)) return null;
        return {
          id: "calendar",
          from: user,
          message: { ...message(), message_id: screen.id },
          data: item.callback_data,
        };
      }
      async function click(label: string) {
        const callback = button(label);
        if (!callback) throw new Error("Expected calendar callback");
        await handle({ update_id: updateId++, callback_query: callback });
      }
      if (role === "DISPATCHER") {
        expect(button("Календарь")).toBeNull();
        continue;
      }
      await click("Календарь");
      if (role === "COMPANY_OWNER") await click("Водители");
      expect(commands.at(-1)).toMatchObject({
        action: "fleet-calendar",
        actor,
        input: {
          action: "calendar-list",
          scope: { view: role === "DRIVER" ? "mine" : "drivers" },
          offset: 0,
        },
      });
      await click("День");
      const last = commands.at(-1);
      if (
        last?.action !== "fleet-calendar" ||
        last.input.action !== "calendar-list"
      )
        throw new Error("Expected calendar list");
      expect(
        Date.parse(last.input.endAt) - Date.parse(last.input.startAt),
      ).toBe(86400000);
    }
  });

  it("confirms calendar downtime creation and release only once", async () => {
    const machine = {
      id: requestId,
      brand: "JCB",
      model: "3CX",
      registrationNumber: "123",
      status: "ACTIVE",
      category: {
        id: requestId,
        nameRu: "Экскаватор",
        nameEn: "Excavator",
        active: true,
      },
    };
    const event = {
      id: requestId,
      equipmentId: requestId,
      kind: "UNAVAILABILITY",
      startAt: "2030-01-15T05:00:00.000Z",
      endAt: "2030-01-15T13:00:00.000Z",
      timeZone: "Europe/Moscow",
      reason: "ТО",
      equipment: {
        brand: machine.brand,
        model: machine.model,
        registrationNumber: machine.registrationNumber,
      },
    };
    const linkedEvent = {
      ...event,
      id: "00000000-0000-4000-8000-000000000003",
      maintenanceId: requestId,
      startAt: "2030-01-15T05:00:12.345Z",
      reason: "Synthetic maintenance",
    };
    const { handle, sent, commands } = fixture(
      false,
      undefined,
      true,
      "COMPANY_OWNER",
      (command) => {
        if (command.action === "fleet-list")
          return {
            outcome: "found",
            companyStatus: "ACTIVE",
            items: [machine],
            hasMore: false,
          };
        if (command.action === "fleet-card")
          return {
            outcome: "found",
            equipment: {
              ...machine,
              companyStatus: "ACTIVE",
              drivers: { items: [], hasMore: false },
            },
          };
        if (command.input.action === "calendar-list")
          return {
            outcome: "found",
            items: [event, linkedEvent],
            hasMore: false,
          };
        if (command.input.action === "maintenance-read")
          return {
            outcome: "found",
            work: {
              id: requestId,
              kind: "SERVICE",
              status: "IN_PROGRESS",
              revision: 0,
              title: linkedEvent.reason,
              description: null,
              actualStartAt: linkedEvent.startAt,
              actualEndAt: null,
              timeZone: event.timeZone,
              cancelledAt: null,
              cancellationReason: null,
              costRub: null,
              createdAt: event.startAt,
              updatedAt: event.startAt,
              reservation: {
                startAt: linkedEvent.startAt,
                endAt: event.endAt,
                releasedAt: null,
              },
              overdue: false,
              meter: null,
            },
          };
        if (command.input.action === "maintenance-change")
          return { outcome: "saved", id: requestId, revision: 1 };
        if (command.input.action === "unavailability-create")
          return { outcome: "saved", id: requestId };
        if (command.input.action === "unavailability-release")
          return { outcome: "saved" };
        throw new Error("Unexpected command");
      },
    );
    let updateId = 1;
    function callback(label: string | RegExp) {
      const screen = sent.at(-1);
      const markup = screen?.markup;
      if (!screen || !markup || !("inline_keyboard" in markup))
        throw new Error("Expected menu");
      const item = markup.inline_keyboard
        .flat()
        .find((b) =>
          typeof label === "string" ? b.text === label : label.test(b.text),
        );
      if (!item || !("callback_data" in item))
        throw new Error("Expected callback");
      return {
        id: "calendar",
        from: user,
        message: { ...message(), message_id: screen.id },
        data: item.callback_data,
      };
    }
    async function click(label: string | RegExp) {
      await handle({ update_id: updateId++, callback_query: callback(label) });
    }
    await handle({
      update_id: updateId++,
      message: { ...message(), text: "/start" },
    });
    await click("Спецтехника");
    await click("123 · JCB 3CX");
    await click("Запланировать недоступность");
    const prompt = sent.at(-1);
    if (!prompt) throw new Error("Expected input");
    await handle({
      update_id: updateId++,
      message: {
        ...message(),
        text: "2030-01-15 08:00\n2030-01-15 16:00\nТО",
        reply_to_message: { message_id: prompt.id },
      },
    });
    expect(commands.filter((c) => c.action === "fleet-calendar")).toHaveLength(
      0,
    );
    const confirm = callback("Подтвердить");
    await handle({ update_id: updateId++, callback_query: confirm });
    await handle({ update_id: updateId++, callback_query: confirm });
    expect(commands.filter((c) => c.action === "fleet-calendar")).toEqual([
      {
        action: "fleet-calendar",
        actor,
        input: {
          action: "unavailability-create",
          equipmentId: requestId,
          startAt: "2030-01-15T08:00:00.000+03:00",
          endAt: "2030-01-15T16:00:00.000+03:00",
          timeZone: "Europe/Moscow",
          reason: "ТО",
        },
      },
    ]);
    await click("Календарь");
    await click(/^Недоступность 123/);
    await click("Снять недоступность");
    const release = callback("Подтвердить");
    await handle({ update_id: updateId++, callback_query: release });
    await handle({ update_id: updateId++, callback_query: release });
    expect(
      commands.filter(
        (c) =>
          c.action === "fleet-calendar" &&
          c.input.action === "unavailability-release",
      ),
    ).toEqual([
      {
        action: "fleet-calendar",
        actor,
        input: {
          action: "unavailability-release",
          equipmentId: requestId,
          id: requestId,
        },
      },
    ]);
    await click(/^🛠 ТО и ремонт 123/);
    const markup = sent.at(-1)?.markup;
    if (!markup || !("inline_keyboard" in markup))
      throw new Error("Expected maintenance event menu");
    expect(
      markup.inline_keyboard.flat().map((button) => button.text),
    ).not.toContain("Снять недоступность");
    await click("🛠 ТО и ремонт");
    expect(commands).toContainEqual({
      action: "fleet-maintenance",
      actor,
      input: {
        action: "maintenance-read",
        equipmentId: requestId,
        id: requestId,
      },
    });
    expect(
      commands.filter(
        (command) =>
          command.action === "fleet-calendar" &&
          command.input.action === "unavailability-release",
      ),
    ).toHaveLength(1);
    await click("Изменить интервал");
    const endPrompt = sent.at(-1);
    if (!endPrompt) throw new Error("Expected end input");
    await handle({
      update_id: updateId++,
      message: {
        ...message(),
        text: "2030-01-15 17:00",
        reply_to_message: { message_id: endPrompt.id },
      },
    });
    const changes = () =>
      commands.filter(
        (command) =>
          command.action === "fleet-maintenance" &&
          command.input.action === "maintenance-change",
      );
    expect(changes()).toHaveLength(0);
    const extension = callback("Подтвердить");
    await handle({ update_id: updateId++, callback_query: extension });
    await handle({ update_id: updateId++, callback_query: extension });
    expect(changes()).toEqual([
      {
        action: "fleet-maintenance",
        actor,
        input: {
          action: "maintenance-change",
          equipmentId: requestId,
          id: requestId,
          mutation: {
            action: "reschedule",
            revision: 0,
            period: {
              startAt: "2030-01-15T08:00:12.345+03:00",
              endAt: "2030-01-15T17:00:00.000+03:00",
              timeZone: "Europe/Moscow",
            },
          },
        },
      },
    ]);
  });

  it("creates maintenance once and links to private document pages", async () => {
    const machine = {
      id: requestId,
      brand: "JCB",
      model: "3CX",
      registrationNumber: "123",
      status: "ACTIVE",
      category: {
        id: requestId,
        nameRu: "Экскаватор",
        nameEn: "Excavator",
        active: true,
      },
    };
    const { handle, sent, commands } = fixture(
      false,
      undefined,
      true,
      "COMPANY_OWNER",
      (command) => {
        if (command.action === "fleet-list") {
          return {
            outcome: "found",
            companyStatus: "ACTIVE",
            items: [machine],
            hasMore: false,
          };
        }
        if (command.action === "fleet-card") {
          return {
            outcome: "found",
            equipment: {
              ...machine,
              companyStatus: "ACTIVE",
              drivers: { items: [], hasMore: false },
            },
          };
        }
        if (command.action === "fleet-maintenance") {
          if (command.input.action === "maintenance-list")
            return { outcome: "found", items: [], hasMore: false };
          if (command.input.action === "maintenance-create")
            return {
              outcome: "saved",
              id: command.input.input.id,
              revision: 0,
            };
        }
        throw new Error("Unexpected command");
      },
    );
    let updateId = 1;
    function callback(label: string) {
      const screen = sent.at(-1);
      const markup = screen?.markup;
      if (!screen || !markup || !("inline_keyboard" in markup))
        throw new Error("Expected menu");
      const button = markup.inline_keyboard
        .flat()
        .find((b) => b.text === label);
      if (!button || !("callback_data" in button))
        throw new Error("Expected callback");
      return {
        id: "maintenance",
        from: user,
        message: { ...message(), message_id: screen.id },
        data: button.callback_data,
      };
    }
    const click = (label: string) =>
      handle({ update_id: updateId++, callback_query: callback(label) });
    await handle({
      update_id: updateId++,
      message: { ...message(), text: "/start" },
    });
    await click("Спецтехника");
    await click("123 · JCB 3CX");
    expect(sent.at(-1)?.markup).toMatchObject({
      inline_keyboard: expect.arrayContaining([
        [
          {
            text: "📄 Документы на сайте",
            url: `https://movaro.test/documents/equipment/${requestId}`,
          },
        ],
      ]),
    });
    await click("🛠 ТО и ремонт");
    await click("Добавить работу");
    await click("Техническое обслуживание");
    await click("Запланировать");
    const prompt = sent.at(-1);
    if (!prompt) throw new Error("Expected input");
    await handle({
      update_id: updateId++,
      message: {
        ...message(),
        text: "Замена масла\n2030-01-15 08:00\n2030-01-15 16:00\n1500,50",
        reply_to_message: { message_id: prompt.id },
      },
    });
    const mutations = () =>
      commands.filter(
        (command) =>
          command.action === "fleet-maintenance" &&
          command.input.action === "maintenance-create",
      );
    expect(mutations()).toHaveLength(0);
    const confirmation = callback("Подтвердить");
    await handle({ update_id: updateId++, callback_query: confirmation });
    await handle({ update_id: updateId++, callback_query: confirmation });
    expect(mutations()).toEqual([
      {
        action: "fleet-maintenance",
        actor,
        input: {
          action: "maintenance-create",
          equipmentId: requestId,
          input: {
            id: expect.any(String),
            kind: "SERVICE",
            mode: "planned",
            title: "Замена масла",
            startAt: "2030-01-15T08:00:00.000+03:00",
            endAt: "2030-01-15T16:00:00.000+03:00",
            timeZone: "Europe/Moscow",
            costRub: "1500.50",
          },
        },
      },
    ]);
  });

  it("creates equipment only after mandatory fields and confirmation", async () => {
    const { handle, sent, commands, telegram } = fixture(
      false,
      undefined,
      true,
      "COMPANY_OWNER",
    );
    await handle({
      update_id: 1,
      message: { ...message(), text: "/start" },
    });
    let updateId = 2;
    function callback(label: string) {
      const screen = sent.at(-1);
      const markup = screen?.markup;
      if (!screen || !markup || !("inline_keyboard" in markup))
        throw new Error("Expected menu");
      const button = markup.inline_keyboard
        .flat()
        .find((b) => b.text === label);
      if (!button || !("callback_data" in button))
        throw new Error("Expected callback");
      return {
        id: "equipment",
        from: user,
        message: { ...message(), message_id: screen.id },
        data: button.callback_data,
      };
    }
    async function click(label: string) {
      await handle({ update_id: updateId++, callback_query: callback(label) });
    }
    async function enter(label: string, value: string) {
      await click(label);
      const prompt = sent.at(-1);
      if (!prompt) throw new Error("Expected input");
      await handle({
        update_id: updateId++,
        message: {
          ...message(),
          text: value,
          reply_to_message: { message_id: prompt.id },
        },
      });
    }
    await click("Спецтехника");
    expect(telegram.editScreen).toHaveBeenLastCalledWith(
      actor.chatId,
      expect.any(Number),
      expect.stringContaining("Пока нет записей."),
      expect.anything(),
      expect.any(Boolean),
    );
    await click("Добавить технику");
    await click("Экскаватор");
    await enter("Марка", "JCB");
    await enter("Модель", "3CX");
    expect(() => callback("Подтвердить")).toThrow();
    await enter("Госномер", "А 123 / test");
    await click("Подтвердить");
    expect(commands.filter((c) => c.action === "fleet-mutation")).toHaveLength(
      0,
    );
    const confirm = callback("Подтвердить");
    await handle({ update_id: updateId++, callback_query: confirm });
    await handle({ update_id: updateId++, callback_query: confirm });
    expect(commands.filter((c) => c.action === "fleet-mutation")).toEqual([
      {
        action: "fleet-mutation",
        actor,
        input: {
          action: "equipment-create",
          categoryId: requestId,
          brand: "JCB",
          model: "3CX",
          registrationNumber: "А 123 / test",
        },
      },
    ]);
  });

  it("identifies drivers and confirms unassignment beyond the first page", async () => {
    const machine = {
      id: requestId,
      brand: "B".repeat(120),
      model: "M".repeat(120),
      registrationNumber: "А 123 / test",
      status: "ACTIVE",
      category: {
        id: requestId,
        nameRu: "Экскаватор",
        nameEn: "Excavator",
        active: true,
      },
    };
    const drivers = Array.from({ length: 6 }, (_, index) => ({
      driverUserId: `driver-${index}`,
      joinedAt: "2026-01-01T00:00:00.000Z",
      endedAt: null,
      driver: {
        userId: `driver-${index}`,
        firstName: "Synthetic",
        lastName: "Driver",
        status: "ACTIVE",
        user: { username: `driver_${index}` },
      },
    }));
    const { handle, sent, commands, telegram } = fixture(
      false,
      undefined,
      true,
      "COMPANY_OWNER",
      (command) => {
        if (
          command.action === "fleet-list" &&
          command.input.action === "equipment-list"
        ) {
          return {
            outcome: "found",
            companyStatus: "ACTIVE",
            items: [machine],
            hasMore: false,
          };
        }
        if (
          command.action === "fleet-card" &&
          command.input.action === "equipment-read"
        ) {
          const offset = command.input.offset;
          return {
            outcome: "found",
            equipment: {
              ...machine,
              companyStatus: "ACTIVE",
              drivers: {
                items: drivers.slice(offset, offset + 5),
                hasMore: offset + 5 < drivers.length,
              },
            },
          };
        }
        throw new Error("Unexpected fleet command");
      },
    );
    let updateId = 1;
    function callback(label: string) {
      const screen = sent.at(-1);
      const markup = screen?.markup;
      if (!screen || !markup || !("inline_keyboard" in markup))
        throw new Error("Expected menu");
      const button = markup.inline_keyboard
        .flat()
        .find((item) => item.text === label);
      if (!button || !("callback_data" in button))
        throw new Error("Expected callback");
      return {
        id: "assignment",
        from: user,
        message: { ...message(), message_id: screen.id },
        data: button.callback_data,
      };
    }
    async function click(label: string) {
      await handle({ update_id: updateId++, callback_query: callback(label) });
    }
    await handle({
      update_id: updateId++,
      message: { ...message(), text: "/start" },
    });
    await click("Спецтехника");
    await click(
      `${machine.registrationNumber} · ${machine.brand} ${machine.model}`.slice(
        0,
        60,
      ),
    );
    await click("Следующая страница →");
    expect(commands.at(-1)).toMatchObject({
      action: "fleet-card",
      input: { action: "equipment-read", equipmentId: requestId, offset: 5 },
    });
    await click("Открепить: @driver_5 · Synthetic Driver");
    expect(telegram.editScreen).toHaveBeenLastCalledWith(
      actor.chatId,
      expect.any(Number),
      expect.stringContaining(
        `@driver_5 · Synthetic Driver\n${machine.registrationNumber} · ${machine.brand} ${machine.model}`,
      ),
      expect.anything(),
      expect.any(Boolean),
    );
    const confirm = callback("Подтвердить");
    expect(commands.filter((c) => c.action === "fleet-mutation")).toHaveLength(
      0,
    );
    await handle({ update_id: updateId++, callback_query: confirm });
    await handle({ update_id: updateId++, callback_query: confirm });
    expect(commands.filter((c) => c.action === "fleet-mutation")).toEqual([
      {
        action: "fleet-mutation",
        actor,
        input: {
          action: "driver-unassign",
          driverUserId: "driver-5",
          equipmentId: requestId,
        },
      },
    ]);
  });

  it("rejects expired fleet input and returns to a fresh cabinet", async () => {
    const { handle, sent, commands, telegram } = fixture(
      false,
      undefined,
      true,
      "COMPANY_OWNER",
    );
    let updateId = 1;
    async function click(label: string) {
      const screen = sent.at(-1);
      const markup = screen?.markup;
      if (!screen || !markup || !("inline_keyboard" in markup))
        throw new Error("Expected menu");
      const button = markup.inline_keyboard
        .flat()
        .find((item) => item.text === label);
      if (!button || !("callback_data" in button))
        throw new Error("Expected callback");
      await handle({
        update_id: updateId++,
        callback_query: {
          id: "expiry",
          from: user,
          message: { ...message(), message_id: screen.id },
          data: button.callback_data,
        },
      });
    }
    await handle({
      update_id: updateId++,
      message: { ...message(), text: "/start" },
    });
    await click("Спецтехника");
    await click("Добавить технику");
    await click("Экскаватор");
    await click("Марка");
    const prompt = sent.at(-1);
    if (!prompt) throw new Error("Expected input");
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 300001);
    try {
      await handle({
        update_id: updateId++,
        message: {
          ...message(),
          text: "JCB",
          reply_to_message: { message_id: prompt.id },
        },
      });
      expect(telegram.sendMessage).toHaveBeenLastCalledWith(
        actor.chatId,
        "Время ввода истекло. Откройте /start.",
      );
      expect(commands.some((c) => c.action === "fleet-mutation")).toBe(false);
      await handle({
        update_id: updateId++,
        message: { ...message(), text: "/start" },
      });
      await click("Спецтехника");
      expect(commands.at(-1)).toMatchObject({
        action: "fleet-list",
        input: { action: "equipment-list", archived: false, offset: 0 },
      });
    } finally {
      clock.mockRestore();
    }
  });

  it("accepts a driver invitation only after a live confirmation", async () => {
    const { handle, sent, commands } = fixture(
      false,
      undefined,
      true,
      "DRIVER",
    );
    await handle({
      update_id: 1,
      message: { ...message(), text: `/start invite_${deepLink}` },
    });
    expect(commands.some((command) => command.action === "claim")).toBe(false);
    expect(
      commands.some((command) => command.action === "fleet-invitation"),
    ).toBe(false);
    const screen = sent.at(-1);
    const markup = screen?.markup;
    if (!screen || !markup || !("inline_keyboard" in markup))
      throw new Error("Expected invitation confirmation");
    const button = markup.inline_keyboard
      .flat()
      .find((item) => item.text === "Принять приглашение");
    if (!button || !("callback_data" in button))
      throw new Error("Expected confirmation button");
    const callback = {
      id: "invite",
      from: user,
      message: { ...message(), message_id: screen.id },
      data: button.callback_data,
    };
    await handle({ update_id: 2, callback_query: callback });
    await handle({ update_id: 3, callback_query: callback });
    expect(
      commands.filter((command) => command.action === "fleet-invitation"),
    ).toEqual([
      {
        action: "fleet-invitation",
        actor,
        input: { action: "invitation-accept", token: deepLink },
      },
    ]);
  });

  it("does not accept an invitation for a dispatcher", async () => {
    const { handle, commands } = fixture(false, undefined, true, "DISPATCHER");
    await handle({
      update_id: 1,
      message: { ...message(), text: `/start invite_${deepLink}` },
    });
    expect(
      commands.some((command) => command.action === "fleet-invitation"),
    ).toBe(false);
  });

  it("edits one profile field and returns to the settings menu", async () => {
    const { handle, sent, commands, telegram } = fixture(
      false,
      undefined,
      true,
      "DRIVER",
    );
    await handle({
      update_id: 1,
      message: { ...message(), text: "/start" },
    });
    let updateId = 2;
    async function click(label: string) {
      const screen = sent.at(-1);
      const markup = screen?.markup;
      if (!screen || !markup || !("inline_keyboard" in markup))
        throw new Error("Expected menu");
      const button = markup.inline_keyboard
        .flat()
        .find((b) => b.text === label);
      if (!button || !("callback_data" in button))
        throw new Error("Expected callback");
      await handle({
        update_id: updateId++,
        callback_query: {
          id: "settings",
          from: user,
          message: { ...message(), message_id: screen.id },
          data: button.callback_data,
        },
      });
    }
    await click("⚙️ Настройки");
    await click("Имя");
    const prompt = sent.at(-1);
    if (!prompt) throw new Error("Expected input");
    await handle({
      update_id: updateId++,
      message: {
        ...message(),
        text: "Updated",
        reply_to_message: { message_id: prompt.id },
      },
    });
    expect(commands.filter((c) => c.action === "profile-update")).toEqual([
      { action: "profile-update", actor, input: { firstName: "Updated" } },
    ]);
    expect(telegram.deleteMessages).toHaveBeenLastCalledWith(actor.chatId, [
      sent[0]?.id,
      prompt.id,
    ]);
    expect(telegram.sendMessage).toHaveBeenLastCalledWith(
      actor.chatId,
      expect.stringContaining("Изменения сохранены"),
      expect.anything(),
      false,
    );
    expect(sent.at(-1)?.id).toBeGreaterThan(prompt.id);
  });

  it("binds approval to the live actor and message and returns only a code", async () => {
    const { handle, commands, sent, telegram } = fixture();
    await handle({
      update_id: 1,
      message: { ...message(), text: `/start ${deepLink}` },
    });
    expect(commands[0]).toMatchObject({ action: "claim", actor, deepLink });
    const prompt = sent[0];
    const markup = prompt?.markup;
    if (!prompt || !markup || !("inline_keyboard" in markup))
      throw new Error("Expected approval prompt");
    const button = markup.inline_keyboard[0]?.[0];
    if (!button || !("callback_data" in button))
      throw new Error("Expected approval callback");
    const click = {
      id: "callback",
      from: user,
      message: { ...message(), message_id: prompt.id },
      data: button.callback_data,
    };
    await handle({
      update_id: 2,
      callback_query: { ...click, from: { ...user, id: 654321 } },
    });
    await handle({
      update_id: 3,
      callback_query: {
        ...click,
        message: { ...click.message, message_id: 999 },
      },
    });
    expect(commands).toHaveLength(1);
    await handle({ update_id: 4, callback_query: click });
    await handle({ update_id: 5, callback_query: click });
    expect(commands).toHaveLength(2);
    expect(commands[1]).toEqual({ action: "approve", actor, requestId });
    const returned = sent[1]?.markup;
    if (!returned || !("inline_keyboard" in returned))
      throw new Error("Expected return button");
    expect(returned.inline_keyboard).toEqual([
      [{ text: expect.any(String), copy_text: { text: proof } }],
    ]);
    expect(telegram.sendMessage).toHaveBeenLastCalledWith(
      actor.chatId,
      expect.stringContaining(proof),
      returned,
    );
  });

  it("ignores groups, forwarded updates, stale messages and foreign senders", async () => {
    const { handle, commands } = fixture();
    const start = { ...message(), text: `/start ${deepLink}` };
    for (const [index, invalid] of [
      { ...start, chat: { id: user.id, type: "group" } },
      { ...start, forward_origin: { type: "user" } },
      { ...start, from: { ...user, id: 654321 } },
      { ...start, date: start.date - 600 },
    ].entries()) {
      await handle({ update_id: index + 1, message: invalid });
    }
    expect(commands).toHaveLength(0);
  });

  it("does not accept an approval callback after a process restart", async () => {
    const { handle, commands, telegram } = fixture();
    await handle({
      update_id: 1,
      callback_query: {
        id: "callback",
        from: user,
        message: message(),
        data: "old-callback",
      },
    });
    expect(commands).toHaveLength(0);
    expect(telegram.answerCallback).toHaveBeenCalledWith(
      "callback",
      expect.stringContaining("Кнопка устарела"),
    );
  });

  it("uses Russian for chat commands when the draft started on the English website", async () => {
    const draft: Draft = {
      id: requestId,
      channel: "bot",
      locale: "en",
      revision: 3,
      expiresAt: new Date(Date.now() + 300000).toISOString(),
      firstName: "Synthetic",
      lastName: "Driver",
      role: "DRIVER",
      birthDate: null,
      companyName: null,
      regionIds: [],
      username: null,
    };
    const { handle, commands, telegram, sent } = fixture(false, draft);
    await handle({
      update_id: 1,
      message: { ...message(), text: "/start" },
    });
    expect(telegram.sendMessage).toHaveBeenLastCalledWith(
      actor.chatId,
      "Введите дату рождения в формате ГГГГ-ММ-ДД.",
      { force_reply: true, selective: false },
    );
    const prompt = sent.at(-1);
    if (!prompt) throw new Error("Expected date prompt");
    await handle({
      update_id: 2,
      message: { ...message(), text: "/web" },
    });
    expect(telegram.sendMessage).toHaveBeenLastCalledWith(
      actor.chatId,
      expect.stringContaining("Чтобы продолжить на сайте"),
      {
        inline_keyboard: [
          [{ text: "Открыть Orvano", url: "https://movaro.test/signup" }],
        ],
      },
    );
    await handle({
      update_id: 3,
      message: {
        ...message(),
        text: "1990-01-01",
        reply_to_message: { message_id: prompt.id },
      },
    });
    expect(commands.map((command) => command.action)).toEqual([
      "draft-find",
      "draft-find",
    ]);
    await handle({
      update_id: 4,
      message: { ...message(), text: "/cancel" },
    });
    expect(commands.at(-1)).toEqual({
      action: "draft-cancel",
      actor,
      draftId: draft.id,
      revision: draft.revision,
    });
    expect(telegram.sendMessage).toHaveBeenLastCalledWith(
      actor.chatId,
      "Регистрация отменена.",
    );
  });

  it("returns from text entry without accepting the abandoned reply", async () => {
    const draft: Draft = {
      id: requestId,
      channel: "bot",
      locale: "ru",
      revision: 3,
      expiresAt: new Date(Date.now() + 300000).toISOString(),
      firstName: "Synthetic",
      lastName: "Driver",
      role: "DRIVER",
      birthDate: null,
      companyName: null,
      regionIds: [],
      username: null,
    };
    const { handle, commands, sent, telegram } = fixture(false, draft);
    await handle({
      update_id: 1,
      message: { ...message(), text: "/start" },
    });
    const screen = sent[0];
    const reply = sent[1];
    const markup = screen?.markup;
    if (!screen || !reply || !markup || !("inline_keyboard" in markup))
      throw new Error("Expected registration navigation");
    const back = markup.inline_keyboard.flat()[0];
    if (!back || !("callback_data" in back))
      throw new Error("Expected back button");
    expect(back.text).toBe("⬅️ Назад");
    await handle({
      update_id: 2,
      callback_query: {
        id: "back",
        from: user,
        message: { ...message(), message_id: screen.id },
        data: back.callback_data,
      },
    });
    expect(telegram.editScreen).toHaveBeenLastCalledWith(
      actor.chatId,
      screen.id,
      expect.stringContaining("Данные сохраняются автоматически"),
      expect.objectContaining({
        inline_keyboard: expect.arrayContaining([
          [expect.objectContaining({ text: "✓ Имя" })],
          [expect.objectContaining({ text: "○ Дата рождения" })],
        ]),
      }),
      false,
    );
    expect(telegram.deleteMessages).toHaveBeenCalledWith(actor.chatId, [
      reply.id,
    ]);
    await handle({
      update_id: 3,
      message: {
        ...message(),
        text: "1990-01-01",
        reply_to_message: { message_id: reply.id },
      },
    });
    expect(commands.map((command) => command.action)).toEqual([
      "draft-find",
      "draft-read",
    ]);
  });

  it("persists multiple company regions and rejects stale buttons", async () => {
    const draft: Draft = {
      id: requestId,
      channel: "bot",
      locale: "en",
      revision: 3,
      expiresAt: new Date(Date.now() + 300000).toISOString(),
      firstName: "Synthetic",
      lastName: "Owner",
      role: "COMPANY_OWNER",
      birthDate: "1990-01-01",
      companyName: "Test Company",
      regionIds: [],
      username: "synthetic_owner",
    };
    const { handle, commands, sent, telegram } = fixture(false, draft);
    let updateId = 1;
    async function start() {
      await handle({
        update_id: updateId++,
        message: { ...message(), text: "/start" },
      });
    }
    function button(label: string) {
      const prompt = sent.at(-1);
      const markup = prompt?.markup;
      if (!prompt || !markup || !("inline_keyboard" in markup))
        throw new Error("Expected region keyboard");
      const item = markup.inline_keyboard.flat().find((b) => b.text === label);
      if (!item || !("callback_data" in item))
        throw new Error("Expected region callback");
      return {
        id: "region-callback",
        from: user,
        message: { ...message(), message_id: prompt.id },
        data: item.callback_data,
      };
    }
    async function click(label: string) {
      await handle({ update_id: updateId++, callback_query: button(label) });
    }
    await start();
    expect(() => button("Продолжить")).toThrow();
    const first = button("Москва");
    await handle({ update_id: updateId++, callback_query: first });
    await handle({ update_id: updateId++, callback_query: first });
    expect(
      commands.filter((command) => command.action === "draft-update"),
    ).toHaveLength(1);
    expect(button("✓ Москва")).toBeDefined();
    await click("Поиск региона");
    const search = sent.at(-1);
    if (!search) throw new Error("Expected search prompt");
    await handle({
      update_id: updateId++,
      message: {
        ...message(),
        text: "Рязан",
        reply_to_message: { message_id: search.id },
      },
    });
    expect(sent.at(-1)?.id).toBeGreaterThan(search.id);
    expect(telegram.deleteMessages).toHaveBeenLastCalledWith(actor.chatId, [
      sent[0]?.id,
      search.id,
    ]);
    await click("Рязанская область");
    expect(commands.at(-1)).toMatchObject({
      action: "draft-update",
      mutation: { revision: 4, regionIds },
    });
    await click("Все регионы");
    expect(button("✓ Москва")).toBeDefined();
    expect(button("✓ Рязанская область")).toBeDefined();
    await click("Продолжить");
    expect(telegram.editScreen).toHaveBeenLastCalledWith(
      actor.chatId,
      expect.any(Number),
      expect.stringContaining("Регионы выполнения работ: 2"),
      expect.anything(),
      false,
    );
    await start();
    await click("Регионы выполнения работ");
    await click("✓ Москва");
    expect(commands.at(-1)).toMatchObject({
      action: "draft-update",
      mutation: { revision: 5, regionIds: [regionIds[1]] },
    });
    await click("Продолжить");
    await click("Создать аккаунт");
    expect(
      commands.filter((command) => command.action === "draft-complete"),
    ).toEqual([
      { action: "draft-complete", actor, draftId: draft.id, revision: 6 },
    ]);
    expect(telegram.sendMessage).toHaveBeenLastCalledWith(
      actor.chatId,
      expect.stringContaining("Аккаунт создан"),
      expect.anything(),
      true,
    );
  });

  it("reports an uncertain failure without repeating the mutation", async () => {
    const { handle, commands, sent, telegram } = fixture(true);
    await handle({
      update_id: 1,
      message: { ...message(), text: `/start ${deepLink}` },
    });
    const prompt = sent[0];
    const markup = prompt?.markup;
    if (!prompt || !markup || !("inline_keyboard" in markup))
      throw new Error("Expected approval prompt");
    const button = markup.inline_keyboard[0]?.[0];
    if (!button || !("callback_data" in button))
      throw new Error("Expected approval callback");
    const click = {
      id: "callback",
      from: user,
      message: { ...message(), message_id: prompt.id },
      data: button.callback_data,
    };
    await expect(
      handle({ update_id: 2, callback_query: click }),
    ).rejects.toThrow("Synthetic internal failure");
    await handle({ update_id: 3, callback_query: click });
    const approvals = commands.filter(
      (command) => command.action === "approve",
    );
    expect(approvals).toHaveLength(1);
    expect(telegram.sendMessage).toHaveBeenLastCalledWith(
      actor.chatId,
      "Request failed. Try /start.",
    );
  });
});
