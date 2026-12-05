import type { TelegramBotCommand } from "@freight/auth/telegram-bot-internal";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import type { BotConfig } from "./config.js";
import { messages } from "./messages.js";
import { createOrderFlow } from "./order-flow.js";

const id = "00000000-0000-4000-8000-000000000001";
const config: BotConfig = {
  NODE_ENV: "test",
  TELEGRAM_BOT_TOKEN: "123456:synthetic-token-for-tests",
  AUTH_TELEGRAM_BOT_INTERNAL_SECRET: "a".repeat(64),
  TELEGRAM_BOT_API_ORIGIN: "http://127.0.0.1:4000",
  AUTH_WEB_ORIGIN: "https://orvano.test",
};
const actor = { chatType: "private" as const, chatId: "123", userId: "123" };
function fixture(
  role: "COMPANY_OWNER" | "DISPATCHER",
  locale: "ru" | "en",
  fail = false,
) {
  const source = role === "COMPANY_OWNER" ? "COMPANY" : "MARKETPLACE";
  const calls: TelegramBotCommand[] = [];
  let choices: { label: string; run: () => Promise<void> }[] = [];
  let reply: ((value: string) => Promise<void>) | undefined;
  let screen = "";
  const flow = createOrderFlow(
    config,
    {
      async send<T>(command: TelegramBotCommand, schema: z.ZodType<T>) {
        calls.push(command);
        if (command.action === "order-regions")
          return schema.parse({
            items: [{ id, name: "Region", countryCode: "RU" }],
            hasMore: false,
          });
        if (command.action !== "order-command")
          throw new Error("unexpected command");
        expect(command.source).toBe(source);
        switch (command.input.action) {
          case "list":
            return schema.parse({
              outcome: "found",
              items: [],
              hasMore: false,
            });
          case "categories":
            return schema.parse({
              outcome: "found",
              items: [
                { id, nameRu: "Экскаватор", nameEn: "Excavator", active: true },
              ],
              hasMore: false,
            });
          case "quote":
            return schema.parse({
              outcome: "calculated",
              lineTotalsRub: ["1600.00", "500.00"],
              totalRub: "2100.00",
            });
          case "create-draft":
            return schema.parse({
              outcome: "resolved",
              id,
              source,
              status: "DRAFT",
              revision: 0,
            });
          case "save":
            if (fail) throw new Error("transport failure");
            return schema.parse({
              outcome: "saved",
              id,
              status: command.input.input.submit ? "SUBMITTED" : "DRAFT",
              revision: 1,
              plannedTotalRub: "2100.00",
            });
          default:
            throw new Error("unexpected order command");
        }
      },
    },
    {
      async buttons(_actor, text, actions) {
        screen = text;
        choices = actions;
        reply = undefined;
      },
      async askText(_actor, text, _back, run) {
        screen = text;
        choices = [];
        reply = run;
      },
      async say() {},
    },
  );
  return {
    calls,
    screen: () => screen,
    async click(label: string) {
      const choice = choices.find((c) => c.label === label);
      if (!choice) throw new Error(`Missing choice: ${label}`);
      await choice.run();
    },
    async type(value: string) {
      if (!reply) throw new Error("No text prompt");
      await reply(value);
    },
    start: () =>
      flow.menu({
        actor,
        role,
        locale,
        timeZone: "Europe/Moscow",
        back: async () => {},
      }),
  };
}

describe("order bot flow", () => {
  it.each([
    { role: "COMPANY_OWNER", locale: "ru", submit: true },
    { role: "DISPATCHER", locale: "en", submit: false },
    { role: "COMPANY_OWNER", locale: "en", submit: true, fail: true },
  ] as const)(
    "previews without mutations, then saves only on confirmation: $role $locale $fail",
    async ({ role, locale, submit, ...options }) => {
      const fail = "fail" in options && options.fail;
      const f = fixture(role, locale, fail);
      const m = messages[locale];
      const category = locale === "ru" ? "Экскаватор" : "Excavator";
      await f.start();
      await f.click(m.orderNew);
      await f.click("Region");
      await f.type("Test site");
      await f.click(m.orderShared);
      await f.type("2030-01-15 08:00");
      await f.click(category);
      await f.click(m.orderUnits.HOUR);
      await f.type("2\n100");
      await f.click(m.orderAdd);
      await f.click(category);
      await f.click(m.orderUnits.FIXED);
      await f.type("1\n500");
      await f.click(m.orderReview);
      expect(f.screen()).toContain("2100.00 RUB");
      expect(
        f.calls
          .filter((c) => c.action === "order-command")
          .map((c) => c.input.action),
      ).toEqual(["list", "categories", "categories", "quote"]);
      await f.click(submit ? m.orderSubmit : m.orderSaveDraft);
      expect(f.calls.slice(-2)).toMatchObject([
        { action: "order-command", input: { action: "create-draft" } },
        {
          action: "order-command",
          input: {
            action: "save",
            input: {
              id,
              revision: 0,
              submit,
              source: role === "COMPANY_OWNER" ? "COMPANY" : "MARKETPLACE",
              address: "Test site",
              sharedSchedule: true,
              lines: [
                { quantity: 2, tariff: { unit: "HOUR", rateRub: "100" } },
                { quantity: 1, tariff: { unit: "FIXED", rateRub: "500" } },
              ],
            },
          },
        },
      ]);
      expect(f.screen()).toBe(
        fail
          ? m.orderRecovery
          : submit
            ? m.orderSubmitSuccess
            : m.orderDraftSuccess,
      );
    },
  );
});
