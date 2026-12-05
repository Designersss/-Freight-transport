import type { Pool } from "pg";
import { z } from "zod";
import {
  equipmentCategoryPage,
  equipmentCategorySearchInput,
  geographySearchInput,
  geographySearchOutput,
  profileSettingsInput,
  publicRole,
  telegramDraftMutationInput,
  usernameChangeInput,
} from "./contracts.js";
import type { EquipmentDirectory } from "./equipment-directory.js";
import {
  type FleetActor,
  type FleetCalendarCommand,
  type FleetDirectory,
  type FleetOwnerMutation,
  fleetCalendarCommandInput,
  fleetCalendarCommandOutput,
  fleetCalendarListOutput,
  fleetCommandAllowed,
  fleetCommandWrites,
  fleetDriverListOutput,
  fleetDriverReadOutput,
  fleetEquipmentCreatedOutput,
  fleetEquipmentListOutput,
  fleetEquipmentReadOutput,
  fleetInvitationCreatedOutput,
  fleetInvitationJoinedOutput,
  fleetInvitationListOutput,
  fleetMyCompaniesOutput,
  fleetOwnerMutationInput,
} from "./fleet-contracts.js";
import type { GeographyReader } from "./geography-reader.js";
import {
  reserveCompanyRequest,
  reserveOrderRequest,
  reserveTelegramActorRequest,
} from "./mail-rate-limit.js";
import {
  fleetMaintenanceCommandInput,
  fleetMaintenanceCommandOutput,
} from "./maintenance-contracts.js";
import {
  type OrderDirectory,
  orderCommandAllowed,
  orderCommandInput,
  orderCommandWrites,
  orderReadOutput,
} from "./order-contracts.js";
import { orderFailureOutput, orderSuccessOutput } from "./order-http.js";
import { updatePersonalData } from "./profile.js";
import {
  activeBotAccount,
  changeTelegramBotIntent,
  claimTelegramBotRequest,
  prepareTelegramBotApproval,
  privateTelegramActor,
  readTelegramBotAccountState,
  readTelegramBotCabinet,
  rejectTelegramBotRequest,
  saveTelegramBotContact,
  type TelegramBotActor,
} from "./telegram-bot-requests.js";
import {
  beginBotOnlyRegistrationDraft,
  beginTelegramRegistrationDraft,
  beginTelegramRegistrationInBot,
  cancelTelegramRegistrationDraft,
  completeTelegramRegistrationDraft,
  findTelegramRegistrationDraft,
  readTelegramRegistrationDraft,
  resumeTelegramRegistrationInBrowser,
  updateTelegramRegistrationDraft,
} from "./telegram-registration-draft.js";
import { suggestUsername } from "./username.js";
import { changeUsername } from "./username-settings.js";

const telegramId = z.string().regex(/^[1-9][0-9]{0,15}$/);
const actor = z
  .strictObject({
    chatType: z.literal("private"),
    chatId: telegramId,
    userId: telegramId,
  })
  .refine(privateTelegramActor);
const contact = z.strictObject({
  userId: telegramId,
  phoneNumber: z.string().regex(/^[+]?[1-9][0-9]{1,14}$/),
  forwarded: z.literal(false),
});
const names = z.strictObject({
  firstName: z.string().max(128).optional(),
  lastName: z.string().max(128).optional(),
});
const request = { actor, requestId: z.uuid() };
const draft = { actor, draftId: z.uuid() };
const revision = z.number().int().min(0).max(2_147_483_646);

const listOffset = z.number().int().min(0).max(10000);
const fleetListInput = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("equipment-list"),
    offset: listOffset,
    archived: z.boolean(),
  }),
  z.strictObject({
    action: z.literal("driver-list"),
    offset: listOffset,
    ended: z.boolean(),
  }),
  z.strictObject({ action: z.literal("my-companies"), offset: listOffset }),
  z.strictObject({ action: z.literal("invitation-list"), offset: listOffset }),
]);
export type TelegramFleetList = z.infer<typeof fleetListInput>;

