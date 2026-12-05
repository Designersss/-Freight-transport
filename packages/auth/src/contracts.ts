import { z } from "zod";
import { isDeliverableEmail } from "./email.js";

const email = z
  .email()
  .transform((value) => value.toLowerCase())
  .refine(isDeliverableEmail);
export const PASSWORD_MIN_LENGTH = 6;
export const PASSWORD_MAX_LENGTH = 128;
const password = z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH);
export const profileLocale = z.enum(["ru", "en"]);
export const profileLocaleInput = z.strictObject({ locale: profileLocale });
const locale = profileLocale.default("ru");

export const publicSession = z.object({
  user: z.object({
    id: z.string(),
    name: z.string(),
    email: z.string().nullable(),
    emailVerified: z.boolean(),
  }),
  session: z.object({ expiresAt: z.string() }),
});

export const publicRole = z.enum(["COMPANY_OWNER", "DISPATCHER", "DRIVER"]);
const profileName = z.string().trim().min(1).max(200);
export const birthDateInput = z.iso
  .date()
  .refine(
    (value) =>
      value >= "0001-01-01" && value <= new Date().toISOString().slice(0, 10),
  );

export const companyNameInput = z
  .string()
  .refine((value) => !/\p{Cc}/u.test(value))
  .trim()
  .min(1)
  .max(200)
  .refine((value) => value.length <= 200);

const distinctRegionIds = (ids: string[]) =>
  new Set(ids.map((id) => id.toLowerCase())).size === ids.length;

export const companyRegionIdsInput = z
  .array(z.uuid())
  .min(1)
  .max(200)
  .refine(distinctRegionIds);

export const draftRegionIdsInput = z
  .array(z.uuid())
  .max(200)
  .refine(distinctRegionIds);

export const profileInput = z
  .strictObject({
    firstName: profileName,
    lastName: profileName,
    role: publicRole,
    birthDate: birthDateInput,
    companyName: companyNameInput.optional(),
    regionIds: companyRegionIdsInput.optional(),
  })
  .refine(
    (value) =>
      value.role === "COMPANY_OWNER"
        ? value.companyName !== undefined
        : value.companyName === undefined,
    { path: ["companyName"] },
  )
  .refine(
    (value) =>
      value.role === "COMPANY_OWNER"
        ? value.regionIds !== undefined
        : value.regionIds === undefined,
    { path: ["regionIds"] },
  );

export const publicCabinet = z.object({ role: publicRole });

export const deactivateAccountInput = z.strictObject({
  confirm: z.literal(true),
});

export const adminLoginInput = z.strictObject({
  email,
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});

export const adminSession = z.object({
  name: z.string(),
  role: z.literal("PLATFORM_ADMIN"),
  expiresAt: z.string(),
});

export const timeZoneInput = z
  .string()
  .max(100)
  .regex(/^[A-Za-z][A-Za-z0-9_+/-]*$/)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  });

export const profileSettingsInput = z.strictObject({
  firstName: profileName,
  lastName: profileName,
  birthDate: birthDateInput,
  timeZone: timeZoneInput.optional(),
});

export const publicProfile = z.object({
  firstName: profileName,
  lastName: profileName,
  role: publicRole,
  birthDate: birthDateInput,
  timeZone: timeZoneInput,
});

export const usernameInput = z
  .string()
  .trim()
  .regex(/^[A-Za-z][A-Za-z0-9_]{2,31}$/)
  .transform((value) => value.toLowerCase())
  .refine((value) => !["admin", "support", "movaro"].includes(value));

const sessionId = z.string().min(1).max(128);

export const sessionAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("revoke"), id: sessionId }),
  z.strictObject({ action: z.literal("revokeOthers") }),
]);

export const publicActiveSessions = z.object({
  sessions: z.array(
    z.object({
      id: sessionId,
      current: z.boolean(),
      createdAt: z.iso.datetime(),
      expiresAt: z.iso.datetime(),
      userAgent: z.string().max(256).nullable(),
    }),
  ),
  hasMore: z.boolean(),
});

export const emailChangeInput = z.strictObject({
  newEmail: email,
  locale,
});

export const emailChangeTokenInput = z.strictObject({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

export const emailChangeResponse = z.object({
  stage: z.enum(["old-sent", "new-sent", "completed"]),
});

export const telegramStartInput = z.strictObject({
  intent: z.enum(["login", "register", "link"]),
  locale: z.enum(["ru", "en"]),
});

export const publicTelegramSettings = z.object({
  linked: z.boolean(),
  canLink: z.boolean(),
  requiresFreshSession: z.boolean(),
});

export const usernameChangeInput = z.strictObject({ username: usernameInput });

export const publicUsernameSettings = z.object({
  username: usernameInput.nullable(),
  nextChangeAt: z.iso.datetime().nullable(),
});

export const usernameRequest = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("check"), username: usernameInput }),
  z.strictObject({
    action: z.literal("suggest"),
    firstName: profileName,
    lastName: profileName,
  }),
]);

