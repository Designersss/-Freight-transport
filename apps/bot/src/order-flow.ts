import { randomUUID } from "node:crypto";
import {
  geographySearchOutput,
  orderCategoriesOutput,
  orderDraftCreatedOutput,
  orderListOutput,
  orderQuoteOutput,
  orderSavedOutput,
  orderSaveInput,
} from "@freight/auth/contracts";
import {
  TELEGRAM_ORDER_MAX_POSITIONS,
  type TelegramBotCommand,
  telegramOrderReadOutput,
} from "@freight/auth/telegram-bot-internal";
import type { z } from "zod";
import type { BotConfig } from "./config.js";
import type { BotInternalApi } from "./internal-api.js";
import { messages } from "./messages.js";
import {
  botOrderUnits,
  type OrderPeriod,
  type OrderPosition,
  type OrderUnit,
  parseOrderPeriod,
  parseOrderPosition,
} from "./order-entry.js";
import type { Locale, Role } from "./results.js";
import type { InlineMarkup } from "./telegram.js";

type Actor = TelegramBotCommand["actor"];
type Choice = { label: string; run: () => Promise<void> };
type Back = () => Promise<void>;
type OrderRole = Extract<Role, "COMPANY_OWNER" | "DISPATCHER">;
type Region = { id: string; name: string };
type Category = z.infer<typeof orderCategoriesOutput>["items"][number];
type Entry = { name: string; position: OrderPosition };
type Draft = {
  region: Region;
  address: string;
  sharedSchedule: boolean;
  period: OrderPeriod | null;
  lines: Entry[];
};
type Context = {
  actor: Actor;
  locale: Locale;
  role: OrderRole;
  timeZone: string;
  back: Back;
};
type UI = {
  buttons(
    actor: Actor,
    text: string,
    choices: Choice[],
    links?: InlineMarkup["inline_keyboard"],
  ): Promise<unknown>;
  askText(
    actor: Actor,
    text: string,
    back: Back,
    run: (text: string) => Promise<void>,
    locale: Locale,
    title: string,
  ): Promise<void>;
  say(actor: Actor, text: string): Promise<unknown>;
};

const compact = (value: string, limit = 100) =>
  Array.from(value.replace(/\s+/gu, " ")).slice(0, limit).join("");
const unitLabel = (locale: Locale, unit: OrderUnit) =>
  messages[locale].orderUnits[unit];
const categoryName = (locale: Locale, category: Category) =>
  locale === "ru" ? category.nameRu : category.nameEn;
const statusLabel = (locale: Locale, status: "DRAFT" | "SUBMITTED") =>
  status === "DRAFT"
    ? messages[locale].orderDraft
    : messages[locale].orderSubmitted;
const orderSource = (ctx: Context) =>
  ctx.role === "COMPANY_OWNER"
    ? ("COMPANY" as const)
    : ("MARKETPLACE" as const);
const title = (ctx: Context) =>
  ctx.role === "COMPANY_OWNER"
    ? messages[ctx.locale].ordersMenu
    : messages[ctx.locale].requestsMenu;
const displayDate = (locale: Locale, instant: string, timeZone: string) =>
  new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-GB", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone,
  }).format(new Date(instant));
const periodText = (locale: Locale, period: OrderPeriod) =>
  `${displayDate(locale, period.startAt, period.timeZone)} — ${displayDate(locale, period.endAt, period.timeZone)} (${period.timeZone})`;