const fleetCardInput = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("equipment-read"),
    equipmentId: z.uuid(),
    offset: listOffset,
  }),
  z.strictObject({
    action: z.literal("driver-read"),
    driverUserId: z
      .string()
      .min(1)
      .max(128)
      .refine((value) => !value.includes("\0")),
    offset: listOffset.optional(),
  }),
  z.strictObject({
    action: z.literal("my-company"),
    companyId: z.uuid(),
    offset: listOffset.optional(),
  }),
]);
export type TelegramFleetCard = z.infer<typeof fleetCardInput>;

const fleetInvitationInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("invitation-create") }),
  z.strictObject({
    action: z.literal("invitation-accept"),
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  }),
]);
type TelegramFleetInvitation = z.infer<typeof fleetInvitationInput>;

export type TelegramFleetMutation = FleetOwnerMutation;
export const telegramFleetSavedOutput = z.union([
  z.strictObject({ outcome: z.literal("saved") }),
  z.strictObject({ outcome: z.literal("saved"), hourlyRate: z.string() }),
  fleetEquipmentCreatedOutput,
  z.strictObject({ outcome: z.literal("revoked") }),
]);

export const telegramEquipmentCardOutput = fleetEquipmentReadOutput;
export const telegramDriverCardOutput = fleetDriverReadOutput.extend({
  truncated: z.boolean(),
});
export const telegramInvitationOutput = z.strictObject({
  url: z.url(),
  expiresAt: z.iso.datetime(),
});

const botMaintenanceInput = fleetMaintenanceCommandInput.refine(
  (input) =>
    input.action === "maintenance-list" ||
    input.action === "maintenance-read" ||
    input.action === "maintenance-create" ||
    input.action === "maintenance-change",
);
export type TelegramMaintenanceCommand = z.infer<typeof botMaintenanceInput>;

// Only commands with an implemented private-chat flow are exposed here.
export const TELEGRAM_ORDER_MAX_POSITIONS = 10;
const botOrderInput = orderCommandInput.refine((input) => {
  switch (input.action) {
    case "list":
    case "read":
    case "categories":
    case "create-draft":
      return true;
    case "quote":
      return input.input.lines.length <= TELEGRAM_ORDER_MAX_POSITIONS;
    case "save":
      return input.input.lines.length <= TELEGRAM_ORDER_MAX_POSITIONS;
    default:
      return false;
  }
});
export const telegramOrderReadOutput = orderReadOutput.extend({
  order: orderReadOutput.shape.order
    .omit({
      contactName: true,
      contactPhone: true,
      contactComment: true,
    })
    .extend({
      lines: orderReadOutput.shape.order.shape.lines.max(
        TELEGRAM_ORDER_MAX_POSITIONS,
      ),
    }),
});