export const registrationInput = z.strictObject({
  profile: profileInput,
  username: usernameInput,
});

export const registrationEmailStart = z.union([
  z.strictObject({ email, password }),
  z.strictObject({ email, resend: z.literal(true) }),
]);
export const registrationEmailRead = z.strictObject({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
export const registrationEmailComplete = registrationEmailRead.extend({
  registration: registrationInput,
  locale: profileLocale,
});
export const registrationEmailAddress = z.object({ email });
export const registrationEmailCompletionResponse = z.object({
  success: z.literal(true),
  signedIn: z.boolean(),
});

export const authBodies = {
  "/sign-in/email": z.strictObject({
    email,
    password,
  }),
  "/sign-out": z.strictObject({}),
  "/change-password": z.strictObject({
    currentPassword: password,
    newPassword: password,
  }),
  "/request-password-reset": z.strictObject({ email, locale }),
  "/reset-password": z.strictObject({
    token: z.string().min(1).max(512),
    newPassword: password,
  }),
};

export const telegramDraftChannel = z.enum(["web", "bot"]);
const editInput = z.strictObject({
  action: z.literal("edit"),
  revision: z.number().int().min(0).max(2_147_483_646),
  firstName: profileSettingsInput.shape.firstName.optional(),
  lastName: profileSettingsInput.shape.lastName.optional(),
  role: publicRole.optional(),
  birthDate: birthDateInput.optional(),
  companyName: companyNameInput.nullable().optional(),
  regionIds: draftRegionIdsInput.optional(),
  username: usernameInput.optional(),
});
export const telegramDraftMutationInput = z.discriminatedUnion("action", [
  editInput,
  z.strictObject({
    action: z.literal("switch"),
    revision: z.number().int().min(0).max(2_147_483_646),
    channel: telegramDraftChannel,
  }),
]);

const requestId = z.uuid();
const draftId = z.uuid();
const revision = z.number().int().min(0).max(2_147_483_646);
export const telegramBrowserCapability = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/);

export const telegramBrowserCommandInput = z.discriminatedUnion("action", [
  telegramStartInput.extend({ action: z.literal("start") }),
  z.strictObject({ action: z.literal("status"), requestId }),
  z.strictObject({ action: z.literal("cancel"), requestId }),
  z.strictObject({
    action: z.literal("confirm"),
    requestId,
    proof: telegramBrowserCapability,
  }),
  z.strictObject({ action: z.literal("finish"), requestId }),
  z.strictObject({ action: z.literal("draft-find") }),
  z.strictObject({ action: z.literal("draft-state"), draftId }),
  z.strictObject({
    action: z.literal("draft-update"),
    draftId,
    mutation: telegramDraftMutationInput,
  }),
  z.strictObject({ action: z.literal("draft-suggest-username"), draftId }),
  z.strictObject({
    action: z.literal("draft-complete"),
    draftId,
    revision,
    locale: profileLocale,
  }),
  z.strictObject({ action: z.literal("draft-cancel"), draftId, revision }),
  z.strictObject({ action: z.literal("draft-completion"), draftId }),
]);

export const telegramRegistrationCompletionResponse = z.discriminatedUnion(
  "outcome",
  [
    z.strictObject({ outcome: z.literal("created"), signedIn: z.boolean() }),
    z.strictObject({
      outcome: z.enum([
        "invalid",
        "denied",
        "username-taken",
        "identity-taken",
      ]),
    }),
  ],
);

export type TelegramBrowserCommand = z.infer<
  typeof telegramBrowserCommandInput
>;

export const geographySearchInput = z.strictObject({
  access: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("session") }),
    registrationEmailRead.extend({ type: z.literal("email") }),
    z.strictObject({ type: z.literal("telegram"), draftId: z.uuid() }),
  ]),
  query: z
    .string()
    .trim()
    .max(100)
    .refine((value) => !value.includes("\0")),
  offset: z.number().int().min(0).max(10000),
  regionId: z.uuid().optional(),
});

