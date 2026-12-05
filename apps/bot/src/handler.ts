import { randomBytes, randomUUID } from "node:crypto";
import {
  birthDateInput,
  companyNameInput,
  type equipmentCategoryOutput,
  equipmentCategoryPage,
  type FleetCommand,
  fleetCalendarListOutput,
  fleetCommandInput,
  fleetDriverListOutput,
  fleetEquipmentListOutput,
  fleetInvitationJoinedOutput,
  fleetInvitationListOutput,
  fleetMaintenanceListOutput,
  fleetMaintenanceReadOutput,
  fleetMyCompaniesOutput,
  fleetUnavailabilityCreatedOutput,
  geographySearchOutput,
  profileSettingsInput,
  publicProfile,
  timeZoneInput,
  usernameInput,
} from "@freight/auth/contracts";
import {
  type TelegramFleetCard,
  type TelegramFleetList,
  type TelegramFleetMutation,
  telegramDriverCardOutput,
  telegramEquipmentCardOutput,
  telegramFleetSavedOutput,
  telegramInvitationOutput,
} from "@freight/auth/telegram-bot-internal";
import { z } from "zod";
import {
  type CalendarEvent,
  type CalendarPeriod,
  type CalendarScope,
  calendarRange,
  parseDowntimeMessage,
} from "./calendar.js";
import type { BotConfig } from "./config.js";
import type { BotInternalApi } from "./internal-api.js";
import {
  type MaintenanceKind,
  type MaintenanceMode,
  maintenanceSaved,
  parseMaintenanceMessage,
  parseMaintenancePeriod,
} from "./maintenance.js";
import { messages, roleLabel } from "./messages.js";
import { createOrderFlow } from "./order-flow.js";
import {
  accountStateResult,
  type Claim,
  cabinetResult,
  claimResult,
  completionResult,
  type Draft,
  draftIdResult,
  draftResult,
  type Locale,
  proofResult,
  type Role,
  usernameChangeResult,
  usernameResult,
} from "./results.js";
import {
  type InlineMarkup,
  privateCallback,
  privateMessage,
  type TelegramTransport,
  type TelegramUpdate,
} from "./telegram.js";

type Actor = { chatType: "private"; chatId: string; userId: string };
type Field =
  | "firstName"
  | "lastName"
  | "birthDate"
  | "companyName"
  | "username";
type Choice = { label: string; run: () => Promise<void> };
type PrivateMessage = NonNullable<ReturnType<typeof privateMessage>>;
type ButtonPrompt = {
  kind: "buttons";
  messageId: number;
  banner: boolean;
  choices: Map<string, Choice>;
};
type Prompt =
  | ButtonPrompt
  | {
      kind: "text";
      messageId: number;
      navigation: ButtonPrompt;
      run: (text: string) => Promise<void>;
    }
  | {
      kind: "contact";
      since: number;
      messageIds: number[];
      run: (message: PrivateMessage) => Promise<void>;
    };
type LivePrompt = Prompt & { expiresAt: number };
type EditTarget = { messageId: number; banner: boolean };

const roles: Role[] = ["COMPANY_OWNER", "DISPATCHER", "DRIVER"];
const ttl = 5 * 60_000;
const maxPrompts = 1000;
const regionsPerPage = 8;
type Region = { id: string; name: string };
type FleetCategory = z.infer<typeof equipmentCategoryOutput>;
type EquipmentFields = {
  brand: string;
  model: string;
  registrationNumber: string;
};