export const telegramBotCommandInput = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("order-command"),
    actor,
    source: z.enum(["COMPANY", "MARKETPLACE"]),
    input: botOrderInput,
  }),
  z.strictObject({
    action: z.literal("order-regions"),
    actor,
    query: geographySearchInput.shape.query,
    offset: geographySearchInput.shape.offset,
  }),
  z.strictObject({
    action: z.literal("fleet-maintenance"),
    actor,
    input: botMaintenanceInput,
  }),
  z.strictObject({
    action: z.literal("fleet-calendar"),
    actor,
    input: fleetCalendarCommandInput,
  }),
  z.strictObject({
    action: z.literal("fleet-categories"),
    actor,
    input: equipmentCategorySearchInput,
  }),
  z.strictObject({
    action: z.literal("fleet-list"),
    actor,
    input: fleetListInput,
  }),
  z.strictObject({
    action: z.literal("fleet-card"),
    actor,
    input: fleetCardInput,
  }),
  z.strictObject({
    action: z.literal("fleet-invitation"),
    actor,
    input: fleetInvitationInput,
  }),
  z.strictObject({
    action: z.literal("fleet-mutation"),
    actor,
    input: fleetOwnerMutationInput,
  }),
  z.strictObject({
    action: z.literal("claim"),
    actor,
    deepLink: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    names,
  }),
  z.strictObject({ action: z.literal("account-state"), actor }),
  z.strictObject({ action: z.literal("cabinet-read"), actor }),
  z.strictObject({
    action: z.literal("profile-update"),
    actor,
    input: profileSettingsInput
      .partial()
      .refine(
        (input) =>
          input.firstName !== undefined ||
          input.lastName !== undefined ||
          input.birthDate !== undefined ||
          input.timeZone !== undefined,
      ),
  }),
  z.strictObject({
    action: z.literal("username-change"),
    actor,
    input: usernameChangeInput,
  }),
  z.strictObject({
    action: z.literal("change-intent"),
    ...request,
    intent: z.enum(["login", "register"]),
    names,
  }),
  z.strictObject({ action: z.literal("contact"), ...request, contact }),
  z.strictObject({ action: z.literal("approve"), ...request }),
  z.strictObject({ action: z.literal("reject"), ...request }),
  z.strictObject({ action: z.literal("draft-begin-chat"), ...request }),
  z.strictObject({
    action: z.literal("draft-begin"),
    ...request,
    channel: z.enum(["web", "bot"]),
  }),
  z.strictObject({
    action: z.literal("draft-begin-bot"),
    actor,
    contact,
    names,
  }),
  z.strictObject({
    action: z.literal("draft-resume-browser"),
    ...draft,
    requestId: z.uuid(),
    revision,
  }),
  z.strictObject({ action: z.literal("draft-find"), actor }),
  z.strictObject({ action: z.literal("draft-suggest-username"), ...draft }),
  z.strictObject({ action: z.literal("draft-read"), ...draft }),
  z.strictObject({
    action: z.literal("draft-search-regions"),
    ...draft,
    query: geographySearchInput.shape.query,
    offset: geographySearchInput.shape.offset,
  }),
  z.strictObject({
    action: z.literal("draft-update"),
    ...draft,
    mutation: telegramDraftMutationInput,
  }),
  z.strictObject({ action: z.literal("draft-complete"), ...draft, revision }),
  z.strictObject({ action: z.literal("draft-cancel"), ...draft, revision }),
]);

export type TelegramBotCommand = z.infer<typeof telegramBotCommandInput>;

async function readBotPrincipal(
  pool: Pool,
  actor: TelegramBotActor,
): Promise<FleetActor | null> {
  if (!privateTelegramActor(actor)) return null;
  const result = await pool.query<{ userId: string; role: unknown }>(
    `SELECT u.id AS "userId", p.role
     FROM "account" a JOIN "user" u ON u.id = a."userId"
     JOIN user_profiles p ON p.user_id = u.id
     WHERE a."providerId" = 'telegram' AND a."accountId" = 'bot:' || $1
       AND (${activeBotAccount})`,
    [actor.userId],
  );
  const row = result.rows[0];
  const role = publicRole.safeParse(row?.role);
  return row && role.success ? { userId: row.userId, role: role.data } : null;
}

function limitBotPage<T extends { items: unknown[]; hasMore: boolean }>(
  page: T,
) {
  return {
    ...page,
    items: page.items.slice(0, 10),
    hasMore: page.hasMore || page.items.length > 10,
  };
}