export const geographySearchOutput = z.object({
  items: z
    .array(
      z.union([
        z.object({ id: z.uuid(), name: z.string(), countryCode: z.string() }),
        z.object({ id: z.uuid(), name: z.string(), regionId: z.uuid() }),
      ]),
    )
    .max(200),
  hasMore: z.boolean(),
});

export const equipmentCategorySearchInput = z.strictObject({
  query: geographySearchInput.shape.query.refine(
    (value) => value.length <= 100,
  ),
  offset: geographySearchInput.shape.offset,
});

const equipmentCategoryName = z
  .string()
  .max(120)
  .refine(
    (value) => value.length <= 120 && !!value.trim() && !/\p{Cc}/u.test(value),
  );

const equipmentCategoryNames = z.strictObject({
  nameRu: equipmentCategoryName,
  nameEn: equipmentCategoryName,
});

export const equipmentCategoryAdminInput = z.discriminatedUnion("action", [
  equipmentCategorySearchInput.extend({ action: z.literal("search") }),
  equipmentCategoryNames.extend({ action: z.literal("create") }),
  equipmentCategoryNames.extend({
    action: z.literal("rename"),
    id: z.uuid(),
  }),
  z.strictObject({
    action: z.literal("set-active"),
    id: z.uuid(),
    active: z.boolean(),
  }),
]);

export const equipmentCategoryOutput = z.strictObject({
  id: z.uuid(),
  nameRu: z.string(),
  nameEn: z.string(),
  active: z.boolean(),
});

export const equipmentCategoryPage = z.strictObject({
  items: z.array(equipmentCategoryOutput).max(100),
  hasMore: z.boolean(),
});

export const equipmentCategoryAdminOutput = z.discriminatedUnion("outcome", [
  equipmentCategoryPage.extend({ outcome: z.literal("page") }),
  z.strictObject({
    outcome: z.literal("saved"),
    category: equipmentCategoryOutput,
  }),
]);

export const companySettingsInput = z.strictObject({
  name: companyNameInput,
  regionIds: companyRegionIdsInput,
});

export const ownedCompany = z.strictObject({
  id: z.uuid(),
  name: companyNameInput,
  status: z.enum(["ACTIVE", "BLOCKED"]),
  regions: z.array(
    z.strictObject({
      id: z.uuid(),
      name: z.string(),
      countryCode: z.string(),
      active: z.boolean(),
    }),
  ),
});

export {
  DOCUMENT_MAX_BYTES,
  DOCUMENT_UPLOAD_BODY_LIMIT,
  type DocumentDirectory,
  type DocumentReservationInput,
  type DocumentSubject,
  documentCommandInput,
  documentCommandOutput,
  documentDownloadInput,
  documentOutput,
  documentSavedOutput,
  documentUploadInput,
} from "./document-contracts.js";
export {
  type FleetActor,
  type FleetCalendarCommand,
  type FleetCommand,
  type FleetDirectory,
  type FleetFailure,
  fleetAvailabilityOutput,
  fleetCalendarCommandInput,
  fleetCalendarCommandOutput,
  fleetCalendarListOutput,
  fleetCommandAllowed,
  fleetCommandInput,
  fleetCommandOutput,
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
  fleetUnavailabilityCreatedOutput,
} from "./fleet-contracts.js";
export {
  fleetMaintenanceListOutput,
  fleetMaintenanceMetersOutput,
  fleetMaintenanceReadOutput,
  fleetMaintenanceRulesOutput,
} from "./maintenance-contracts.js";
export {
  ORDER_ATTACHMENT_UPLOAD_BODY_LIMIT,
  type OrderAttachmentDirectory,
  type OrderAttachmentReservationInput,
  orderAttachmentCommandInput,
  orderAttachmentCommandOutput,
  orderAttachmentDownloadInput,
  orderAttachmentOutput,
  orderAttachmentSavedOutput,
  orderAttachmentUploadInput,
} from "./order-attachment-contracts.js";
export {
  ORDER_COMMAND_BODY_LIMIT,
  type OrderCommand,
  type OrderDirectory,
  type OrderFailure,
  orderArchiveSavedOutput,
  orderCategoriesOutput,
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
  orderOccurrencesOutput,
  orderQuoteInput,
  orderQuoteOutput,
  orderReadOutput,
  orderSavedOutput,
  orderSaveInput,
  orderSeriesChangedOutput,
  orderSeriesCreatedOutput,
  orderSeriesListOutput,
  orderSeriesSettings,
  orderSeriesSummary,
  orderSeriesTemplateOutput,
  orderTariffInput,
  orderTemplateChangedOutput,
  orderTemplateCreatedOutput,
  orderTemplatesOutput,
} from "./order-contracts.js";