export function createOrderFlow(
  config: BotConfig,
  api: BotInternalApi,
  ui: UI,
) {
  const webLink = (path: string) => new URL(path, config.AUTH_WEB_ORIGIN).href;
  const backChoice = (ctx: Context, back: Back): Choice => ({
    label: messages[ctx.locale].back,
    run: back,
  });
  const webButton = (ctx: Context, path: string) => [
    [{ text: messages[ctx.locale].orderWeb, url: webLink(path) }],
  ];
  const showError = async (ctx: Context, back: Back) => {
    await ui.buttons(
      ctx.actor,
      messages[ctx.locale].orderFailed,
      [backChoice(ctx, back)],
      webButton(ctx, "/orders"),
    );
  };
  const pageChoices = (
    ctx: Context,
    offset: number,
    hasMore: boolean,
    move: (offset: number) => Promise<void>,
  ): Choice[] => {
    const m = messages[ctx.locale];
    return [
      ...(offset > 0
        ? [{ label: m.previousRegions, run: () => move(offset - 10) }]
        : []),
      ...(hasMore && offset < 10000
        ? [{ label: m.nextRegions, run: () => move(offset + 10) }]
        : []),
    ];
  };

  async function details(ctx: Context, id: string, back: Back) {
    const m = messages[ctx.locale];
    const result = await api.send(
      {
        action: "order-command",
        actor: ctx.actor,
        source: orderSource(ctx),
        input: { action: "read", id },
      },
      telegramOrderReadOutput.nullable(),
    );
    if (!result || result.order.id !== id) return showError(ctx, back);
    const order = result.order;
    await ui.buttons(
      ctx.actor,
      [
        title(ctx),
        statusLabel(ctx.locale, order.status),
        order.region?.name ?? m.orderUnspecified,
        compact(order.address ?? m.orderUnspecified, 250),
        `${m.orderPlan}: ${order.plannedTotalRub ?? "—"} RUB`,
        `${m.orderPositions}: ${order.lineCount}`,
        ...order.lines
          .slice(0, TELEGRAM_ORDER_MAX_POSITIONS)
          .map(
            (line) =>
              `${compact(categoryName(ctx.locale, line.category), 60)} × ${line.quantity} · ${unitLabel(ctx.locale, line.unit)} · ${line.plannedTotalRub} RUB\n${periodText(ctx.locale, line)}`,
          ),
        ...(order.lineCount > TELEGRAM_ORDER_MAX_POSITIONS
          ? [m.orderMoreWeb]
          : []),
      ].join("\n\n"),
      [backChoice(ctx, back)],
      webButton(
        ctx,
        `/orders/${encodeURIComponent(id)}${order.status === "DRAFT" && !order.archivedAt ? "/edit" : ""}`,
      ),
    );
  }

  async function menu(
    ctx: Context,
    archived = false,
    offset = 0,
  ): Promise<void> {
    const m = messages[ctx.locale];
    const page = await api.send(
      {
        action: "order-command",
        actor: ctx.actor,
        source: orderSource(ctx),
        input: { action: "list", offset, archived },
      },
      orderListOutput.nullable(),
    );
    if (!page) return showError(ctx, ctx.back);
    const refresh = () => menu(ctx, archived, offset);
    const choices: Choice[] = page.items.map((order) => ({
      label: `${statusLabel(ctx.locale, order.status)} · ${compact(order.address ?? order.region?.name ?? order.id.slice(0, 8), 45)}`,
      run: () => details(ctx, order.id, refresh),
    }));
    choices.push(
      ...pageChoices(ctx, offset, page.hasMore, (next) =>
        menu(ctx, archived, next),
      ),
    );
    if (!archived)
      choices.push({ label: m.orderNew, run: () => regions(ctx, refresh) });
    choices.push(
      {
        label: archived ? m.orderActive : m.orderArchive,
        run: () => menu(ctx, !archived),
      },
      backChoice(ctx, ctx.back),
    );
    await ui.buttons(
      ctx.actor,
      [
        title(ctx),
        archived ? m.orderArchive : m.orderActive,
        ...(page.items.length ? [] : [m.fleetEmpty]),
      ].join("\n\n"),
      choices,
      webButton(ctx, archived ? "/orders?archived=true" : "/orders"),
    );
  }

  async function regions(
    ctx: Context,
    back: Back,
    query = "",
    offset = 0,
  ): Promise<void> {
    const m = messages[ctx.locale];
    const page = await api.send(
      { action: "order-regions", actor: ctx.actor, query, offset },
      geographySearchOutput.nullable(),
    );
    if (!page) return showError(ctx, back);
    const refresh = () => regions(ctx, back, query, offset);
    const choices: Choice[] = page.items
      .filter((item) => "countryCode" in item)
      .map((region) => ({
        label: compact(region.name, 60),
        run: () => address(ctx, region, refresh, back),
      }));
    choices.push(
      ...pageChoices(ctx, offset, page.hasMore, (next) =>
        regions(ctx, back, query, next),
      ),
      {
        label: m.orderSearchRegion,
        run: () =>
          ui.askText(
            ctx.actor,
            m.orderSearchRegion,
            refresh,
            async (text) => {
              const value = text.trim();
              if (value.length > 100 || value.includes("\0")) {
                await ui.say(ctx.actor, m.invalid);
                return refresh();
              }
              await regions(ctx, back, value);
            },
            ctx.locale,
            title(ctx),
          ),
      },
      backChoice(ctx, back),
    );
    await ui.buttons(
      ctx.actor,
      `${m.orderRegion}\n\n${page.items.length ? "" : m.fleetEmpty}`,
      choices,
    );
  }

  async function address(
    ctx: Context,
    region: Region,
    back: Back,
    cancel: Back,
  ): Promise<void> {
    const m = messages[ctx.locale];
    await ui.askText(
      ctx.actor,
      m.orderAddress,
      back,
      async (text) => {
        const value = text.trim();
        if (!value || value.length > 500 || /\p{Cc}/u.test(value)) {
          await ui.say(ctx.actor, m.invalid);
          return address(ctx, region, back, cancel);
        }
        await schedule(
          ctx,
          {
            region,
            address: value,
            sharedSchedule: true,
            period: null,
            lines: [],
          },
          () => address(ctx, region, back, cancel),
          cancel,
        );
      },
      ctx.locale,
      title(ctx),
    );
  }

  async function schedule(
    ctx: Context,
    draft: Draft,
    back: Back,
    cancel: Back,
  ) {
    const m = messages[ctx.locale];
    const refresh = () => schedule(ctx, draft, back, cancel);
    await ui.buttons(ctx.actor, m.orderSchedule, [
      {
        label: m.orderShared,
        run: () =>
          askPeriod(ctx, refresh, (period) =>
            categories(
              ctx,
              { ...draft, period, sharedSchedule: true },
              refresh,
              cancel,
            ),
          ),
      },
      {
        label: m.orderSeparate,
        run: () =>
          categories(
            ctx,
            { ...draft, period: null, sharedSchedule: false },
            refresh,
            cancel,
          ),
      },
      backChoice(ctx, back),
    ]);
  }

  async function askPeriod(
    ctx: Context,
    back: Back,
    next: (period: OrderPeriod) => Promise<void>,
  ): Promise<void> {
    const m = messages[ctx.locale];
    await ui.askText(
      ctx.actor,
      `${ctx.timeZone}\n\n${m.orderPeriod}`,
      back,
      async (text) => {
        const period = parseOrderPeriod(text, ctx.timeZone);
        if (!period) {
          await ui.say(ctx.actor, m.invalid);
          return askPeriod(ctx, back, next);
        }
        await next(period);
      },
      ctx.locale,
      title(ctx),
    );
  }

  async function categories(
    ctx: Context,
    draft: Draft,
    back: Back,
    cancel: Back,
    offset = 0,
  ): Promise<void> {
    const m = messages[ctx.locale];
    const page = await api.send(
      {
        action: "order-command",
        actor: ctx.actor,
        source: orderSource(ctx),
        input: { action: "categories", regionId: draft.region.id, offset },
      },
      orderCategoriesOutput.nullable(),
    );
    if (!page) return showError(ctx, back);
    const refresh = () => categories(ctx, draft, back, cancel, offset);
    const choices: Choice[] = page.items
      .filter((item) => item.active)
      .map((item) => ({
        label: compact(categoryName(ctx.locale, item), 60),
        run: () =>
          draft.period
            ? tariffs(ctx, draft, item, draft.period, refresh, cancel)
            : askPeriod(ctx, refresh, (period) =>
                tariffs(ctx, draft, item, period, refresh, cancel),
              ),
      }));
    choices.push(
      ...pageChoices(ctx, offset, page.hasMore, (next) =>
        categories(ctx, draft, back, cancel, next),
      ),
      backChoice(ctx, back),
    );
    await ui.buttons(
      ctx.actor,
      `${m.orderCategory}\n\n${page.items.length ? "" : m.fleetEmpty}`,
      choices,
    );
  }

  async function tariffs(
    ctx: Context,
    draft: Draft,
    category: Category,
    period: OrderPeriod,
    back: Back,
    cancel: Back,
  ): Promise<void> {
    const m = messages[ctx.locale];
    const refresh = () => tariffs(ctx, draft, category, period, back, cancel);
    await ui.buttons(
      ctx.actor,
      `${m.orderTariff}\n\n${compact(categoryName(ctx.locale, category))}`,
      [
        ...botOrderUnits.map((unit) => ({
          label: unitLabel(ctx.locale, unit),
          run: () =>
            position(ctx, draft, category, period, unit, refresh, cancel),
        })),
        backChoice(ctx, back),
      ],
    );
  }

  async function position(
    ctx: Context,
    draft: Draft,
    category: Category,
    period: OrderPeriod,
    unit: OrderUnit,
    back: Back,
    cancel: Back,
  ): Promise<void> {
    const m = messages[ctx.locale];
    await ui.askText(
      ctx.actor,
      [
        m.orderPosition,
        unit === "SHIFT"
          ? m.orderShiftInput
          : unit === "TRIP"
            ? m.orderTripInput
            : "",
      ]
        .filter(Boolean)
        .join("\n"),
      back,
      async (text) => {
        const value = parseOrderPosition(category.id, period, unit, text);
        if (!value) {
          await ui.say(ctx.actor, m.invalid);
          return position(ctx, draft, category, period, unit, back, cancel);
        }
        await lineMenu(
          ctx,
          {
            ...draft,
            lines: [
              ...draft.lines,
              { name: categoryName(ctx.locale, category), position: value },
            ],
          },
          cancel,
        );
      },
      ctx.locale,
      title(ctx),
    );
  }

  const lineText = (ctx: Context, entry: Entry) => {
    const tariff = entry.position.tariff;
    const m = messages[ctx.locale];
    const terms =
      tariff.unit === "SHIFT"
        ? ` · ${tariff.shiftMinutes ?? 480} ${m.orderMinutes}`
        : tariff.unit === "TRIP"
          ? ` · ${tariff.tripsPerUnit} ${m.orderTrips}`
          : "";
    return `${compact(entry.name, 60)} × ${entry.position.quantity} · ${unitLabel(ctx.locale, tariff.unit)} · ${tariff.rateRub} RUB${terms}\n${periodText(ctx.locale, entry.position.period)}`;
  };
  async function lineMenu(
    ctx: Context,
    draft: Draft,
    cancel: Back,
  ): Promise<void> {
    const m = messages[ctx.locale];
    const refresh = () => lineMenu(ctx, draft, cancel);
    const choices: Choice[] = [];
    if (draft.lines.length < TELEGRAM_ORDER_MAX_POSITIONS)
      choices.push({
        label: m.orderAdd,
        run: () => categories(ctx, draft, refresh, cancel),
      });
    if (draft.lines.length) {
      choices.push(
        {
          label: m.orderRemove,
          run: () =>
            lineMenu(
              ctx,
              { ...draft, lines: draft.lines.slice(0, -1) },
              cancel,
            ),
        },
        { label: m.orderReview, run: () => review(ctx, draft, cancel) },
      );
    }
    choices.push(backChoice(ctx, cancel));
    await ui.buttons(
      ctx.actor,
      [
        m.orderPositions,
        ...draft.lines.map((entry) => lineText(ctx, entry)),
      ].join("\n\n"),
      choices,
    );
  }

  async function review(
    ctx: Context,
    draft: Draft,
    cancel: Back,
  ): Promise<void> {
    const m = messages[ctx.locale];
    const back = () => lineMenu(ctx, draft, cancel);
    const lines = draft.lines.map((entry) => entry.position);
    const requestId = randomUUID();
    const base = {
      id: requestId,
      revision: 0,
      submit: false,
      source: orderSource(ctx),
      regionId: draft.region.id,
      address: draft.address,
      sharedSchedule: draft.sharedSchedule,
      lines,
    };
    const checked = orderSaveInput.safeParse(base);
    if (!checked.success) return showError(ctx, back);
    const quote = await api.send(
      {
        action: "order-command",
        actor: ctx.actor,
        source: orderSource(ctx),
        input: {
          action: "quote",
          input: { sharedSchedule: draft.sharedSchedule, lines },
        },
      },
      orderQuoteOutput.nullable(),
    );
    if (!quote || quote.lineTotalsRub.length !== lines.length)
      return showError(ctx, back);
    const save = async (submit: boolean) => {
      const created = await api
        .send(
          {
            action: "order-command",
            actor: ctx.actor,
            source: orderSource(ctx),
            input: { action: "create-draft", requestId },
          },
          orderDraftCreatedOutput.nullable(),
        )
        .catch(() => null);
      if (!created || created.source !== checked.data.source) {
        await ui.buttons(
          ctx.actor,
          m.orderRecovery,
          [backChoice(ctx, cancel)],
          webButton(ctx, "/orders"),
        );
        return;
      }
      if (created.status !== "DRAFT" || created.revision !== 0)
        return details(ctx, created.id, cancel);
      const saved = await api
        .send(
          {
            action: "order-command",
            actor: ctx.actor,
            source: orderSource(ctx),
            input: {
              action: "save",
              input: {
                ...checked.data,
                id: created.id,
                revision: created.revision,
                submit,
              },
            },
          },
          orderSavedOutput.nullable(),
        )
        .catch(() => null);
      if (
        !saved ||
        saved.id !== created.id ||
        saved.revision !== created.revision + 1 ||
        saved.status !== (submit ? "SUBMITTED" : "DRAFT")
      ) {
        await ui.buttons(
          ctx.actor,
          m.orderRecovery,
          [backChoice(ctx, cancel)],
          webButton(ctx, `/orders/${encodeURIComponent(created.id)}`),
        );
        return;
      }
      await ui.buttons(
        ctx.actor,
        submit ? m.orderSubmitSuccess : m.orderDraftSuccess,
        [backChoice(ctx, cancel)],
        webButton(
          ctx,
          `/orders/${encodeURIComponent(saved.id)}${submit ? "" : "/edit"}`,
        ),
      );
    };
    await ui.buttons(
      ctx.actor,
      [
        m.orderReview,
        draft.region.name,
        draft.address,
        ...draft.lines.map(
          (entry, index) =>
            `${lineText(ctx, entry)}\n${quote.lineTotalsRub[index]} RUB`,
        ),
        `${m.orderPlan}: ${quote.totalRub} RUB`,
        m.orderSubmitHint,
      ].join("\n\n"),
      [
        { label: m.orderSaveDraft, run: () => save(false) },
        { label: m.orderSubmit, run: () => save(true) },
        backChoice(ctx, back),
      ],
    );
  }

  return { menu };
}