async function executeBotFleet(
  pool: Pool,
  actor: TelegramBotActor,
  input:
    | TelegramFleetList
    | TelegramFleetCard
    | TelegramFleetInvitation
    | TelegramFleetMutation
    | FleetCalendarCommand,
  secret: string,
  directory?: FleetDirectory,
  botUsername?: string,
): Promise<unknown> {
  const principal = await readBotPrincipal(pool, actor);
  if (!principal || !fleetCommandAllowed(principal, input)) return null;
  if (!directory) throw new Error("Fleet directory unavailable");
  if (input.action === "invitation-create" && !botUsername) return null;
  const retry = await reserveCompanyRequest(
    pool,
    secret,
    principal.userId,
    fleetCommandWrites(input),
  );
  if (retry !== null) return null;
  const command =
    input.action === "driver-read"
      ? { action: input.action, driverUserId: input.driverUserId }
      : input.action === "my-company"
        ? { action: input.action, companyId: input.companyId }
        : input;
  const raw: unknown = JSON.parse(
    JSON.stringify(await directory.executeFleet(principal, command)),
  );
  switch (input.action) {
    case "calendar-list": {
      const parsed = fleetCalendarListOutput.safeParse(raw);
      return parsed.success ? limitBotPage(parsed.data) : null;
    }
    case "equipment-availability":
    case "driver-availability":
    case "unavailability-create":
    case "unavailability-release": {
      const parsed = fleetCalendarCommandOutput.safeParse(raw);
      return parsed.success ? parsed.data : null;
    }
    case "equipment-create":
    case "equipment-update":
    case "invitation-revoke":
    case "equipment-status":
    case "driver-end":
    case "driver-assign":
    case "driver-unassign":
    case "driver-rate": {
      const parsed = telegramFleetSavedOutput.safeParse(raw);
      return parsed.success ? parsed.data : null;
    }
    case "equipment-read": {
      const parsed = fleetEquipmentReadOutput.safeParse(raw);
      if (!parsed.success) return null;
      const drivers = parsed.data.equipment.drivers;
      return {
        ...parsed.data,
        equipment: {
          ...parsed.data.equipment,
          drivers: {
            items: drivers.items.slice(0, 5),
            hasMore: drivers.hasMore || drivers.items.length > 5,
          },
        },
      };
    }
    case "driver-read":
    case "my-company": {
      const parsed = fleetDriverReadOutput.safeParse(raw);
      if (!parsed.success) return null;
      const { equipment, rates, eligibleCategories } = parsed.data.driver;
      const offset = input.offset ?? 0;
      const end = offset + 5;
      return {
        ...parsed.data,
        truncated:
          equipment.length > end ||
          rates.length > end ||
          eligibleCategories.length > end,
        driver: {
          ...parsed.data.driver,
          equipment: equipment.slice(offset, end),
          rates: rates.slice(offset, end),
          eligibleCategories: eligibleCategories.slice(offset, end),
        },
      };
    }
    case "invitation-create": {
      const parsed = fleetInvitationCreatedOutput.safeParse(raw);
      if (!parsed.success || !botUsername) return null;
      const url = new URL(`https://t.me/${botUsername}`);
      url.searchParams.set("start", `invite_${parsed.data.token}`);
      return telegramInvitationOutput.parse({
        url: url.href,
        expiresAt: parsed.data.invitation.expiresAt,
      });
    }
    case "invitation-accept": {
      const parsed = fleetInvitationJoinedOutput.safeParse(raw);
      return parsed.success ? parsed.data : null;
    }
    case "invitation-list": {
      const parsed = fleetInvitationListOutput.safeParse(raw);
      return parsed.success ? limitBotPage(parsed.data) : null;
    }
    default: {
      const schema =
        input.action === "equipment-list"
          ? fleetEquipmentListOutput
          : input.action === "driver-list"
            ? fleetDriverListOutput
            : fleetMyCompaniesOutput;
      const parsed = schema.safeParse(raw);
      return parsed.success ? limitBotPage(parsed.data) : null;
    }
  }
}