export function createBotHandler(
  config: BotConfig,
  api: BotInternalApi,
  telegram: TelegramTransport,
) {
  const prompts = new Map<string, LivePrompt>();
  // Only a validated, single-use callback can supply an edit target.
  // pollTelegram awaits each update before dispatching the next.
  const editTargets = new Map<string, EditTarget>();
  const say = (actor: Actor, text: string) =>
    telegram.sendMessage(actor.chatId, text);
  // Only retire bot messages whose IDs were recorded for this private actor.
  // Cleanup is cosmetic: a failed deletion must not repeat a mutation.
  const retire = (actor: Actor, ...messageIds: number[]) =>
    telegram.deleteMessages(actor.chatId, messageIds).catch(() => undefined);
  const remember = (actor: Actor, prompt: Prompt) => {
    const now = Date.now();
    for (const [key, value] of prompts) {
      if (value.expiresAt <= now) prompts.delete(key);
    }
    prompts.delete(actor.userId);
    if (prompts.size >= maxPrompts) {
      const oldest = prompts.keys().next().value;
      if (oldest !== undefined) prompts.delete(oldest);
    }
    prompts.set(actor.userId, { ...prompt, expiresAt: now + ttl });
  };

  async function buttons(
    actor: Actor,
    text: string,
    choices: Choice[],
    links: InlineMarkup["inline_keyboard"] = [],
    branded = false,
  ) {
    const entries = choices.map((choice) => ({
      choice,
      key: randomBytes(18).toString("base64url"),
    }));
    const markup: InlineMarkup = {
      inline_keyboard: [
        ...entries.map(({ key, choice }) => [
          { text: choice.label, callback_data: key },
        ]),
        ...links,
      ],
    };
    const target = editTargets.get(actor.userId);
    const banner = (branded || target?.banner === true) && text.length <= 1024;
    const messageId =
      target?.banner === banner &&
      (await telegram.editScreen(
        actor.chatId,
        target.messageId,
        text,
        markup,
        banner,
      ))
        ? target.messageId
        : await telegram.sendMessage(actor.chatId, text, markup, banner);
    if (target && target.messageId !== messageId)
      await retire(actor, target.messageId);
    const prompt: ButtonPrompt = {
      kind: "buttons",
      messageId,
      banner,
      choices: new Map(entries.map(({ key, choice }) => [key, choice])),
    };
    remember(actor, prompt);
    return prompt;
  }

  async function askText(
    actor: Actor,
    text: string,
    back: () => Promise<void>,
    run: (text: string) => Promise<void>,
    locale: Locale = "ru",
    title = messages[locale].registrationTitle,
  ) {
    const m = messages[locale];
    const navigation = await buttons(actor, title, [
      { label: m.back, run: back },
    ]);
    const messageId = await telegram.sendMessage(actor.chatId, text, {
      force_reply: true,
      selective: false,
    });
    remember(actor, { kind: "text", messageId, navigation, run });
  }

  const orders = createOrderFlow(config, api, { buttons, askText, say });

  async function askContact(
    actor: Actor,
    locale: Locale,
    run: (message: PrivateMessage) => Promise<void>,
  ) {
    const m = messages[locale];
    const since = Math.floor(Date.now() / 1000);
    const messageId = await telegram.sendMessage(actor.chatId, m.share, {
      keyboard: [[{ text: m.contact, request_contact: true }]],
      resize_keyboard: true,
      one_time_keyboard: true,
    });
    const target = editTargets.get(actor.userId);
    remember(actor, {
      kind: "contact",
      since,
      messageIds: target ? [target.messageId, messageId] : [messageId],
      run,
    });
  }

  const find = (actor: Actor) =>
    api.send({ action: "draft-find", actor }, draftResult);
  const read = (actor: Actor, draftId: string) =>
    api.send({ action: "draft-read", actor, draftId }, draftResult);

  async function resume(actor: Actor, locale: Locale) {
    const draft = await find(actor);
    if (draft) await showDraft(actor, draft);
    else await welcome(actor, locale);
  }

  async function edit(actor: Actor, draft: Draft, field: Field, value: string) {
    const updated = await api.send(
      {
        action: "draft-update",
        actor,
        draftId: draft.id,
        mutation: { action: "edit", revision: draft.revision, [field]: value },
      },
      draftResult,
    );
    if (updated) await showDraft(actor, updated);
    else {
      await say(actor, messages[draft.locale].invalid);
      await resume(actor, draft.locale);
    }
  }

  async function fieldPrompt(actor: Actor, draft: Draft, field: Field) {
    await askText(
      actor,
      messages[draft.locale][field],
      () => registrationMenu(actor, draft.id),
      async (value) => {
        const schema =
          field === "birthDate"
            ? birthDateInput
            : field === "username"
              ? usernameInput
              : field === "companyName"
                ? companyNameInput
                : profileSettingsInput.shape.firstName;
        const parsed = schema.safeParse(value.trim());
        if (!parsed.success) {
          await say(actor, messages[draft.locale].invalid);
          await fieldPrompt(actor, draft, field);
          return;
        }
        await edit(actor, draft, field, parsed.data);
      },
    );
  }

  async function rolePrompt(actor: Actor, draft: Draft) {
    await buttons(
      actor,
      `${messages[draft.locale].registrationTitle}\n\n${messages[draft.locale].role}`,
      [
        ...roles.map((role) => ({
          label: roleLabel(draft.locale, role),
          run: async () => {
            const updated = await api.send(
              {
                action: "draft-update",
                actor,
                draftId: draft.id,
                mutation: { action: "edit", revision: draft.revision, role },
              },
              draftResult,
            );
            if (updated) await showDraft(actor, updated);
            else await resume(actor, draft.locale);
          },
        })),
        {
          label: messages[draft.locale].back,
          run: () => registrationMenu(actor, draft.id),
        },
      ],
    );
  }

  async function readRegions(actor: Actor, draft: Draft) {
    const regions: Region[] = [];
    let offset = 0;
    for (;;) {
      const result = await api.send(
        {
          action: "draft-search-regions",
          actor,
          draftId: draft.id,
          query: "",
          offset,
        },
        geographySearchOutput.nullable(),
      );
      if (!result) return null;
      for (const item of result.items) {
        if (!("countryCode" in item) || item.countryCode !== "RU")
          throw new Error("Invalid region");
        regions.push({ id: item.id, name: item.name });
      }
      if (!result.hasMore) return regions;
      offset += result.items.length;
      if (result.items.length === 0 || offset > 10000)
        throw new Error("Invalid region page");
    }
  }

  async function regionPrompt(
    actor: Actor,
    draft: Draft,
    regions: Region[],
    query = "",
    page = 0,
  ): Promise<void> {
    const m = messages.ru;
    const selected = new Set(draft.regionIds);
    const available = new Set(regions.map((region) => region.id));
    const unavailable = draft.regionIds.some((id) => !available.has(id));
    const visible = regions.filter((region) =>
      region.name.toLowerCase().includes(query.toLowerCase()),
    );
    const pages = Math.max(1, Math.ceil(visible.length / regionsPerPage));
    const currentPage = Math.min(page, pages - 1);

    async function save(regionIds: string[]) {
      const updated = await api.send(
        {
          action: "draft-update",
          actor,
          draftId: draft.id,
          mutation: { action: "edit", revision: draft.revision, regionIds },
        },
        draftResult,
      );
      if (updated) {
        await regionPrompt(actor, updated, regions, query, currentPage);
      } else {
        await say(actor, m.invalid);
        await resume(actor, "ru");
      }
    }

    const choices: Choice[] = visible
      .slice(currentPage * regionsPerPage, (currentPage + 1) * regionsPerPage)
      .filter(
        (region) =>
          !unavailable && (selected.has(region.id) || selected.size < 200),
      )
      .map((region) => ({
        label: selected.has(region.id) ? `✓ ${region.name}` : region.name,
        run: () =>
          save(
            selected.has(region.id)
              ? draft.regionIds.filter((id) => id !== region.id)
              : [...draft.regionIds, region.id],
          ),
      }));
    if (currentPage > 0) {
      choices.push({
        label: m.previousRegions,
        run: () => regionPrompt(actor, draft, regions, query, currentPage - 1),
      });
    }
    if (currentPage + 1 < pages) {
      choices.push({
        label: m.nextRegions,
        run: () => regionPrompt(actor, draft, regions, query, currentPage + 1),
      });
    }
    if (unavailable) {
      choices.push({
        label: m.clearUnavailableRegions,
        run: () => save(draft.regionIds.filter((id) => available.has(id))),
      });
    }
    choices.push({
      label: m.searchRegions,
      run: () =>
        askText(
          actor,
          m.regionQuery,
          () => regionPrompt(actor, draft, regions, query, currentPage),
          async (text) => {
            const value = text.trim();
            if (value.length > 100) {
              await say(actor, m.invalid);
              await regionPrompt(actor, draft, regions, query, currentPage);
              return;
            }
            await regionPrompt(actor, draft, regions, value);
          },
        ),
    });
    if (query) {
      choices.push({
        label: m.allRegions,
        run: () => regionPrompt(actor, draft, regions),
      });
    }
    if (selected.size > 0 && !unavailable) {
      choices.push({
        label: m.confirmRegions,
        run: () => resume(actor, "ru"),
      });
    }
    choices.push({
      label: m.back,
      run: () => registrationMenu(actor, draft.id),
    });
    await buttons(
      actor,
      [
        m.registrationTitle,
        "",
        m.regions,
        `${m.selectedRegions} ${selected.size}`,
        `${currentPage + 1}/${pages}`,
        ...(unavailable ? [m.unavailableRegions] : []),
        ...(visible.length === 0 ? [m.noRegions] : []),
      ].join("\n"),
      choices,
    );
  }

  async function complete(actor: Actor, draft: Draft) {
    const m = messages[draft.locale];
    const result = await api.send(
      {
        action: "draft-complete",
        actor,
        draftId: draft.id,
        revision: draft.revision,
      },
      completionResult,
    );
    if (result === "created") {
      await cabinet(actor, draft.locale, "home", m.created);
    } else if (result === "username-taken") {
      await say(actor, m.usernameTaken);
      const current = await read(actor, draft.id);
      if (current) await fieldPrompt(actor, current, "username");
    } else {
      await say(actor, m.conflict);
      await resume(actor, draft.locale);
    }
  }

  async function cancel(actor: Actor, draft: Draft) {
    const cancelled = await api.send(
      {
        action: "draft-cancel",
        actor,
        draftId: draft.id,
        revision: draft.revision,
      },
      z.boolean(),
    );
    await say(actor, messages.ru[cancelled ? "cancelled" : "unavailable"]);
  }

  async function registrationMenu(
    actor: Actor,
    draftId: string,
  ): Promise<void> {
    const current = await read(actor, draftId);
    if (current?.channel !== "bot") return resume(actor, "ru");
    const draft: Draft = { ...current, locale: "ru" };
    const m = messages.ru;
    const fields: { field: Field; label: string }[] = [
      { field: "firstName", label: m.editFirstName },
      { field: "lastName", label: m.editLastName },
      { field: "birthDate", label: m.editBirthDate },
      ...(draft.role === "COMPANY_OWNER"
        ? [{ field: "companyName" as const, label: m.editCompanyName }]
        : []),
      { field: "username", label: m.editUsername },
    ];
    const done = (value: string | null) => (value ? "✓" : "○");
    const choices: Choice[] = [
      { label: m.confirmRegions, run: () => resume(actor, "ru") },
      ...fields.map(({ field, label }) => ({
        label: `${done(draft[field])} ${label}`,
        run: () => fieldPrompt(actor, draft, field),
      })),
      {
        label: `${done(draft.role)} ${m.editRole}`,
        run: () => rolePrompt(actor, draft),
      },
    ];
    if (draft.role === "COMPANY_OWNER") {
      choices.push({
        label: `${draft.regionIds.length ? "✓" : "○"} ${m.editRegions}`,
        run: async () => {
          const regions = await readRegions(actor, draft);
          if (regions) await regionPrompt(actor, draft, regions);
          else await resume(actor, "ru");
        },
      });
    }
    await buttons(
      actor,
      `${m.registrationTitle}\n\n${m.registrationProgress}`,
      choices,
      [
        [
          {
            text: m.website,
            url: new URL("/signup", config.AUTH_WEB_ORIGIN).href,
          },
        ],
      ],
    );
  }

  async function showDraft(actor: Actor, source: Draft): Promise<void> {
    const draft: Draft = { ...source, locale: "ru" };
    const m = messages[draft.locale];
    if (draft.channel === "web") {
      await buttons(actor, m.webActive, [
        {
          label: m.switch,
          run: async () => {
            const updated = await api.send(
              {
                action: "draft-update",
                actor,
                draftId: draft.id,
                mutation: {
                  action: "switch",
                  revision: draft.revision,
                  channel: "bot",
                },
              },
              draftResult,
            );
            if (updated) await showDraft(actor, updated);
            else await resume(actor, draft.locale);
          },
        },
      ]);
      return;
    }
    if (!draft.firstName) return fieldPrompt(actor, draft, "firstName");
    if (!draft.lastName) return fieldPrompt(actor, draft, "lastName");
    if (!draft.role) return rolePrompt(actor, draft);
    if (!draft.birthDate) return fieldPrompt(actor, draft, "birthDate");
    if (draft.role === "COMPANY_OWNER" && !draft.companyName)
      return fieldPrompt(actor, draft, "companyName");
    let regions: Region[] = [];
    if (draft.role === "COMPANY_OWNER") {
      const active = await readRegions(actor, draft);
      if (!active) {
        await say(actor, m.unavailable);
        return;
      }
      regions = active;
      const available = new Set(regions.map((region) => region.id));
      if (
        draft.regionIds.length === 0 ||
        draft.regionIds.some((id) => !available.has(id))
      ) {
        return regionPrompt(actor, draft, regions);
      }
    }
    if (!draft.username) {
      const username = await api.send(
        { action: "draft-suggest-username", actor, draftId: draft.id },
        usernameResult,
      );
      if (username) {
        const updated = await api.send(
          {
            action: "draft-update",
            actor,
            draftId: draft.id,
            mutation: {
              action: "edit",
              revision: draft.revision,
              username,
            },
          },
          draftResult,
        );
        if (updated) return showDraft(actor, updated);
      }
      return fieldPrompt(actor, draft, "username");
    }
    const fields: { field: Field; label: string }[] = [
      { field: "firstName", label: m.editFirstName },
      { field: "lastName", label: m.editLastName },
      { field: "birthDate", label: m.editBirthDate },
      ...(draft.role === "COMPANY_OWNER"
        ? [{ field: "companyName" as const, label: m.editCompanyName }]
        : []),
      { field: "username", label: m.editUsername },
    ];
    const summary = [
      m.registrationTitle,
      "",
      m.summary,
      ...fields.map(({ field, label }) => `${label}: ${draft[field] ?? ""}`),
      `${m.editRole}: ${roleLabel(draft.locale, draft.role)}`,
      ...(draft.role === "COMPANY_OWNER"
        ? [
            `${m.editRegions}: ${draft.regionIds.length}`,
            ...regions
              .filter((region) => draft.regionIds.includes(region.id))
              .slice(0, 5)
              .map((region) => region.name),
            ...(draft.regionIds.length > 5 ? ["…"] : []),
          ]
        : []),
    ].join("\n");
    await buttons(actor, summary, [
      { label: m.complete, run: () => complete(actor, draft) },
      ...fields.map(({ field, label }) => ({
        label,
        run: () => fieldPrompt(actor, draft, field),
      })),
      ...(draft.role === "COMPANY_OWNER"
        ? [
            {
              label: m.editRegions,
              run: () => regionPrompt(actor, draft, regions),
            },
          ]
        : []),
      { label: m.editRole, run: () => rolePrompt(actor, draft) },
      { label: m.back, run: () => registrationMenu(actor, draft.id) },
      { label: m.cancel, run: () => cancel(actor, draft) },
    ]);
  }

  function contactFrom(message: PrivateMessage) {
    const contact = message.message.contact;
    if (!contact || contact.user_id !== message.user.id) return null;
    return {
      userId: message.actor.userId,
      phoneNumber: contact.phone_number,
      forwarded: false as const,
    };
  }

  function namesFrom(message: PrivateMessage) {
    return {
      firstName: message.user.first_name,
      ...(message.user.last_name ? { lastName: message.user.last_name } : {}),
    };
  }

  async function register(actor: Actor, locale: Locale) {
    const state = await api.send(
      { action: "account-state", actor },
      accountStateResult,
    );
    if (state !== "unregistered") {
      await accountNotice(actor, locale, state);
      return;
    }
    const existing = await find(actor);
    if (existing) return showDraft(actor, existing);
    await askContact(actor, locale, async (message) => {
      const contact = contactFrom(message);
      if (!contact) {
        await say(actor, messages[locale].invalidContact);
        return register(actor, locale);
      }
      const id = await api.send(
        {
          action: "draft-begin-bot",
          actor,
          contact,
          names: namesFrom(message),
        },
        draftIdResult,
      );
      await telegram.sendMessage(actor.chatId, messages[locale].contactClosed, {
        remove_keyboard: true,
      });
      const draft = id ? await read(actor, id) : await find(actor);
      if (draft) await showDraft(actor, draft);
      else await say(actor, messages[locale].unavailable);
    });
  }

  async function about(actor: Actor, locale: Locale) {
    const m = messages[locale];
    await buttons(
      actor,
      `${m.aboutText}\n\nGeoNames: https://www.geonames.org/\nCC BY 4.0: https://creativecommons.org/licenses/by/4.0/`,
      [{ label: m.back, run: () => resume(actor, locale) }],
    );
  }

  const readCabinet = (actor: Actor) =>
    api.send({ action: "cabinet-read", actor }, cabinetResult);

  async function editAccount(
    actor: Actor,
    locale: Locale,
    field: "firstName" | "lastName" | "birthDate" | "username" | "timeZone",
  ): Promise<void> {
    const m = messages[locale];
    if (!(await readCabinet(actor)))
      return accountNotice(actor, locale, "unavailable");
    await askText(
      actor,
      m[field],
      () => cabinet(actor, locale, "settings"),
      async (value) => {
        const schema =
          field === "username"
            ? usernameInput
            : field === "timeZone"
              ? timeZoneInput
              : profileSettingsInput.shape[field];
        const parsed = schema.safeParse(value.trim());
        if (!parsed.success) {
          await say(actor, m.invalid);
          await editAccount(actor, locale, field);
          return;
        }
        if (field === "username") {
          const result = await api.send(
            {
              action: "username-change",
              actor,
              input: { username: parsed.data },
            },
            usernameChangeResult,
          );
          if ("code" in result) {
            if (result.code === "USERNAME_TAKEN") {
              await say(actor, m.usernameTaken);
              await editAccount(actor, locale, field);
              return;
            }
            if (result.code === "USERNAME_CHANGE_COOLDOWN") {
              await say(actor, m.usernameCooldown);
              await cabinet(actor, locale, "settings");
              return;
            }
            return accountNotice(actor, locale, "unavailable");
          }
        } else {
          const result = await api.send(
            {
              action: "profile-update",
              actor,
              input: { [field]: parsed.data },
            },
            publicProfile.nullable(),
          );
          if (!result) return accountNotice(actor, locale, "unavailable");
        }
        await cabinet(actor, locale, "settings", m.settingsSaved);
      },
      locale,
      m.settingsTitle,
    );
  }

  const compact = (value: string, limit = 100) =>
    Array.from(value.replace(/\s+/gu, " ")).slice(0, limit).join("");

  const equipmentName = (item: EquipmentFields) =>
    `${item.registrationNumber} · ${item.brand} ${item.model}`;

  const driverName = (driver: {
    firstName: string;
    lastName: string;
    user: { username: string | null };
  }) =>
    [
      driver.user.username ? `@${driver.user.username}` : "",
      `${driver.firstName} ${driver.lastName}`,
    ]
      .filter(Boolean)
      .join(" · ");

  function calendarEventText(
    event: CalendarEvent,
    locale: Locale,
    timeZone: string,
  ) {
    const m = messages[locale];
    const labels = {
      BOOKING: m.calendarBooking,
      UNAVAILABILITY: m.calendarDowntime,
      DRIVER_BOOKING: m.calendarAssigned,
      DRIVER_BUSY: m.calendarBusy,
      MY_BOOKING: m.calendarWork,
    };
    const name =
      "equipment" in event
        ? equipmentName(event.equipment)
        : "driver" in event
          ? `${event.driver.firstName} ${event.driver.lastName}`
          : event.companyName;
    const format = new Intl.DateTimeFormat(
      locale === "ru" ? "ru-RU" : "en-GB",
      {
        dateStyle: "short",
        timeStyle: "short",
        timeZone,
      },
    );
    return [
      "maintenanceId" in event && event.maintenanceId
        ? m.maintenanceMenu
        : labels[event.kind],
      compact(name),
      `${format.format(new Date(event.startAt))} — ${format.format(new Date(event.endAt))}`,
      timeZone,
      ...("reason" in event && event.reason
        ? [compact(event.reason, 200)]
        : []),
    ].join("\n");
  }

  async function calendarEventDetails(
    actor: Actor,
    locale: Locale,
    event: CalendarEvent,
    timeZone: string,
    back: () => Promise<void>,
  ) {
    const m = messages[locale];
    const actions: Choice[] = [];
    if ("maintenanceId" in event && event.maintenanceId) {
      const workId = event.maintenanceId;
      actions.push({
        label: m.maintenanceMenu,
        run: () =>
          maintenanceDetails(actor, locale, event.equipmentId, workId, back),
      });
    }
    if (
      event.kind === "UNAVAILABILITY" &&
      !event.maintenanceId &&
      Date.parse(event.endAt) > Date.now()
    ) {
      const current = await api.send(
        {
          action: "fleet-card",
          actor,
          input: {
            action: "equipment-read",
            equipmentId: event.equipmentId,
            offset: 0,
          },
        },
        telegramEquipmentCardOutput.nullable(),
      );
      if (current?.equipment.companyStatus === "ACTIVE") {
        actions.push({
          label: m.calendarRelease,
          run: () =>
            buttons(
              actor,
              `${m.calendarReleaseConfirm}\n\n${calendarEventText(event, locale, timeZone)}`,
              [
                {
                  label: m.fleetConfirm,
                  run: async () => {
                    const result = await api.send(
                      {
                        action: "fleet-calendar",
                        actor,
                        input: {
                          action: "unavailability-release",
                          equipmentId: event.equipmentId,
                          id: event.id,
                        },
                      },
                      z
                        .strictObject({ outcome: z.literal("saved") })
                        .nullable(),
                    );
                    await say(actor, result ? m.fleetSaved : m.calendarFailed);
                    await back();
                  },
                },
                { label: m.back, run: back },
              ],
            ).then(() => undefined),
        });
      }
    }
    await buttons(actor, calendarEventText(event, locale, timeZone), [
      ...actions,
      { label: m.back, run: back },
    ]);
  }

  async function calendarScreen(
    actor: Actor,
    locale: Locale,
    scope: CalendarScope,
    back: () => Promise<void>,
    period: CalendarPeriod = "week",
    date: string | undefined = undefined,
    offset = 0,
  ): Promise<void> {
    const m = messages[locale];
    const account = await readCabinet(actor);
    if (!account) return accountNotice(actor, locale, "unavailable");
    const { timeZone } = account;
    const range = calendarRange(period, timeZone, date);
    const page = await api.send(
      {
        action: "fleet-calendar",
        actor,
        input: {
          action: "calendar-list",
          scope,
          startAt: range.startAt,
          endAt: range.endAt,
          offset,
        },
      },
      fleetCalendarListOutput.nullable(),
    );
    const refresh = () =>
      calendarScreen(actor, locale, scope, back, period, range.date, offset);
    const title =
      scope.view === "equipment"
        ? m.equipmentMenu
        : scope.view === "drivers"
          ? m.driversMenu
          : m.calendarMenu;
    const format = new Intl.DateTimeFormat(
      locale === "ru" ? "ru-RU" : "en-GB",
      { dateStyle: "medium", timeZone },
    );
    const text = [
      `Orvano · ${m.calendarMenu} · ${title}`,
      `${format.format(new Date(range.startAt))} — ${format.format(new Date(Date.parse(range.endAt) - 1))}`,
      `${m.calendarZone} ${timeZone}`,
      "",
      !page
        ? m.calendarFailed
        : page.items.length
          ? m.fleetChoose
          : m.fleetEmpty,
    ].join("\n");
    const choices: Choice[] = (page?.items ?? []).map((event) => ({
      label: compact(calendarEventText(event, locale, timeZone), 90),
      run: async () => {
        const currentAccount = await readCabinet(actor);
        if (currentAccount?.timeZone !== timeZone) {
          await refresh();
          return;
        }
        const latest = await api.send(
          {
            action: "fleet-calendar",
            actor,
            input: {
              action: "calendar-list",
              scope,
              startAt: range.startAt,
              endAt: range.endAt,
              offset,
            },
          },
          fleetCalendarListOutput.nullable(),
        );
        const current = latest?.items.find(
          (item) => JSON.stringify(item) === JSON.stringify(event),
        );
        if (!current) {
          await say(actor, m.calendarFailed);
          await refresh();
          return;
        }
        await calendarEventDetails(actor, locale, current, timeZone, refresh);
      },
    }));
    if (page && offset > 0)
      choices.push({
        label: m.previousRegions,
        run: () =>
          calendarScreen(
            actor,
            locale,
            scope,
            back,
            period,
            range.date,
            offset - 10,
          ),
      });
    if (page?.hasMore && offset < 10000)
      choices.push({
        label: m.nextRegions,
        run: () =>
          calendarScreen(
            actor,
            locale,
            scope,
            back,
            period,
            range.date,
            offset + 10,
          ),
      });
    const periods = [
      ["day", m.calendarDay],
      ["week", m.calendarWeek],
      ["month", m.calendarMonth],
    ] as const;
    for (const [value, label] of periods) {
      choices.push({
        label: period === value ? `✓ ${label}` : label,
        run: () =>
          calendarScreen(actor, locale, scope, back, value, range.date),
      });
    }
    choices.push(
      {
        label: m.calendarPrevious,
        run: () =>
          calendarScreen(actor, locale, scope, back, period, range.previous),
      },
      {
        label: m.calendarToday,
        run: () => calendarScreen(actor, locale, scope, back, period),
      },
      {
        label: m.calendarNext,
        run: () =>
          calendarScreen(actor, locale, scope, back, period, range.next),
      },
      { label: m.back, run: back },
    );
    const url = new URL("/calendar", config.AUTH_WEB_ORIGIN);
    url.searchParams.set("date", range.date);
    url.searchParams.set("period", period);
    await buttons(actor, text, choices, [[{ text: m.website, url: url.href }]]);
  }

  async function calendarMenu(actor: Actor, locale: Locale) {
    const m = messages[locale];
    const back = () => cabinet(actor, locale);
    const menu = () => calendarMenu(actor, locale);
    await buttons(actor, `Orvano · ${m.calendarMenu}`, [
      {
        label: m.equipmentMenu,
        run: () => calendarScreen(actor, locale, { view: "equipment" }, menu),
      },
      {
        label: m.driversMenu,
        run: () => calendarScreen(actor, locale, { view: "drivers" }, menu),
      },
      { label: m.back, run: back },
    ]);
  }

  async function createCalendarDowntime(
    actor: Actor,
    locale: Locale,
    equipmentId: string,
    name: string,
    back: () => Promise<void>,
  ) {
    const m = messages[locale];
    const account = await readCabinet(actor);
    if (!account) return accountNotice(actor, locale, "unavailable");
    const { timeZone } = account;
    await askText(
      actor,
      `${m.calendarZone} ${timeZone}\n\n${m.calendarInput}`,
      back,
      async (value) => {
        const input = parseDowntimeMessage(equipmentId, value, timeZone);
        if (!input) {
          await say(actor, m.invalid);
          await createCalendarDowntime(actor, locale, equipmentId, name, back);
          return;
        }
        await buttons(
          actor,
          [
            m.calendarCreateConfirm,
            compact(name),
            input.startAt.slice(0, 16).replace("T", " "),
            input.endAt.slice(0, 16).replace("T", " "),
            input.timeZone,
            ...(input.reason ? [compact(input.reason, 200)] : []),
          ].join("\n"),
          [
            {
              label: m.fleetConfirm,
              run: async () => {
                const result = await api.send(
                  { action: "fleet-calendar", actor, input },
                  fleetUnavailabilityCreatedOutput.nullable(),
                );
                await say(actor, result ? m.fleetSaved : m.calendarFailed);
                await back();
              },
            },
            { label: m.back, run: back },
          ],
        );
      },
      locale,
      m.calendarCreate,
    );
  }

  async function confirmFleetMutation(
    actor: Actor,
    locale: Locale,
    input: TelegramFleetMutation,
    description: string,
    back: () => Promise<void>,
  ) {
    const m = messages[locale];
    await buttons(actor, description, [
      {
        label: m.fleetConfirm,
        run: async () => {
          const result = await api.send(
            { action: "fleet-mutation", actor, input },
            telegramFleetSavedOutput.nullable(),
          );
          await say(actor, result ? m.fleetSaved : m.fleetSaveFailed);
          await back();
        },
      },
      { label: m.back, run: back },
    ]);
  }

  async function chooseFleetEquipment(
    actor: Actor,
    locale: Locale,
    driverUserId: string,
    driverLabel: string,
    assignedIds: string[],
    back: () => Promise<void>,
    offset = 0,
  ): Promise<void> {
    const m = messages[locale];
    const page = await api.send(
      {
        action: "fleet-list",
        actor,
        input: { action: "equipment-list", archived: false, offset },
      },
      fleetEquipmentListOutput.nullable(),
    );
    const choices: Choice[] = [];
    if (page?.companyStatus === "ACTIVE") {
      const items = page.items;
      for (const item of items) {
        if (
          item.status !== "ACTIVE" ||
          !item.category.active ||
          assignedIds.includes(item.id)
        )
          continue;
        const name = equipmentName(item);
        choices.push({
          label: compact(name, 60),
          run: () =>
            confirmFleetMutation(
              actor,
              locale,
              { action: "driver-assign", driverUserId, equipmentId: item.id },
              `${m.fleetAssignConfirm}\n\n${driverLabel}\n${name}`,
              back,
            ),
        });
      }
      if (offset > 0) {
        choices.push({
          label: m.previousRegions,
          run: () =>
            chooseFleetEquipment(
              actor,
              locale,
              driverUserId,
              driverLabel,
              assignedIds,
              back,
              offset - 10,
            ),
        });
      }
      if (page.hasMore && offset < 10000) {
        choices.push({
          label: m.nextRegions,
          run: () =>
            chooseFleetEquipment(
              actor,
              locale,
              driverUserId,
              driverLabel,
              assignedIds,
              back,
              offset + 10,
            ),
        });
      }
    }
    choices.push({ label: m.back, run: back });
    await buttons(actor, m.fleetChooseEquipment, choices);
  }

  async function chooseFleetDriver(
    actor: Actor,
    locale: Locale,
    equipmentId: string,
    equipmentLabel: string,
    assignedIds: string[],
    back: () => Promise<void>,
    offset = 0,
  ): Promise<void> {
    const m = messages[locale];
    const page = await api.send(
      {
        action: "fleet-list",
        actor,
        input: { action: "driver-list", ended: false, offset },
      },
      fleetDriverListOutput.nullable(),
    );
    const choices: Choice[] = [];
    if (page?.companyStatus === "ACTIVE") {
      const items = page.items;
      for (const item of items) {
        if (
          item.driver.status !== "ACTIVE" ||
          assignedIds.includes(item.driverUserId)
        )
          continue;
        const name = driverName(item.driver);
        choices.push({
          label: compact(name, 60),
          run: () =>
            confirmFleetMutation(
              actor,
              locale,
              {
                action: "driver-assign",
                driverUserId: item.driverUserId,
                equipmentId,
              },
              `${m.fleetAssignConfirm}\n\n${name}\n${equipmentLabel}`,
              back,
            ),
        });
      }
      if (offset > 0) {
        choices.push({
          label: m.previousRegions,
          run: () =>
            chooseFleetDriver(
              actor,
              locale,
              equipmentId,
              equipmentLabel,
              assignedIds,
              back,
              offset - 10,
            ),
        });
      }
      if (page.hasMore && offset < 10000) {
        choices.push({
          label: m.nextRegions,
          run: () =>
            chooseFleetDriver(
              actor,
              locale,
              equipmentId,
              equipmentLabel,
              assignedIds,
              back,
              offset + 10,
            ),
        });
      }
    }
    choices.push({ label: m.back, run: back });
    await buttons(actor, m.fleetChooseDriver, choices);
  }

  async function chooseFleetCategory(
    actor: Actor,
    locale: Locale,
    select: (category: FleetCategory) => Promise<void>,
    back: () => Promise<void>,
    query = "",
    offset = 0,
  ): Promise<void> {
    const m = messages[locale];
    const page = await api.send(
      { action: "fleet-categories", actor, input: { query, offset } },
      equipmentCategoryPage.nullable(),
    );
    const choices: Choice[] = [];
    if (page) {
      for (const item of page.items) {
        if (item.active) {
          choices.push({
            label: compact(locale === "ru" ? item.nameRu : item.nameEn, 60),
            run: () => select(item),
          });
        }
      }
      if (offset > 0) {
        choices.push({
          label: m.previousRegions,
          run: () =>
            chooseFleetCategory(
              actor,
              locale,
              select,
              back,
              query,
              offset - 10,
            ),
        });
      }
      if (page.hasMore && offset < 10000) {
        choices.push({
          label: m.nextRegions,
          run: () =>
            chooseFleetCategory(
              actor,
              locale,
              select,
              back,
              query,
              offset + 10,
            ),
        });
      }
      choices.push({
        label: m.fleetSearchCategory,
        run: () =>
          askText(
            actor,
            m.fleetSearchCategory,
            () =>
              chooseFleetCategory(actor, locale, select, back, query, offset),
            async (text) => {
              const value = text.trim();
              if (value.length > 100 || value.includes("\0")) {
                await say(actor, m.invalid);
                await chooseFleetCategory(
                  actor,
                  locale,
                  select,
                  back,
                  query,
                  offset,
                );
                return;
              }
              await chooseFleetCategory(actor, locale, select, back, value);
            },
            locale,
            m.fleetCategory,
          ),
      });
      if (query) {
        choices.push({
          label: m.fleetAllCategories,
          run: () => chooseFleetCategory(actor, locale, select, back),
        });
      }
    }
    choices.push({ label: m.back, run: back });
    await buttons(
      actor,
      [
        m.fleetCategory,
        !page
          ? m.unavailable
          : page.items.length === 0
            ? m.fleetEmpty
            : m.fleetChoose,
      ].join("\n\n"),
      choices,
    );
  }

  async function fleetEquipmentForm(
    actor: Actor,
    locale: Locale,
    category: FleetCategory,
    back: () => Promise<void>,
    equipmentId?: string,
    values: EquipmentFields = { brand: "", model: "", registrationNumber: "" },
  ): Promise<void> {
    const m = messages[locale];
    const title = equipmentId ? m.fleetEditEquipment : m.fleetAddEquipment;
    const fields = ["brand", "model", "registrationNumber"] as const;
    const labels = {
      brand: m.fleetBrand,
      model: m.fleetModel,
      registrationNumber: m.fleetNumber,
    };
    const command = fleetCommandInput.safeParse(
      equipmentId
        ? { action: "equipment-update", equipmentId, ...values }
        : { action: "equipment-create", categoryId: category.id, ...values },
    );
    const summary = [
      `${m.fleetCategory}: ${compact(locale === "ru" ? category.nameRu : category.nameEn)}`,
      ...fields.map((field) => `${labels[field]}: ${values[field] || "—"}`),
    ].join("\n");
    const choices: Choice[] = fields.map((field) => ({
      label: labels[field],
      run: () =>
        askText(
          actor,
          labels[field],
          () =>
            fleetEquipmentForm(
              actor,
              locale,
              category,
              back,
              equipmentId,
              values,
            ),
          async (text) => {
            const value = text.trim();
            if (
              !value ||
              value.length > (field === "registrationNumber" ? 40 : 120) ||
              /\p{Cc}/u.test(value)
            ) {
              await say(actor, m.invalid);
              await fleetEquipmentForm(
                actor,
                locale,
                category,
                back,
                equipmentId,
                values,
              );
              return;
            }
            await fleetEquipmentForm(
              actor,
              locale,
              category,
              back,
              equipmentId,
              { ...values, [field]: value },
            );
          },
          locale,
          title,
        ),
    }));
    if (
      command.success &&
      (command.data.action === "equipment-create" ||
        command.data.action === "equipment-update")
    ) {
      const input = command.data;
      choices.push({
        label: m.fleetConfirm,
        run: () =>
          confirmFleetMutation(
            actor,
            locale,
            input,
            `${m.fleetEquipmentSaveConfirm}\n\n${summary}`,
            back,
          ),
      });
    }
    choices.push({ label: m.back, run: back });
    await buttons(actor, `${title}\n\n${summary}`, choices);
  }

  async function enterFleetRate(
    actor: Actor,
    locale: Locale,
    driverUserId: string,
    driverLabel: string,
    categoryId: string,
    categoryName: string,
    current: string | undefined,
    back: () => Promise<void>,
  ): Promise<void> {
    const m = messages[locale];
    await askText(
      actor,
      [
        m.fleetEnterRate,
        driverLabel,
        categoryName,
        current ? `${current} ${m.fleetRateUnit}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
      back,
      async (value) => {
        const parsed = fleetCommandInput.safeParse({
          action: "driver-rate",
          driverUserId,
          categoryId,
          hourlyRate: value.trim().replace(",", "."),
        });
        if (!parsed.success || parsed.data.action !== "driver-rate") {
          await say(actor, m.invalid);
          await enterFleetRate(
            actor,
            locale,
            driverUserId,
            driverLabel,
            categoryId,
            categoryName,
            current,
            back,
          );
          return;
        }
        await confirmFleetMutation(
          actor,
          locale,
          parsed.data,
          `${m.fleetRateConfirm}\n\n${driverLabel}\n${categoryName} · ${parsed.data.hourlyRate} ${m.fleetRateUnit}`,
          back,
        );
      },
      locale,
      m.fleetRates,
    );
  }

  type MaintenanceWork = z.infer<typeof fleetMaintenanceReadOutput>["work"];
  type MaintenanceChange = Extract<
    FleetCommand,
    { action: "maintenance-change" }
  >;

  function maintenanceStatus(work: MaintenanceWork, locale: Locale) {
    const m = messages[locale];
    return work.overdue
      ? m.maintenanceOverdue
      : {
          PLANNED: m.maintenancePlanned,
          IN_PROGRESS: m.maintenanceInProgress,
          COMPLETED: m.maintenanceCompleted,
          CANCELLED: m.maintenanceCancelled,
        }[work.status];
  }

  function maintenanceText(work: MaintenanceWork, locale: Locale) {
    const m = messages[locale];
    const format = new Intl.DateTimeFormat(
      locale === "ru" ? "ru-RU" : "en-GB",
      {
        dateStyle: "short",
        timeStyle: "short",
        timeZone: work.timeZone,
      },
    );
    const instant = (value: string | null) =>
      value ? format.format(new Date(value)) : "—";
    return [
      compact(work.title, 200),
      work.kind === "SERVICE" ? m.maintenanceService : m.maintenanceRepair,
      maintenanceStatus(work, locale),
      work.timeZone,
      ...(work.reservation
        ? [
            `${m.maintenancePlannedPeriod}: ${instant(work.reservation.startAt)} — ${instant(work.reservation.endAt)}`,
          ]
        : []),
      ...(work.actualStartAt || work.actualEndAt
        ? [
            `${m.maintenanceActualPeriod}: ${instant(work.actualStartAt)} — ${instant(work.actualEndAt)}`,
          ]
        : []),
      ...(work.costRub !== null
        ? [`${m.maintenanceCost}: ${work.costRub} ₽`]
        : []),
      ...(work.description ? [compact(work.description, 400)] : []),
      ...(work.cancellationReason
        ? [compact(work.cancellationReason, 200)]
        : []),
    ].join("\n");
  }

  async function confirmMaintenance(
    actor: Actor,
    locale: Locale,
    input: Extract<
      FleetCommand,
      { action: "maintenance-create" | "maintenance-change" }
    >,
    description: string,
    back: () => Promise<void>,
  ) {
    const m = messages[locale];
    await buttons(actor, description, [
      {
        label: m.fleetConfirm,
        run: async () => {
          const result = await api.send(
            { action: "fleet-maintenance", actor, input },
            maintenanceSaved.nullable(),
          );
          await say(actor, result ? m.fleetSaved : m.maintenanceFailed);
          await back();
        },
      },
      { label: m.back, run: back },
    ]);
  }

  async function maintenanceCreate(
    actor: Actor,
    locale: Locale,
    equipmentId: string,
    back: () => Promise<void>,
    kind?: MaintenanceKind,
    mode?: MaintenanceMode,
  ): Promise<void> {
    const m = messages[locale];
    if (!kind) {
      await buttons(actor, m.maintenanceChooseKind, [
        {
          label: m.maintenanceService,
          run: () =>
            maintenanceCreate(actor, locale, equipmentId, back, "SERVICE"),
        },
        {
          label: m.maintenanceRepair,
          run: () =>
            maintenanceCreate(actor, locale, equipmentId, back, "REPAIR"),
        },
        { label: m.back, run: back },
      ]);
      return;
    }
    const chooseKind = () =>
      maintenanceCreate(actor, locale, equipmentId, back);
    if (!mode) {
      await buttons(actor, m.maintenanceChooseMode, [
        {
          label: m.maintenancePlan,
          run: () =>
            maintenanceCreate(
              actor,
              locale,
              equipmentId,
              back,
              kind,
              "planned",
            ),
        },
        {
          label: m.maintenanceHistorical,
          run: () =>
            maintenanceCreate(
              actor,
              locale,
              equipmentId,
              back,
              kind,
              "historical",
            ),
        },
        { label: m.back, run: chooseKind },
      ]);
      return;
    }
    const account = await readCabinet(actor);
    if (account?.role !== "COMPANY_OWNER") {
      await back();
      return;
    }
    const chooseMode = () =>
      maintenanceCreate(actor, locale, equipmentId, back, kind);
    await askText(
      actor,
      `${m.calendarZone} ${account.timeZone}\n\n${m.maintenanceInput}`,
      chooseMode,
      async (value) => {
        const input = parseMaintenanceMessage(
          equipmentId,
          randomUUID(),
          kind,
          mode,
          value,
          account.timeZone,
        );
        if (!input) {
          await say(actor, m.invalid);
          await maintenanceCreate(actor, locale, equipmentId, back, kind, mode);
          return;
        }
        await confirmMaintenance(
          actor,
          locale,
          input,
          [
            m.maintenanceConfirm,
            kind === "SERVICE" ? m.maintenanceService : m.maintenanceRepair,
            mode === "planned" ? m.maintenancePlan : m.maintenanceHistorical,
            input.input.title,
            input.input.startAt,
            input.input.endAt,
            input.input.timeZone,
            ...(input.input.costRub !== undefined
              ? [`${input.input.costRub} ₽`]
              : []),
          ].join("\n"),
          back,
        );
      },
      locale,
      m.maintenanceAdd,
    );
  }

  async function maintenanceDetails(
    actor: Actor,
    locale: Locale,
    equipmentId: string,
    id: string,
    back: () => Promise<void>,
  ): Promise<void> {
    const m = messages[locale];
    const result = await api.send(
      {
        action: "fleet-maintenance",
        actor,
        input: { action: "maintenance-read", equipmentId, id },
      },
      fleetMaintenanceReadOutput.nullable(),
    );
    if (!result) {
      await buttons(actor, m.unavailable, [{ label: m.back, run: back }]);
      return;
    }
    const work = result.work;
    const equipment = await api.send(
      {
        action: "fleet-card",
        actor,
        input: { action: "equipment-read", equipmentId, offset: 0 },
      },
      telegramEquipmentCardOutput.nullable(),
    );
    const refresh = () =>
      maintenanceDetails(actor, locale, equipmentId, id, back);
    const actions: Choice[] = [];
    const change = (mutation: MaintenanceChange["mutation"], label: string) =>
      confirmMaintenance(
        actor,
        locale,
        { action: "maintenance-change", equipmentId, id, mutation },
        `${label}?\n\n${maintenanceText(work, locale)}`,
        refresh,
      );
    if (
      equipment?.equipment.companyStatus === "ACTIVE" &&
      equipment.equipment.status !== "ARCHIVED"
    ) {
      if (work.status === "PLANNED") {
        actions.push({
          label: m.maintenanceStart,
          run: () =>
            change(
              { action: "start", revision: work.revision },
              m.maintenanceStart,
            ),
        });
      }
      if (work.status === "IN_PROGRESS") {
        actions.push({
          label: m.maintenanceComplete,
          run: () =>
            change(
              { action: "complete", revision: work.revision },
              m.maintenanceComplete,
            ),
        });
      }
      if (work.status === "PLANNED" || work.status === "IN_PROGRESS") {
        const fixedStartAt =
          work.status === "IN_PROGRESS" ? work.reservation?.startAt : undefined;
        if (work.reservation) {
          actions.push({
            label: m.maintenanceReschedule,
            run: () =>
              askText(
                actor,
                `${work.timeZone}\n\n${fixedStartAt ? m.maintenanceEndInput : m.maintenancePeriodInput}`,
                refresh,
                async (value) => {
                  const period = parseMaintenancePeriod(
                    equipmentId,
                    value,
                    work.timeZone,
                    fixedStartAt,
                  );
                  if (!period) {
                    await say(actor, m.invalid);
                    await refresh();
                    return;
                  }
                  await confirmMaintenance(
                    actor,
                    locale,
                    {
                      action: "maintenance-change",
                      equipmentId,
                      id,
                      mutation: {
                        action: "reschedule",
                        revision: work.revision,
                        period,
                      },
                    },
                    `${m.maintenanceConfirm}\n\n${compact(work.title)}\n${period.startAt}\n${period.endAt}\n${period.timeZone}`,
                    refresh,
                  );
                },
                locale,
                m.maintenanceReschedule,
              ),
          });
        }
        actions.push({
          label: m.maintenanceCancel,
          run: () =>
            askText(
              actor,
              m.maintenanceCancelReason,
              refresh,
              async (value) => {
                const parsed = fleetCommandInput.safeParse({
                  action: "maintenance-change",
                  equipmentId,
                  id,
                  mutation: {
                    action: "cancel",
                    revision: work.revision,
                    reason: value.trim(),
                  },
                });
                if (
                  !parsed.success ||
                  parsed.data.action !== "maintenance-change"
                ) {
                  await say(actor, m.invalid);
                  await refresh();
                  return;
                }
                await confirmMaintenance(
                  actor,
                  locale,
                  parsed.data,
                  `${m.maintenanceCancel}?\n\n${compact(work.title)}\n${compact(value, 200)}`,
                  refresh,
                );
              },
              locale,
              m.maintenanceCancel,
            ),
        });
      }
    }
    await buttons(
      actor,
      maintenanceText(work, locale),
      [...actions, { label: m.back, run: back }],
      [
        [
          {
            text: m.maintenanceAttachments,
            url: new URL(
              `/documents/maintenance/${id}?equipmentId=${encodeURIComponent(equipmentId)}`,
              config.AUTH_WEB_ORIGIN,
            ).href,
          },
        ],
        [
          {
            text: m.maintenanceWeb,
            url: new URL(
              `/equipment/${equipmentId}/maintenance`,
              config.AUTH_WEB_ORIGIN,
            ).href,
          },
        ],
      ],
    );
  }

  async function maintenanceList(
    actor: Actor,
    locale: Locale,
    equipmentId: string,
    back: () => Promise<void>,
    offset = 0,
  ): Promise<void> {
    const m = messages[locale];
    const page = await api.send(
      {
        action: "fleet-maintenance",
        actor,
        input: { action: "maintenance-list", equipmentId, offset },
      },
      fleetMaintenanceListOutput.nullable(),
    );
    const refresh = () =>
      maintenanceList(actor, locale, equipmentId, back, offset);
    const actions: Choice[] = [];
    if (page) {
      for (const work of page.items) {
        actions.push({
          label: `${compact(work.title, 48)} · ${maintenanceStatus(work, locale)}`,
          run: () =>
            maintenanceDetails(actor, locale, equipmentId, work.id, refresh),
        });
      }
      const equipment = await api.send(
        {
          action: "fleet-card",
          actor,
          input: { action: "equipment-read", equipmentId, offset: 0 },
        },
        telegramEquipmentCardOutput.nullable(),
      );
      if (
        equipment?.equipment.companyStatus === "ACTIVE" &&
        equipment.equipment.status !== "ARCHIVED"
      ) {
        actions.push({
          label: m.maintenanceAdd,
          run: () => maintenanceCreate(actor, locale, equipmentId, refresh),
        });
      }
      if (offset > 0) {
        actions.push({
          label: m.previousRegions,
          run: () =>
            maintenanceList(actor, locale, equipmentId, back, offset - 10),
        });
      }
      if (page.hasMore && offset < 10000) {
        actions.push({
          label: m.nextRegions,
          run: () =>
            maintenanceList(actor, locale, equipmentId, back, offset + 10),
        });
      }
    }
    await buttons(
      actor,
      [
        m.maintenanceMenu,
        "",
        page
          ? page.items.length
            ? m.fleetChoose
            : m.fleetEmpty
          : m.unavailable,
      ].join("\n"),
      [...actions, { label: m.back, run: back }],
      [
        [
          {
            text: m.maintenanceWeb,
            url: new URL(
              `/equipment/${equipmentId}/maintenance`,
              config.AUTH_WEB_ORIGIN,
            ).href,
          },
        ],
      ],
    );
  }

  async function fleetCard(
    actor: Actor,
    locale: Locale,
    input: TelegramFleetCard,
    back: () => Promise<void>,
  ): Promise<void> {
    const m = messages[locale];
    const command = { action: "fleet-card" as const, actor, input };
    const status = {
      ACTIVE: m.equipmentActive,
      MAINTENANCE: m.equipmentMaintenance,
      ARCHIVED: m.equipmentArchived,
    };
    const category = (item: { nameRu: string; nameEn: string }) =>
      compact(locale === "ru" ? item.nameRu : item.nameEn);
    const lines: string[] = [];
    const actions: Choice[] = [];
    const links: InlineMarkup["inline_keyboard"] = [];
    const refresh = () => fleetCard(actor, locale, input, back);
    const offset = input.offset ?? 0;
    let hasMore = false;
    let path: string;
    if (input.action === "equipment-read") {
      path = `/equipment/${input.equipmentId}`;
      const result = await api.send(
        command,
        telegramEquipmentCardOutput.nullable(),
      );
      if (result) {
        const item = result.equipment;
        lines.push(
          `${item.brand} ${item.model}`,
          `${m.fleetCategory}: ${category(item.category)}`,
          `${m.fleetNumber}: ${item.registrationNumber}`,
          status[item.status],
          "",
          m.fleetAssignedDrivers,
          ...item.drivers.items.map(({ driver }) =>
            compact(driverName(driver)),
          ),
        );
        if (!item.drivers.items.length) lines.push(m.fleetEmpty);
        hasMore = item.drivers.hasMore;
        actions.push({
          label: m.calendarMenu,
          run: () =>
            calendarScreen(
              actor,
              locale,
              { view: "equipment", equipmentId: item.id },
              refresh,
            ),
        });
        if (item.companyStatus === "ACTIVE") {
          actions.push({
            label: m.maintenanceMenu,
            run: () => maintenanceList(actor, locale, item.id, refresh),
          });
          links.push([
            {
              text: m.documentsWeb,
              url: new URL(
                `/documents/equipment/${item.id}`,
                config.AUTH_WEB_ORIGIN,
              ).href,
            },
          ]);
        }
        if (item.companyStatus === "BLOCKED") lines.push(m.companyUnavailable);
        if (item.companyStatus === "ACTIVE" && item.status !== "ARCHIVED") {
          actions.push({
            label: m.calendarCreate,
            run: () =>
              createCalendarDowntime(
                actor,
                locale,
                item.id,
                equipmentName(item),
                refresh,
              ),
          });
          actions.push({
            label: m.fleetEditEquipment,
            run: () =>
              fleetEquipmentForm(
                actor,
                locale,
                item.category,
                refresh,
                item.id,
                {
                  brand: item.brand,
                  model: item.model,
                  registrationNumber: item.registrationNumber,
                },
              ),
          });
          if (item.status === "ACTIVE" && item.category.active) {
            actions.push({
              label: m.fleetAssignDriver,
              run: () =>
                chooseFleetDriver(
                  actor,
                  locale,
                  item.id,
                  equipmentName(item),
                  item.drivers.items.map((member) => member.driverUserId),
                  refresh,
                ),
            });
          }
          const targets: ("ACTIVE" | "MAINTENANCE" | "ARCHIVED")[] =
            item.status === "ACTIVE"
              ? ["MAINTENANCE", "ARCHIVED"]
              : item.category.active
                ? ["ACTIVE", "ARCHIVED"]
                : ["ARCHIVED"];
          for (const target of targets) {
            const description =
              target === "ARCHIVED"
                ? m.fleetArchiveConfirm
                : target === "MAINTENANCE"
                  ? m.fleetMaintenanceConfirm
                  : m.fleetActivateConfirm;
            actions.push({
              label:
                target === "ARCHIVED"
                  ? m.fleetArchiveAction
                  : target === "MAINTENANCE"
                    ? m.fleetMaintenanceAction
                    : m.fleetActivateAction,
              run: () =>
                confirmFleetMutation(
                  actor,
                  locale,
                  {
                    action: "equipment-status",
                    equipmentId: item.id,
                    status: target,
                  },
                  `${description}\n\n${equipmentName(item)}`,
                  refresh,
                ),
            });
          }
          for (const member of item.drivers.items) {
            const name = driverName(member.driver);
            actions.push({
              label: `${m.fleetUnassign}: ${compact(name, 45)}`,
              run: () =>
                confirmFleetMutation(
                  actor,
                  locale,
                  {
                    action: "driver-unassign",
                    driverUserId: member.driverUserId,
                    equipmentId: item.id,
                  },
                  `${m.fleetUnassignConfirm}\n\n${name}\n${equipmentName(item)}`,
                  refresh,
                ),
            });
          }
        }
      }
    } else {
      path =
        input.action === "driver-read"
          ? `/drivers/${encodeURIComponent(input.driverUserId)}`
          : `/companies/${input.companyId}`;
      const result = await api.send(
        command,
        telegramDriverCardOutput.nullable(),
      );
      if (result) {
        const card = result.driver;
        lines.push(
          compact(card.company.name),
          compact(`${card.driver.firstName} ${card.driver.lastName}`),
          card.driver.user.username ? `@${card.driver.user.username}` : "—",
          card.endedAt
            ? m.fleetEnded
            : card.driver.status === "ACTIVE"
              ? m.equipmentActive
              : m.accountUnavailable,
          "",
          m.fleetAssignedEquipment,
          ...card.equipment.map((item) => compact(equipmentName(item))),
        );
        if (!card.equipment.length) lines.push(m.fleetEmpty);
        lines.push(
          "",
          m.fleetRates,
          ...card.rates.map(
            ({ category: item, hourlyRate }) =>
              `${category(item)} · ${hourlyRate} ${m.fleetRateUnit}`,
          ),
        );
        if (!card.rates.length) lines.push(m.fleetEmpty);
        lines.push(
          "",
          m.fleetEligible,
          ...card.eligibleCategories.map(category),
        );
        if (!card.eligibleCategories.length) lines.push(m.fleetEmpty);
        hasMore = result.truncated;
        if (input.action === "driver-read" && !card.endedAt) {
          actions.push({
            label: m.calendarMenu,
            run: () =>
              calendarScreen(
                actor,
                locale,
                { view: "drivers", driverUserId: card.driverUserId },
                refresh,
              ),
          });
        }
        if (
          card.company.status === "ACTIVE" &&
          (input.action === "driver-read" || !card.endedAt)
        ) {
          const query =
            input.action === "my-company"
              ? `?companyId=${encodeURIComponent(card.company.id)}`
              : "";
          links.push([
            {
              text: m.documentsWeb,
              url: new URL(
                `/documents/driver/${encodeURIComponent(card.driverUserId)}${query}`,
                config.AUTH_WEB_ORIGIN,
              ).href,
            },
          ]);
          if (
            input.action === "my-company" &&
            card.driver.status === "ACTIVE"
          ) {
            for (const item of card.equipment) {
              if (item.status === "ARCHIVED") continue;
              links.push([
                {
                  text: `${m.documentsWeb}: ${compact(equipmentName(item), 35)}`,
                  url: new URL(
                    `/documents/equipment/${item.id}${query}`,
                    config.AUTH_WEB_ORIGIN,
                  ).href,
                },
              ]);
            }
          }
        }
        if (card.company.status === "BLOCKED") lines.push(m.companyUnavailable);
        if (
          input.action === "driver-read" &&
          card.company.status === "ACTIVE" &&
          !card.endedAt
        ) {
          const driverUserId = card.driverUserId;
          if (card.driver.status === "ACTIVE") {
            actions.push({
              label: m.fleetAssign,
              run: () =>
                chooseFleetEquipment(
                  actor,
                  locale,
                  driverUserId,
                  driverName(card.driver),
                  card.equipment.map((item) => item.id),
                  refresh,
                ),
            });
            actions.push({
              label: m.fleetSetRate,
              run: () =>
                chooseFleetCategory(
                  actor,
                  locale,
                  (item) =>
                    enterFleetRate(
                      actor,
                      locale,
                      driverUserId,
                      driverName(card.driver),
                      item.id,
                      locale === "ru" ? item.nameRu : item.nameEn,
                      card.rates.find((rate) => rate.category.id === item.id)
                        ?.hourlyRate,
                      refresh,
                    ),
                  refresh,
                ),
            });
          }
          for (const item of card.equipment) {
            const name = equipmentName(item);
            actions.push({
              label: `${m.fleetUnassign}: ${compact(name, 45)}`,
              run: () =>
                confirmFleetMutation(
                  actor,
                  locale,
                  {
                    action: "driver-unassign",
                    driverUserId,
                    equipmentId: item.id,
                  },
                  `${m.fleetUnassignConfirm}\n\n${driverName(card.driver)}\n${name}`,
                  refresh,
                ),
            });
          }
          actions.push({
            label: m.fleetRemoveDriver,
            run: () =>
              confirmFleetMutation(
                actor,
                locale,
                { action: "driver-end", driverUserId },
                `${m.fleetRemoveConfirm}\n\n${driverName(card.driver)}`,
                refresh,
              ),
          });
        }
      }
    }
    if (offset > 0) {
      actions.push({
        label: m.previousRegions,
        run: () =>
          fleetCard(actor, locale, { ...input, offset: offset - 5 }, back),
      });
    }
    if (hasMore && offset < 10000) {
      actions.push({
        label: m.nextRegions,
        run: () =>
          fleetCard(actor, locale, { ...input, offset: offset + 5 }, back),
      });
    }
    await buttons(
      actor,
      [
        `${m.fleetDetails} · ${Math.floor(offset / 5) + 1}`,
        "",
        ...(lines.length ? lines : [m.unavailable]),
      ].join("\n"),
      [...actions, { label: m.back, run: back }],
      [
        ...links,
        [{ text: m.website, url: new URL(path, config.AUTH_WEB_ORIGIN).href }],
      ],
    );
  }

  async function fleetInvitations(
    actor: Actor,
    locale: Locale,
    back: () => Promise<void>,
    offset = 0,
  ): Promise<void> {
    const m = messages[locale];
    const page = await api.send(
      {
        action: "fleet-list",
        actor,
        input: { action: "invitation-list", offset },
      },
      fleetInvitationListOutput.nullable(),
    );
    const choices: Choice[] = [];
    const lines = [m.fleetInvitations];
    if (page) {
      const formatter = new Intl.DateTimeFormat(
        locale === "ru" ? "ru-RU" : "en-GB",
        { dateStyle: "medium", timeZone: "UTC" },
      );
      const items = page.items;
      for (const [index, item] of items.entries()) {
        const active =
          !item.acceptedAt &&
          !item.revokedAt &&
          Date.parse(item.expiresAt) > Date.now();
        const status = item.acceptedAt
          ? m.fleetInvitationAccepted
          : item.revokedAt
            ? m.fleetInvitationRevoked
            : active
              ? m.fleetInvitationPending
              : m.fleetInvitationExpired;
        const number = offset + index + 1;
        const label = `${number}. ${formatter.format(new Date(item.createdAt))} — ${status}`;
        lines.push(label);
        if (active && page.companyStatus === "ACTIVE") {
          choices.push({
            label: `${m.fleetRevoke}: ${number}`,
            run: () =>
              confirmFleetMutation(
                actor,
                locale,
                { action: "invitation-revoke", invitationId: item.id },
                `${m.fleetRevokeConfirm}\n\n${label}`,
                () => fleetInvitations(actor, locale, back, offset),
              ),
          });
        }
      }
      if (!page.items.length) lines.push(m.fleetEmpty);
      if (offset > 0) {
        choices.push({
          label: m.previousRegions,
          run: () => fleetInvitations(actor, locale, back, offset - 10),
        });
      }
      if (page.hasMore && offset < 10000) {
        choices.push({
          label: m.nextRegions,
          run: () => fleetInvitations(actor, locale, back, offset + 10),
        });
      }
    } else {
      lines.push(m.unavailable);
    }
    choices.push({ label: m.back, run: back });
    await buttons(actor, lines.join("\n\n"), choices);
  }

  async function createFleetInvitation(actor: Actor, locale: Locale) {
    const m = messages[locale];
    const back = () =>
      fleetList(actor, locale, {
        action: "driver-list",
        ended: false,
        offset: 0,
      });
    await buttons(actor, m.fleetInviteConfirm, [
      {
        label: m.fleetInviteCreate,
        run: async () => {
          const result = await api.send(
            {
              action: "fleet-invitation",
              actor,
              input: { action: "invitation-create" },
            },
            telegramInvitationOutput.nullable(),
          );
          await buttons(
            actor,
            result ? m.fleetInviteReady : m.unavailable,
            [{ label: m.back, run: back }],
            result
              ? [[{ text: m.fleetInviteCopy, copy_text: { text: result.url } }]]
              : [],
          );
        },
      },
      { label: m.back, run: back },
    ]);
  }

  async function acceptFleetInvitation(
    actor: Actor,
    locale: Locale,
    token: string,
  ) {
    const m = messages[locale];
    const account = await readCabinet(actor);
    if (account?.role !== "DRIVER") {
      await buttons(actor, m.fleetInviteDriverOnly, [
        { label: m.back, run: () => resume(actor, locale) },
      ]);
      return;
    }
    await buttons(actor, m.fleetInviteAcceptHint, [
      {
        label: m.fleetInviteAccept,
        run: async () => {
          const result = await api.send(
            {
              action: "fleet-invitation",
              actor,
              input: { action: "invitation-accept", token },
            },
            fleetInvitationJoinedOutput.nullable(),
          );
          if (result) {
            await say(actor, m.fleetInviteJoined);
            await fleetCard(
              actor,
              locale,
              { action: "my-company", companyId: result.companyId },
              () =>
                fleetList(actor, locale, { action: "my-companies", offset: 0 }),
            );
          } else {
            await buttons(actor, m.fleetInviteFailed, [
              { label: m.back, run: () => cabinet(actor, locale) },
            ]);
          }
        },
      },
      { label: m.back, run: () => cabinet(actor, locale) },
    ]);
  }

  async function fleetList(
    actor: Actor,
    locale: Locale,
    input: TelegramFleetList,
  ): Promise<void> {
    const m = messages[locale];
    const section =
      input.action === "equipment-list"
        ? { title: m.equipmentMenu, path: "/equipment" }
        : input.action === "driver-list"
          ? { title: m.driversMenu, path: "/drivers" }
          : { title: m.companiesMenu, path: "/companies" };
    const back = { label: m.back, run: () => cabinet(actor, locale) };
    const returnToList = () => fleetList(actor, locale, input);
    const command = { action: "fleet-list" as const, actor, input };
    let rows: Choice[] = [];
    let hasMore = false;
    let available = false;
    let canInvite = false;
    let canAddEquipment = false;
    let canReadInvitations = false;
    if (input.action === "equipment-list") {
      const result = await api.send(
        command,
        fleetEquipmentListOutput.nullable(),
      );
      if (result) {
        available = true;
        hasMore = result.hasMore;
        canAddEquipment = result.companyStatus === "ACTIVE" && !input.archived;
        rows = result.items.map((item) => ({
          label: compact(equipmentName(item), 60),
          run: () =>
            fleetCard(
              actor,
              locale,
              {
                action: "equipment-read",
                equipmentId: item.id,
                offset: 0,
              },
              returnToList,
            ),
        }));
      }
    } else if (input.action === "driver-list") {
      const result = await api.send(command, fleetDriverListOutput.nullable());
      if (result) {
        available = true;
        hasMore = result.hasMore;
        canInvite = result.companyStatus === "ACTIVE";
        canReadInvitations = true;
        rows = result.items.map(({ driver, driverUserId }) => ({
          label: compact(driverName(driver), 60),
          run: () =>
            fleetCard(
              actor,
              locale,
              {
                action: "driver-read",
                driverUserId,
              },
              returnToList,
            ),
        }));
      }
    } else {
      const result = await api.send(command, fleetMyCompaniesOutput.nullable());
      if (result) {
        available = true;
        hasMore = result.hasMore;
        rows = result.items.map(({ company }) => ({
          label: compact(company.name, 60),
          run: () =>
            fleetCard(
              actor,
              locale,
              {
                action: "my-company",
                companyId: company.id,
              },
              returnToList,
            ),
        }));
      }
    }
    const choices = [...rows];
    if (available && input.offset > 0) {
      choices.push({
        label: m.previousRegions,
        run: () =>
          fleetList(actor, locale, { ...input, offset: input.offset - 10 }),
      });
    }
    if (available && hasMore && input.offset < 10000) {
      choices.push({
        label: m.nextRegions,
        run: () =>
          fleetList(actor, locale, { ...input, offset: input.offset + 10 }),
      });
    }
    if (available && input.action === "equipment-list") {
      choices.push({
        label: input.archived ? m.fleetCurrent : m.fleetArchive,
        run: () =>
          fleetList(actor, locale, {
            ...input,
            offset: 0,
            archived: !input.archived,
          }),
      });
    }
    if (available && input.action === "driver-list") {
      choices.push({
        label: input.ended ? m.fleetCurrent : m.fleetArchive,
        run: () =>
          fleetList(actor, locale, {
            ...input,
            offset: 0,
            ended: !input.ended,
          }),
      });
    }
    if (canAddEquipment) {
      choices.push({
        label: m.fleetAddEquipment,
        run: () =>
          chooseFleetCategory(
            actor,
            locale,
            (item) => fleetEquipmentForm(actor, locale, item, returnToList),
            returnToList,
          ),
      });
    }
    if (canReadInvitations) {
      choices.push({
        label: m.fleetInvitations,
        run: () => fleetInvitations(actor, locale, returnToList),
      });
    }
    if (canInvite) {
      choices.push({
        label: m.fleetInviteCreate,
        run: () => createFleetInvitation(actor, locale),
      });
    }
    choices.push(back);
    await buttons(
      actor,
      [
        `Orvano · ${section.title}`,
        "",
        !available
          ? m.companyUnavailable
          : rows.length
            ? m.fleetChoose
            : m.fleetEmpty,
      ].join("\n"),
      choices,
      [
        [
          {
            text: m.website,
            url: new URL(section.path, config.AUTH_WEB_ORIGIN).href,
          },
        ],
      ],
    );
  }

  async function cabinet(
    actor: Actor,
    locale: Locale,
    screen: "home" | "profile" | "company" | "settings" = "home",
    notice?: string,
  ): Promise<void> {
    const account = await readCabinet(actor);
    if (!account) return accountNotice(actor, locale, "unavailable");
    const m = messages[locale];
    const accountRole = account.role;
    const role = roleLabel(locale, accountRole);
    const name = `${account.firstName} ${account.lastName}`;
    const back = { label: m.back, run: () => cabinet(actor, locale) };
    if (screen === "settings") {
      const fields = [
        ["firstName", m.editFirstName],
        ["lastName", m.editLastName],
        ["birthDate", m.editBirthDate],
        ["username", m.editUsername],
        ["timeZone", m.editTimeZone],
      ] as const;
      await buttons(
        actor,
        [
          m.settingsTitle,
          `${m.calendarZone} ${account.timeZone}`,
          "",
          notice ?? m.settingsHint,
        ].join("\n"),
        [
          ...fields.map(([field, label]) => ({
            label,
            run: () => editAccount(actor, locale, field),
          })),
          back,
        ],
        [
          [
            {
              text: m.accountSettings,
              url: new URL("/account", config.AUTH_WEB_ORIGIN).href,
            },
          ],
        ],
      );
      return;
    }
    if (screen === "profile") {
      await buttons(
        actor,
        [
          m.profileTitle,
          "",
          name,
          `@${account.username}`,
          `${m.editRole}: ${role}`,
        ].join("\n"),
        [back],
        [
          [
            {
              text: m.accountSettings,
              url: new URL("/account", config.AUTH_WEB_ORIGIN).href,
            },
          ],
        ],
      );
      return;
    }
    if (screen === "company" && account.role === "COMPANY_OWNER") {
      await buttons(
        actor,
        [m.companyTitle, "", account.companyName ?? m.companyUnavailable].join(
          "\n",
        ),
        [back],
        [
          [
            {
              text: m.companySettings,
              url: new URL("/company", config.AUTH_WEB_ORIGIN).href,
            },
          ],
        ],
      );
      return;
    }
    await buttons(
      actor,
      [
        m.cabinetTitle,
        "",
        name,
        role,
        "",
        ...(notice ? [notice, ""] : []),
        m.cabinetHint,
      ].join("\n"),
      [
        { label: m.profileMenu, run: () => cabinet(actor, locale, "profile") },
        ...(accountRole === "COMPANY_OWNER" || accountRole === "DISPATCHER"
          ? [
              {
                label:
                  account.role === "COMPANY_OWNER"
                    ? m.ordersMenu
                    : m.requestsMenu,
                run: () =>
                  orders.menu({
                    actor,
                    locale,
                    role: accountRole,
                    timeZone: account.timeZone,
                    back: back.run,
                  }),
              },
            ]
          : []),
        ...(account.role === "COMPANY_OWNER"
          ? [{ label: m.calendarMenu, run: () => calendarMenu(actor, locale) }]
          : account.role === "DRIVER"
            ? [
                {
                  label: m.calendarMenu,
                  run: () =>
                    calendarScreen(actor, locale, { view: "mine" }, back.run),
                },
              ]
            : []),
        ...(account.role === "COMPANY_OWNER"
          ? [
              {
                label: m.equipmentMenu,
                run: () =>
                  fleetList(actor, locale, {
                    action: "equipment-list",
                    archived: false,
                    offset: 0,
                  }),
              },
              {
                label: m.driversMenu,
                run: () =>
                  fleetList(actor, locale, {
                    action: "driver-list",
                    ended: false,
                    offset: 0,
                  }),
              },
            ]
          : account.role === "DRIVER"
            ? [
                {
                  label: m.companiesMenu,
                  run: () =>
                    fleetList(actor, locale, {
                      action: "my-companies",
                      offset: 0,
                    }),
                },
              ]
            : []),
        ...(account.role === "COMPANY_OWNER"
          ? [
              {
                label: m.companyMenu,
                run: () => cabinet(actor, locale, "company"),
              },
            ]
          : []),
        {
          label: m.settingsMenu,
          run: () => cabinet(actor, locale, "settings"),
        },
        { label: m.about, run: () => about(actor, locale) },
      ],
      [
        [
          {
            text: m.website,
            url: new URL("/dashboard", config.AUTH_WEB_ORIGIN).href,
          },
        ],
      ],
      true,
    );
  }

  async function accountNotice(
    actor: Actor,
    locale: Locale,
    state: "active" | "unavailable",
  ) {
    if (state === "active") return cabinet(actor, locale);
    const m = messages[locale];
    await buttons(
      actor,
      m.accountUnavailable,
      [{ label: m.about, run: () => about(actor, locale) }],
      [
        [
          {
            text: m.website,
            url: new URL("/login", config.AUTH_WEB_ORIGIN).href,
          },
        ],
      ],
      true,
    );
  }

  async function sendWebRegistration(actor: Actor) {
    const m = messages.ru;
    await telegram.sendMessage(actor.chatId, m.webResume, {
      inline_keyboard: [
        [
          {
            text: m.website,
            url: new URL("/signup", config.AUTH_WEB_ORIGIN).href,
          },
        ],
      ],
    });
  }

  async function welcome(actor: Actor, locale: Locale) {
    const m = messages[locale];
    const state = await api.send(
      { action: "account-state", actor },
      accountStateResult,
    );
    if (state !== "unregistered") return accountNotice(actor, locale, state);
    await buttons(
      actor,
      m.welcome,
      [
        { label: m.registerMenu, run: () => register(actor, locale) },
        { label: m.about, run: () => about(actor, locale) },
      ],
      [[{ text: m.website, url: config.AUTH_WEB_ORIGIN }]],
      true,
    );
  }

  async function approve(actor: Actor, claim: Claim) {
    const m = messages[claim.locale];
    const proof = await api.send(
      { action: "approve", actor, requestId: claim.id },
      proofResult,
    );
    if (!proof) {
      await say(actor, m.unavailable);
      return;
    }
    // The proof is submitted only from the original application with its cookie.
    await telegram.sendMessage(actor.chatId, `${m.return}\n\n${proof}`, {
      inline_keyboard: [
        [{ text: m.copyConfirmation, copy_text: { text: proof } }],
      ],
    });
  }

  async function choices(actor: Actor, claim: Claim) {
    const m = messages[claim.locale];
    const intent =
      claim.intent === "register" ? m.registration : m[claim.intent];
    const actions: Choice[] = [
      { label: m.approve, run: () => approve(actor, claim) },
      {
        label: m.reject,
        run: async () => {
          const rejected = await api.send(
            { action: "reject", actor, requestId: claim.id },
            z.boolean(),
          );
          await say(actor, rejected ? m.rejected : m.unavailable);
        },
      },
    ];
    if (claim.intent === "register") {
      actions.splice(1, 0, {
        label: m.chat,
        run: async () => {
          const id = await api.send(
            { action: "draft-begin-chat", actor, requestId: claim.id },
            draftIdResult,
          );
          const draft = id ? await read(actor, id) : await find(actor);
          if (draft) {
            await sendWebRegistration(actor);
            await showDraft(actor, draft);
          } else await say(actor, m.unavailable);
        },
      });
    }
    await buttons(
      actor,
      `Orvano · ${intent}\n\n${m.securityCode}: ${claim.displayCode}\n\n${m.verify}`,
      actions,
    );
  }

  async function claimRequest(
    message: PrivateMessage,
    deepLink: string,
    locale: Locale,
  ) {
    const { actor } = message;
    const claim = await api.send(
      { action: "claim", actor, deepLink, names: namesFrom(message) },
      claimResult,
    );
    if (!claim) {
      await say(actor, messages[locale].unavailable);
      return;
    }
    return routeClaim(message, claim, locale, deepLink);
  }

  async function routeClaim(
    message: PrivateMessage,
    claim: Claim,
    locale: Locale,
    deepLink: string,
  ): Promise<void> {
    const { actor } = message;
    const m = messages[claim.locale];
    if (
      claim.accountState === "unavailable" ||
      (claim.intent === "link" && claim.accountState !== "unregistered")
    ) {
      await api.send(
        { action: "reject", actor, requestId: claim.id },
        z.boolean(),
      );
      await say(actor, m.accountUnavailable);
      return;
    }
    const nextIntent =
      claim.intent === "login" && claim.accountState === "unregistered"
        ? "register"
        : claim.intent === "register" && claim.accountState === "active"
          ? "login"
          : null;
    if (nextIntent) {
      await buttons(
        actor,
        nextIntent === "register" ? m.accountMissing : m.accountExists,
        [
          {
            label: nextIntent === "register" ? m.register : m.signIn,
            run: async () => {
              const changed = await api.send(
                {
                  action: "change-intent",
                  actor,
                  requestId: claim.id,
                  intent: nextIntent,
                  names: namesFrom(message),
                },
                claimResult,
              );
              if (changed) await routeClaim(message, changed, locale, deepLink);
              else await say(actor, m.unavailable);
            },
          },
          {
            label: m.reject,
            run: async () => {
              const rejected = await api.send(
                { action: "reject", actor, requestId: claim.id },
                z.boolean(),
              );
              await say(actor, rejected ? m.rejected : m.unavailable);
            },
          },
        ],
      );
      return;
    }
    if (!claim.needsContact) return choices(actor, claim);
    await askContact(actor, claim.locale, async (incoming) => {
      const contact = contactFrom(incoming);
      if (!contact) {
        await say(actor, messages[claim.locale].invalidContact);
        return claimRequest(message, deepLink, locale);
      }
      const saved = await api.send(
        { action: "contact", actor, requestId: claim.id, contact },
        z.boolean(),
      );
      await telegram.sendMessage(
        actor.chatId,
        messages[claim.locale].contactClosed,
        {
          remove_keyboard: true,
        },
      );
      if (saved) await choices(actor, claim);
      else await say(actor, messages[claim.locale].unavailable);
    });
  }

  async function handle(update: TelegramUpdate): Promise<void> {
    const clicked = privateCallback(update.callback_query);
    if (clicked) {
      const { actor, message, callback } = clicked;
      const prompt = prompts.get(actor.userId);
      const navigation =
        prompt?.kind === "buttons"
          ? prompt
          : prompt?.kind === "text"
            ? prompt.navigation
            : null;
      const choice =
        prompt &&
        prompt.expiresAt > Date.now() &&
        navigation?.messageId === message.message_id
          ? navigation.choices.get(callback.data ?? "")
          : undefined;
      if (!choice || !navigation) {
        await telegram
          .answerCallback(callback.id, messages.ru.staleButton)
          .catch(() => undefined);
        return;
      }
      await telegram.answerCallback(callback.id).catch(() => undefined);
      prompts.delete(actor.userId);
      if (prompt?.kind === "text") await retire(actor, prompt.messageId);
      editTargets.set(actor.userId, {
        messageId: navigation.messageId,
        banner: navigation.banner,
      });
      try {
        await choice.run();
      } finally {
        editTargets.delete(actor.userId);
      }
      return;
    }
    const incoming = privateMessage(update.message);
    if (!incoming) return;
    const { actor, message } = incoming;
    if (message.date * 1000 < Date.now() - ttl) return;
    const locale: Locale = "ru";
    const text = message.text;
    const start = /^\/start(?: ((?:invite_)?[A-Za-z0-9_-]{43}))?$/.exec(
      text ?? "",
    );
    if (
      start ||
      text === "/register" ||
      text === "/cancel" ||
      text === "/web"
    ) {
      const previous = prompts.get(actor.userId);
      prompts.delete(actor.userId);
      if (previous?.kind === "buttons") {
        await retire(actor, previous.messageId);
      } else if (previous?.kind === "text") {
        await retire(actor, previous.navigation.messageId, previous.messageId);
      } else if (previous?.kind === "contact") {
        await retire(actor, ...previous.messageIds);
        await telegram.sendMessage(
          actor.chatId,
          messages[locale].contactClosed,
          {
            remove_keyboard: true,
          },
        );
      }
      if (text === "/web") {
        const draft = await find(actor);
        if (draft) await sendWebRegistration(actor);
        else await resume(actor, locale);
      } else if (text === "/cancel") {
        const draft = await find(actor);
        if (draft?.channel === "bot") await cancel(actor, draft);
        else await say(actor, messages[locale].unavailable);
      } else if (text === "/register") await register(actor, locale);
      else if (start?.[1]?.startsWith("invite_")) {
        await acceptFleetInvitation(actor, locale, start[1].slice(7));
      } else if (start?.[1]) await claimRequest(incoming, start[1], locale);
      else await resume(actor, locale);
      return;
    }
    const prompt = prompts.get(actor.userId);
    if (!prompt) return;
    if (prompt.expiresAt <= Date.now()) {
      if (
        prompt.kind === "text" &&
        message.reply_to_message?.message_id === prompt.messageId
      ) {
        prompts.delete(actor.userId);
        await retire(actor, prompt.navigation.messageId, prompt.messageId);
        await say(actor, messages[locale].staleInput);
      }
      return;
    }
    if (
      prompt.kind === "contact" &&
      message.contact &&
      message.date >= prompt.since
    ) {
      prompts.delete(actor.userId);
      // A contact reply is also newer than the menu. Retire only tracked
      // bot messages and open the next screen below the user's reply.
      await retire(actor, ...prompt.messageIds);
      await prompt.run(incoming);
    } else if (
      prompt.kind === "text" &&
      text &&
      !text.startsWith("/") &&
      message.reply_to_message?.message_id === prompt.messageId
    ) {
      prompts.delete(actor.userId);
      // A user reply is newer than the menu. Start the next screen below it
      // rather than editing a message above the current viewport.
      await retire(actor, prompt.navigation.messageId, prompt.messageId);
      await prompt.run(text);
    }
  }

  return async (update: TelegramUpdate): Promise<void> => {
    try {
      await handle(update);
    } catch (error) {
      // A mutation may already have committed. Discard its prompt and let
      // /start recover authoritative state rather than retrying the command.
      const incoming =
        privateMessage(update.message) ??
        privateCallback(update.callback_query);
      if (incoming) {
        const { actor } = incoming;
        prompts.delete(actor.userId);
        const user =
          "user" in incoming ? incoming.user : incoming.callback.from;
        const locale = user.language_code?.startsWith("ru") ? "ru" : "en";
        await say(actor, messages[locale].error).catch(() => undefined);
      }
      throw error;
    }
  };
}