// Only the authenticated internal transport may invoke these commands.
// Actor and contact evidence must come from genuine Telegram updates;
// the bot must match contacts and callbacks to a live private prompt.
async function execute(
  pool: Pool,
  command: TelegramBotCommand,
  secret: string,
  geography?: GeographyReader,
  fleet?: FleetDirectory,
  botUsername?: string,
  equipment?: EquipmentDirectory,
  orders?: OrderDirectory,
): Promise<unknown> {
  const access = { channel: "bot" as const, actor: command.actor };
  switch (command.action) {
    case "order-regions": {
      const principal = await readBotPrincipal(pool, command.actor);
      if (
        !principal ||
        !orderCommandAllowed(principal, { action: "list", offset: 0 })
      )
        return null;
      if (!geography) throw new Error("Geography reader unavailable");
      const retry = await reserveOrderRequest(
        pool,
        secret,
        principal.userId,
        false,
      );
      if (retry !== null) return null;
      return limitBotPage(
        geographySearchOutput.parse(
          await geography.searchRegions(command.query, command.offset),
        ),
      );
    }
    case "order-command": {
      const principal = await readBotPrincipal(pool, command.actor);
      if (!principal || !orderCommandAllowed(principal, command.input))
        return null;
      if (
        command.source !==
        (principal.role === "COMPANY_OWNER" ? "COMPANY" : "MARKETPLACE")
      )
        return null;
      if (!orders) throw new Error("Order directory unavailable");
      const retry = await reserveOrderRequest(
        pool,
        secret,
        principal.userId,
        orderCommandWrites(command.input),
      );
      if (retry !== null) return null;
      const raw = await orders.executeOrder(principal, command.input);
      if (orderFailureOutput.safeParse(raw).success) return null;
      const result = orderSuccessOutput(command.input, raw);
      if (command.input.action === "read") {
        const detail = orderReadOutput.parse(result);
        const {
          contactName: _name,
          contactPhone: _phone,
          contactComment: _comment,
          ...order
        } = detail.order;
        return telegramOrderReadOutput.parse({
          ...detail,
          order: {
            ...order,
            lines: order.lines.slice(0, TELEGRAM_ORDER_MAX_POSITIONS),
          },
        });
      }
      return "items" in result && "hasMore" in result
        ? limitBotPage(result)
        : result;
    }
    case "fleet-categories": {
      const principal = await readBotPrincipal(pool, command.actor);
      if (principal?.role !== "COMPANY_OWNER") return null;
      if (!equipment) throw new Error("Equipment directory unavailable");
      const retry = await reserveCompanyRequest(
        pool,
        secret,
        principal.userId,
        false,
      );
      if (retry !== null) return null;
      const page = equipmentCategoryPage.parse(
        await equipment.listCategories(
          true,
          command.input.query,
          command.input.offset,
        ),
      );
      return {
        items: page.items.slice(0, 10),
        hasMore: page.hasMore || page.items.length > 10,
      };
    }
    case "fleet-maintenance": {
      const principal = await readBotPrincipal(pool, command.actor);
      if (principal?.role !== "COMPANY_OWNER") return null;
      if (!fleet) throw new Error("Fleet directory unavailable");
      if (!fleetCommandAllowed(principal, command.input)) return null;
      const retry = await reserveCompanyRequest(
        pool,
        secret,
        principal.userId,
        fleetCommandWrites(command.input),
      );
      if (retry !== null) return null;
      const raw: unknown = JSON.parse(
        JSON.stringify(await fleet.executeFleet(principal, command.input)),
      );
      const result = fleetMaintenanceCommandOutput.safeParse(raw);
      if (!result.success) return null;
      return "items" in result.data ? limitBotPage(result.data) : result.data;
    }
    case "fleet-calendar":
    case "fleet-list":
    case "fleet-card":
    case "fleet-invitation":
    case "fleet-mutation":
      return executeBotFleet(
        pool,
        command.actor,
        command.input,
        secret,
        fleet,
        botUsername,
      );
    case "account-state":
      return readTelegramBotAccountState(pool, command.actor);
    case "cabinet-read":
      return readTelegramBotCabinet(pool, command.actor);
    case "profile-update":
      return updatePersonalData(pool, { actor: command.actor }, command.input);
    case "username-change": {
      const result = await changeUsername(
        pool,
        { actor: command.actor },
        command.input.username,
        new Headers(),
      );
      return result.json();
    }
    case "claim": {
      const claimed = await claimTelegramBotRequest(
        pool,
        command.deepLink,
        command.actor,
        command.names,
      );
      return claimed
        ? {
            ...claimed,
            accountState: await readTelegramBotAccountState(
              pool,
              command.actor,
            ),
          }
        : null;
    }
    case "change-intent": {
      const claimed = await changeTelegramBotIntent(
        pool,
        command.requestId,
        command.actor,
        command.intent,
        command.names,
      );
      return claimed
        ? {
            ...claimed,
            accountState: await readTelegramBotAccountState(
              pool,
              command.actor,
            ),
          }
        : null;
    }
    case "contact":
      return saveTelegramBotContact(
        pool,
        command.requestId,
        command.actor,
        command.contact,
      );
    case "approve":
      return prepareTelegramBotApproval(pool, command.requestId, command.actor);
    case "reject":
      return rejectTelegramBotRequest(pool, command.requestId, command.actor);
    case "draft-begin-chat":
      return beginTelegramRegistrationInBot(
        pool,
        command.requestId,
        command.actor,
      );
    case "draft-begin":
      return beginTelegramRegistrationDraft(
        pool,
        command.requestId,
        command.actor,
        command.channel,
      );
    case "draft-begin-bot":
      return beginBotOnlyRegistrationDraft(
        pool,
        command.actor,
        command.contact,
        command.names,
      );
    case "draft-resume-browser":
      return resumeTelegramRegistrationInBrowser(
        pool,
        command.draftId,
        command.requestId,
        command.actor,
        command.revision,
      );
    case "draft-find":
      return findTelegramRegistrationDraft(pool, access);
    case "draft-suggest-username": {
      const current = await readTelegramRegistrationDraft(
        pool,
        command.draftId,
        access,
      );
      if (current?.channel !== "bot" || !current.firstName || !current.lastName)
        return null;
      return suggestUsername(pool, current.firstName, current.lastName);
    }
    case "draft-search-regions": {
      const current = await readTelegramRegistrationDraft(
        pool,
        command.draftId,
        access,
      );
      if (current?.channel !== "bot" || current.role !== "COMPANY_OWNER")
        return null;
      if (!geography) throw new Error("Geography reader unavailable");
      return geographySearchOutput.parse(
        await geography.searchRegions(command.query, command.offset),
      );
    }
    case "draft-read":
      return readTelegramRegistrationDraft(pool, command.draftId, access);
    case "draft-update":
      return updateTelegramRegistrationDraft(
        pool,
        command.draftId,
        access,
        command.mutation,
      );
    case "draft-complete":
      return completeTelegramRegistrationDraft(
        pool,
        command.draftId,
        access,
        command.revision,
      );
    case "draft-cancel":
      return cancelTelegramRegistrationDraft(
        pool,
        command.draftId,
        access,
        command.revision,
      );
  }
}

function json(body: unknown, status: number): Response {
  return Response.json(body, {
    status,
    headers: {
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    },
  });
}

export async function handleTelegramBotCommand(
  pool: Pool,
  payload: unknown,
  rateLimitSecret: string,
  geography?: GeographyReader,
  fleet?: FleetDirectory,
  botUsername?: string,
  equipment?: EquipmentDirectory,
  orders?: OrderDirectory,
): Promise<Response> {
  const parsed = telegramBotCommandInput.safeParse(payload);
  if (!parsed.success) return json({ code: "INVALID_REQUEST" }, 400);
  try {
    const retry = await reserveTelegramActorRequest(
      pool,
      rateLimitSecret,
      parsed.data.actor.userId,
    );
    if (retry !== null) {
      const response = json({ code: "RATE_LIMITED" }, 429);
      response.headers.set("retry-after", String(retry));
      return response;
    }
    const result = await execute(
      pool,
      parsed.data,
      rateLimitSecret,
      geography,
      fleet,
      botUsername,
      equipment,
      orders,
    );
    return json({ result }, 200);
  } catch {
    // No DB error details, proof values, request bodies or personal data.
    return json({ code: "AUTH_REQUEST_FAILED" }, 503);
  }
}
