import {
  adminLoginInput,
  adminSession,
  authBodies,
  companySettingsInput,
  deactivateAccountInput,
  documentCommandInput,
  documentCommandOutput,
  documentDownloadInput,
  documentSavedOutput,
  documentUploadInput,
  draftRegionIdsInput,
  emailChangeInput,
  emailChangeResponse,
  emailChangeTokenInput,
  equipmentCategoryAdminInput,
  equipmentCategoryAdminOutput,
  equipmentCategoryPage,
  equipmentCategorySearchInput,
  fleetCommandInput,
  fleetCommandOutput,
  geographySearchInput,
  geographySearchOutput,
  orderAttachmentCommandInput,
  orderAttachmentCommandOutput,
  orderAttachmentDownloadInput,
  orderAttachmentSavedOutput,
  orderAttachmentUploadInput,
  orderCommandInput,
  orderCommandOutput,
  ownedCompany,
  profileLocaleInput,
  profileSettingsInput,
  publicActiveSessions,
  publicCabinet,
  publicProfile,
  publicRole,
  publicSession,
  publicTelegramSettings,
  publicUsernameSettings,
  registrationEmailAddress,
  registrationEmailComplete,
  registrationEmailCompletionResponse,
  registrationEmailRead,
  registrationEmailStart,
  sessionAction,
  telegramBrowserCommandInput,
  telegramRegistrationCompletionResponse,
  usernameChangeInput,
  usernameInput,
  usernameRequest,
} from "@freight/auth/contracts";
import type {
  OpenAPIObject,
  OperationObject,
  ParameterObject,
  ResponseObject,
  SchemaObject,
} from "@nestjs/swagger";
import { z } from "zod";
import { openApiSchema } from "./zod-schema.js";

const success = z.object({ success: z.literal(true) });
const authError = z.object({
  code: z.string(),
  nextChangeAt: z.iso.datetime().optional(),
});
const publicSecurity: NonNullable<OperationObject["security"]> = [
  { publicSession: [] },
  { publicSecureSession: [] },
];
const adminSecurity: NonNullable<OperationObject["security"]> = [
  { adminSession: [] },
  { adminSecureSession: [] },
];
const binary: SchemaObject = { type: "string", format: "binary" };

function json(schema: z.ZodType, description = "Success"): ResponseObject {
  return {
    description,
    content: { "application/json": { schema: openApiSchema(schema) } },
  };
}

function errors(statuses: number[]): OperationObject["responses"] {
  const result: OperationObject["responses"] = {
    default: {
      description:
        "Other transport or validation failure; never exposes credential material.",
    },
  };
  for (const status of statuses) {
    result[status] = json(authError, "Request rejected");
    if (status === 429) {
      result[status] = {
        ...json(authError, "Rate limited"),
        headers: {
          "Retry-After": {
            description: "Seconds until retry, when returned by the handler",
            schema: { type: "integer", minimum: 1 },
          },
        },
      };
    }
  }
  return result;
}

interface Options {
  body?: z.ZodType;
  output?: z.ZodType;
  access?: "public" | "admin";
  statuses?: number[];
  description?: string;
  browser?: boolean;
  parameters?: ParameterObject[];
}

function operation(
  operationId: string,
  summary: string,
  options: Options = {},
): OperationObject {
  return {
    operationId,
    summary,
    tags: [options.browser ? "AuthBrowser" : "Auth"],
    ...(options.description ? { description: options.description } : {}),
    ...(options.access
      ? {
          security: options.access === "admin" ? adminSecurity : publicSecurity,
        }
      : {}),
    ...(options.parameters ? { parameters: options.parameters } : {}),
    ...(options.body
      ? {
          requestBody: {
            required: true,
            content: {
              "application/json": { schema: openApiSchema(options.body) },
            },
          },
        }
      : {}),
    responses: {
      200: json(options.output ?? success),
      ...errors(options.statuses ?? [400, 401, 403, 429, 503]),
    },
  };
}

function redirect(
  operationId: string,
  summary: string,
  status: number,
  parameters: ParameterObject[],
): OperationObject {
  return {
    operationId,
    summary,
    tags: ["AuthBrowser"],
    parameters,
    responses: {
      [status]: {
        description: "Browser navigation to the validated Web callback",
        headers: { Location: { schema: { type: "string", format: "uri" } } },
      },
      ...errors([400, 403, 404, 429, 503]),
    },
  };
}

function parameter(
  name: string,
  location: "query" | "path",
  required: boolean,
): ParameterObject {
  return { name, in: location, required, schema: { type: "string" } };
}

export function addAuthPaths(document: OpenAPIObject): void {
  document.components ??= {};
  document.components.securitySchemes = {
    ...document.components.securitySchemes,
    publicSession: {
      type: "apiKey",
      in: "cookie",
      name: "better-auth.session_token",
    },
    publicSecureSession: {
      type: "apiKey",
      in: "cookie",
      name: "__Secure-better-auth.session_token",
    },
    adminSession: {
      type: "apiKey",
      in: "cookie",
      name: "movaro-admin.session_token",
    },
    adminSecureSession: {
      type: "apiKey",
      in: "cookie",
      name: "__Secure-movaro-admin.session_token",
    },
  };
  document.tags ??= [];
  document.tags.push(
    {
      name: "Auth",
      description:
        "RD-04 preview routes; AUTH_ENABLED required. POST requires configured Web or Admin Origin; authenticated calls use the corresponding cookie.",
    },
    {
      name: "AuthBrowser",
      description:
        "Binary transfers, browser redirects and browser-bound Telegram commands. Use the existing Web bridge; these operations are documented but excluded from the generated JSON client.",
    },
  );
  const prefix = "/api/v1/auth";
  const add = (
    path: string,
    method: "get" | "post" | "delete",
    value: OperationObject,
  ) => {
    const full = prefix + path;
    const item = document.paths[full] ?? {};
    if (item[method]) throw new Error("Duplicate auth OpenAPI operation");
    item[method] = value;
    document.paths[full] = item;
  };
  add(
    "/company",
    "get",
    operation("getOwnedCompany", "Read own company", {
      output: ownedCompany,
      access: "public",
      statuses: [400, 401, 403, 404, 429, 503],
      description:
        "Requires an active company owner session. Includes disabled regions and blocked company status.",
    }),
  );
  add(
    "/company",
    "post",
    operation("updateOwnedCompanySettings", "Save own company settings", {
      body: companySettingsInput,
      output: ownedCompany,
      access: "public",
      statuses: [400, 401, 403, 404, 429, 503],
      description:
        "Owner session and Web Origin required. Full name and active RU region set replacement; blocked company writes denied. No owner ID or status input.",
    }),
  );
  add(
    "/fleet",
    "post",
    operation("executeFleetCommand", "Manage fleet, memberships and calendar", {
      body: fleetCommandInput,
      output: fleetCommandOutput,
      access: "public",
      statuses: [400, 401, 403, 404, 405, 409, 429, 503],
      description:
        "Requires a live public session and configured Web Origin. Owner commands are scoped to the owner's company. Drivers can accept invitations and read their own memberships and calendar. Calendar list uses UTC instants, at most 62 days and 50 events per page; foreign driver bookings expose only busy intervals. Unavailability writes require owner access and explicit timezone/offset; overlaps return 409. Dispatchers are denied. Maintenance, meter history and recurring rule commands require owner access; lists are bounded to 50 records per page, writes use stable IDs or revisions and conflicts return 409. Reads do not mutate business data. Invitation token returned only on creation; do not retry create commands automatically.",
    }),
  );
  add(
    "/orders",
    "post",
    operation("executeOrderCommand", "Manage own service orders", {
      body: orderCommandInput,
      output: orderCommandOutput,
      access: "public",
      statuses: [400, 401, 403, 404, 405, 409, 413, 429, 503],
      description:
        "Live owner or dispatcher session and configured Web Origin required. List/read/read-draft/history/labels are author-scoped. List supports optional labelId and archived boolean filters (default false). Summaries and detail include nullable archivedAt in UTC and up to 10 assigned labels. Archive-set takes id, revision and explicit archived boolean; only private drafts can transition. Conflicts return 409, an immediate matching replay is safe. Archive preserves ready files and history, blocks editing and fences pending uploads. Read-draft conflicts on an archived order. Labels returns up to 100 private labels, with assignedIds when an order ID is supplied. Label-create accepts a normalized non-empty name up to 48 UTF-16 units and one of GRAY, RED, AMBER, GREEN, BLUE or PURPLE. Repeated create with the same normalized name and color returns the existing label; a different color conflicts. Label-edit and label-delete require expectedName and expectedColor; stale values return 409. Label-set takes order ID, label ID and explicit assigned boolean; repeated identical assignment is safe. A label may be assigned to at most 10 labels on each order and each author may create at most 100 labels. Deleting a label atomically removes its assignments unless linked to an archived order; order revision, status and price remain unchanged. History returns up to 50 actions in descending revision order with current actor names and UTC timestamps; use nextBeforeRevision as beforeRevision for older entries. No private draft payload or actor ID in history. Notes lists up to 50 private author-scoped notes by descending creation time and ID; use nextBeforeId as beforeId. Note-create accepts a requestId and text up to 2000 UTF-16 units, replays the same normalized text or returns 409 for a different text. Notes include their own revision and nullable editedAt. Note-edit and note-delete require order ID, note ID and current note revision; edit also requires body. A stale revision returns 409. Repeated deletion with the original revision confirms the same result; deleted notes are excluded from lists. Notes never alter the order revision or enter marketplace data. Create-draft resolves a server-generated ID from an author-scoped requestId, replay returns current revision and status. Duplicate accepts a private source order ID, saved revision and requestId; creates a new draft with copied composition, schedule and company contacts, without copying notes, labels, attachments, history or submitted status. Original remains unchanged. Repeating the same request returns the current identity of the copy; reusing the key for another operation, source or source revision conflicts. Catalog and prices must be checked on save. Templates are private to the author; templates lists up to 50 metadata entries, template-create takes requestId, name and version-1 snapshot, template-rename and template-archive require revision, template-use creates a new independent draft from the specified template version with a retry requestId. Archived templates are excluded from lists and cannot create new drafts. Recurring series are author-private snapshots of a template version: series-list, series-template (private eligibility metadata), series-occurrences, series-create (requestId, templateId, templateRevision, settings) and series-change (id, revision, pause/resume/stop/edit). Daily, ISO weekdays or monthly day; calendar lead days 0–30. Occurrences contain only metadata and an optional independent draft ID. Scheduler records missed or ambiguous dates without publication or reservation. No automatic publication or reservation. Save-draft replaces a bounded version-1 editing snapshot on a matching draft revision, with no business reservations or calculated totals. Read-draft returns the private snapshot only for a draft. Categories reflect active fleet in the selected scope, not availability. Save replaces a complete existing draft or submits it; server-issued ID and numeric revision required, conflicts return 409. Quote calculates exact position and total prices without creating orders, checking catalog availability or reserving equipment. Costs are computed on the server. No marketplace publication or reservation. Private contacts only in company orders. Maximum request body 64 KiB.",
    }),
  );
  add(
    "/orders/attachments",
    "post",
    operation(
      "executeOrderAttachmentCommand",
      "List or remove own order attachments",
      {
        body: orderAttachmentCommandInput,
        output: orderAttachmentCommandOutput,
        access: "public",
        statuses: [400, 401, 403, 404, 405, 409, 413, 429, 503],
        description:
          "Live owner or dispatcher session and configured Web Origin required. Author-scoped list and removal; only published, non-removed attachments are listed. At most 10 attachments per order. Removal is idempotent and does not change order revision. No storage keys or public object URLs.",
      },
    ),
  );
  add(
    "/orders/attachments/upload",
    "post",
    operation("uploadOrderAttachment", "Upload private order attachment", {
      body: orderAttachmentUploadInput,
      output: orderAttachmentSavedOutput,
      access: "public",
      statuses: [400, 401, 403, 404, 405, 409, 413, 429, 503],
      description:
        "Author only. Canonical base64 of PDF/JPEG/PNG, decoded size at most 10 MiB. Stable client-generated UUID; duplicate ID conflicts. After an ambiguous response, inspect the attachment list before retrying. Pending reservations count towards the limit. No public object URL.",
    }),
  );
  const attachmentDownload = operation(
    "downloadOrderAttachment",
    "Download private order attachment",
    {
      body: orderAttachmentDownloadInput,
      access: "public",
      browser: true,
      statuses: [400, 401, 403, 404, 405, 409, 413, 429, 503],
      description:
        "Author only, with live session and Web Origin. Rechecks access after storage read. Returns a private binary attachment, not a public URL.",
    },
  );
  attachmentDownload.responses[200] = {
    description: "Private file attachment",
    headers: {
      "Content-Disposition": { schema: { type: "string" } },
      "Cache-Control": { schema: { type: "string" } },
    },
    content: {
      "application/pdf": { schema: binary },
      "image/jpeg": { schema: binary },
      "image/png": { schema: binary },
    },
  };
  add("/orders/attachments/download", "post", attachmentDownload);
  add(
    "/documents",
    "post",
    operation("executeDocumentCommand", "List or archive company documents", {
      body: documentCommandInput,
      output: documentCommandOutput,
      access: "public",
      statuses: [400, 401, 403, 404, 405, 409, 429, 503],
      description:
        "Live owner or driver session and Web Origin required. Lists expose only authorized metadata, at most 50 records; archiving requires the owner. No storage keys or pending uploads are exposed.",
    }),
  );
  add(
    "/documents/upload",
    "post",
    operation("uploadCompanyDocument", "Upload or replace a private document", {
      body: documentUploadInput,
      output: documentSavedOutput,
      access: "public",
      browser: true,
      statuses: [400, 401, 403, 404, 405, 409, 413, 429, 503],
      description:
        "Owner only. Canonical base64 of PDF/JPEG/PNG, decoded size at most 10 MiB. Stable document ID, optional replacement ID. A duplicate ID conflicts; after ambiguous failure inspect history before retrying. No public object URL.",
    }),
  );
  const download = operation(
    "downloadCompanyDocument",
    "Download private document",
    {
      body: documentDownloadInput,
      access: "public",
      browser: true,
      statuses: [400, 401, 403, 404, 405, 409, 429, 503],
      description:
        "Live authorized session and Web Origin required. Rechecks access after storage read. Returns an attachment, never a public object URL.",
    },
  );
  download.responses[200] = {
    description: "Private file attachment",
    headers: {
      "Content-Disposition": { schema: { type: "string" } },
      "Cache-Control": { schema: { type: "string" } },
    },
    content: {
      "application/pdf": { schema: binary },
      "image/jpeg": { schema: binary },
      "image/png": { schema: binary },
    },
  };
  add("/documents/download", "post", download);
  add(
    "/equipment-categories/search",
    "post",
    operation(
      "searchEquipmentCategories",
      "Search active equipment categories",
      {
        body: equipmentCategorySearchInput,
        output: equipmentCategoryPage,
        access: "public",
        statuses: [400, 401, 403, 429, 503],
      },
    ),
  );
  add(
    "/admin/equipment-categories",
    "post",
    operation(
      "manageEquipmentCategories",
      "Manage global equipment categories",
      {
        body: equipmentCategoryAdminInput,
        output: equipmentCategoryAdminOutput,
        access: "admin",
        statuses: [400, 401, 403, 404, 409, 429, 503],
        description:
          "Admin session and Origin required. Search includes disabled categories. Creation conflicts return 409; no delete operation.",
      },
    ),
  );
  add(
    "/geography/search",
    "post",
    operation("searchGeography", "Search active geography", {
      body: geographySearchInput,
      output: geographySearchOutput,
      statuses: [400, 401, 403, 404, 409, 429, 503],
      description:
        "Requires a valid public session or a browser-bound registration proof. Registration can read regions only. RegionId filters localities for signed-in accounts. Origin required.",
    }),
  );
  add(
    "/sign-in/email",
    "post",
    operation("signInEmail", "Sign in with email", {
      body: authBodies["/sign-in/email"],
      statuses: [400, 401, 403, 429, 500],
    }),
  );
  add(
    "/sign-out",
    "post",
    operation("signOut", "Sign out", {
      body: authBodies["/sign-out"],
    }),
  );
  add(
    "/get-session",
    "get",
    operation("getAuthSession", "Read public session", {
      output: publicSession.nullable(),
      statuses: [400, 403, 500],
      description:
        "Returns null without a session; never returns the session token.",
    }),
  );
  add(
    "/change-password",
    "post",
    operation("changePassword", "Change password", {
      body: authBodies["/change-password"],
      access: "public",
      description:
        "Verified email account required; other sessions are revoked.",
      statuses: [400, 401, 403, 429, 500],
    }),
  );
  add(
    "/request-password-reset",
    "post",
    operation("requestPasswordReset", "Send password reset link", {
      body: authBodies["/request-password-reset"],
      statuses: [400, 403, 429, 500, 503],
    }),
  );
  add(
    "/reset-password",
    "post",
    operation("resetPassword", "Reset password", {
      body: authBodies["/reset-password"],
      statuses: [400, 403, 429, 500],
    }),
  );
  add(
    "/reset-password/{token}",
    "get",
    redirect("followPasswordReset", "Follow password reset link", 302, [
      parameter("token", "path", true),
      parameter("callbackURL", "query", true),
    ]),
  );
  add(
    "/registration/email/start",
    "post",
    operation("startEmailRegistration", "Send registration link", {
      body: registrationEmailStart,
      statuses: [400, 403, 429, 503],
      description:
        "No account is created until mailbox ownership and registration are complete.",
    }),
  );
  add(
    "/registration/email/read",
    "post",
    operation("readEmailRegistration", "Read verified registration email", {
      body: registrationEmailRead,
      output: registrationEmailAddress,
      statuses: [400, 403, 409, 429, 503],
    }),
  );
  add(
    "/registration/email/complete",
    "post",
    operation("completeEmailRegistration", "Complete email registration", {
      body: registrationEmailComplete,
      output: registrationEmailCompletionResponse,
      statuses: [400, 403, 409, 429, 503],
      description:
        "Consumes proof atomically. signedIn reports whether the browser session was issued; false means the account was created and a fresh sign-in is required. companyName and regionIds required only for COMPANY_OWNER; birthDate cannot be in the future UTC.",
    }),
  );
  add(
    "/profile",
    "get",
    operation("getAuthProfile", "Read public profile", {
      output: publicProfile,
      access: "public",
      statuses: [400, 401, 403, 500],
      description: "Complete active public profile required.",
    }),
  );
  add(
    "/profile/settings",
    "post",
    operation("updateAuthProfile", "Update personal details", {
      body: profileSettingsInput,
      output: publicProfile,
      access: "public",
      statuses: [400, 401, 403, 500],
    }),
  );
  add(
    "/profile/locale",
    "get",
    operation("getProfileLocale", "Read preferred language", {
      output: profileLocaleInput,
      access: "public",
      statuses: [400, 401, 403, 429, 500, 503],
    }),
  );
  add(
    "/profile/locale",
    "post",
    operation("updateProfileLocale", "Update preferred language", {
      body: profileLocaleInput,
      output: profileLocaleInput,
      access: "public",
      statuses: [400, 401, 403, 429, 500, 503],
    }),
  );
  const photo = operation("getProfilePhoto", "Read private profile photo", {
    access: "public",
    browser: true,
    statuses: [400, 401, 403, 404, 409, 429, 503],
    description: "Active account with verified real email required.",
  });
  photo.responses[200] = {
    description: "Private normalized JPEG image",
    content: { "image/jpeg": { schema: binary } },
  };
  add("/profile/photo", "get", photo);
  const upload = operation(
    "uploadProfilePhoto",
    "Upload or replace profile photo",
    {
      access: "public",
      browser: true,
      statuses: [400, 401, 403, 409, 413, 415, 429, 503],
      description:
        "Raw JPEG or PNG bytes, up to 2 MiB, not multipart. Verified real email required.",
    },
  );
  upload.requestBody = {
    required: true,
    content: {
      "image/jpeg": { schema: binary },
      "image/png": { schema: binary },
    },
  };
  add("/profile/photo", "post", upload);
  add(
    "/profile/photo",
    "delete",
    operation("deleteProfilePhoto", "Delete profile photo", {
      access: "public",
      browser: true,
      statuses: [400, 401, 403, 429, 503],
    }),
  );
  add(
    "/username",
    "post",
    operation("checkOrSuggestUsername", "Check or suggest username", {
      body: usernameRequest,
      output: z.union([
        z.object({ available: z.boolean() }),
        z.object({ username: usernameInput }),
      ]),
      statuses: [400, 403, 429, 503],
    }),
  );
  add(
    "/username/settings",
    "get",
    operation("getUsernameSettings", "Read username settings", {
      output: publicUsernameSettings,
      access: "public",
      statuses: [400, 401, 403, 500],
    }),
  );
  add(
    "/username/settings",
    "post",
    operation("changeUsername", "Change username", {
      body: usernameChangeInput,
      output: publicUsernameSettings,
      access: "public",
      statuses: [400, 401, 403, 409, 500],
      description: "A changed username has a seven-day cooldown.",
    }),
  );
  add(
    "/sessions",
    "get",
    operation("getActiveSessions", "List active sessions", {
      output: publicActiveSessions,
      access: "public",
    }),
  );
  add(
    "/sessions",
    "post",
    operation("revokeActiveSessions", "Revoke session or other sessions", {
      body: sessionAction,
      access: "public",
      statuses: [400, 401, 403, 404, 409, 500, 503],
    }),
  );
  add(
    "/email/change",
    "post",
    operation("startEmailChange", "Start email change", {
      body: emailChangeInput,
      output: emailChangeResponse,
      access: "public",
      description: "Verified email and fresh session required.",
    }),
  );
  add(
    "/email/change/confirm",
    "post",
    operation("confirmEmailChange", "Confirm email change stage", {
      body: emailChangeTokenInput,
      output: emailChangeResponse,
      statuses: [400, 403, 429, 503],
    }),
  );
  add(
    "/account/deactivate",
    "post",
    operation("deactivateAccount", "Deactivate account", {
      body: deactivateAccountInput,
      access: "public",
      statuses: [400, 401, 403, 503],
    }),
  );
  add(
    "/telegram/status",
    "get",
    operation("getTelegramStatus", "Read Telegram availability", {
      output: z.object({ enabled: z.boolean() }),
      statuses: [400, 403],
    }),
  );
  const draft = z
    .strictObject({
      id: z.uuid(),
      channel: z.enum(["web", "bot"]),
      locale: z.enum(["ru", "en"]),
      revision: z.number().int().nonnegative(),
      expiresAt: z.iso.datetime(),
      firstName: z.string().nullable(),
      lastName: z.string().nullable(),
      role: publicRole.nullable(),
      birthDate: z.string().nullable(),
      companyName: z.string().nullable(),
      regionIds: draftRegionIdsInput,
      username: z.string().nullable(),
    })
    .nullable();
  add(
    "/telegram-bot/browser",
    "post",
    operation("telegramBrowserCommand", "Telegram bot browser command", {
      body: telegramBrowserCommandInput,
      browser: true,
      output: z.union([
        z.strictObject({
          requestId: z.uuid(),
          url: z.string().max(512),
          displayCode: z.string().regex(/^[0-9]{6}$/),
          expiresAt: z.iso.datetime(),
        }),
        z.strictObject({
          status: z
            .enum([
              "pending",
              "claimed",
              "approved",
              "rejected",
              "cancelled",
              "consumed",
              "expired",
            ])
            .nullable(),
        }),
        z.strictObject({ success: z.boolean() }),
        z.strictObject({ outcome: z.literal("logged-in") }),
        z.strictObject({ outcome: z.literal("linked") }),
        z.strictObject({
          outcome: z.literal("registration"),
          draftId: z.uuid(),
        }),
        z.strictObject({ draft }),
        z.strictObject({ draft, completed: z.boolean() }),
        z.strictObject({ username: usernameInput.nullable() }),
        ...telegramRegistrationCompletionResponse.options,
        z.strictObject({ completed: z.boolean() }),
      ]),
      statuses: [400, 401, 403, 404, 405, 409, 429, 503],
      description:
        "Start issues a browser-bound request. Subsequent commands require the matching HttpOnly browser cookie; confirm additionally requires the one-time return proof. Link requires a fresh credential session. Successful Web registration completion reports signedIn; false means a fresh sign-in is required. Chat completion never issues a browser session.",
    }),
  );
  add(
    "/telegram/settings",
    "get",
    operation("getTelegramSettings", "Read Telegram binding settings", {
      output: publicTelegramSettings,
      access: "public",
      statuses: [400, 401, 403, 503],
    }),
  );
  for (const [path, name] of [
    ["company-owner", "CompanyOwner"],
    ["dispatcher", "Dispatcher"],
    ["driver", "Driver"],
  ]) {
    add(
      `/cabinet/${path}`,
      "get",
      operation(`get${name}Cabinet`, `Read ${path} cabinet access`, {
        output: publicCabinet,
        access: "public",
        statuses: [400, 401, 403, 503],
      }),
    );
  }
  add(
    "/admin/sign-in/email",
    "post",
    operation("signInAdmin", "Sign in as platform administrator", {
      body: adminLoginInput,
      statuses: [400, 401, 403, 404, 429, 503],
    }),
  );
  add(
    "/admin/sign-out",
    "post",
    operation("signOutAdmin", "Sign out administrator", {
      body: z.strictObject({}),
      access: "admin",
      statuses: [400, 401, 403, 404, 429, 503],
    }),
  );
  add(
    "/admin/profile/locale",
    "get",
    operation("getAdminProfileLocale", "Read administrator language", {
      output: profileLocaleInput,
      access: "admin",
      statuses: [400, 401, 403, 404, 429, 503],
    }),
  );
  add(
    "/admin/profile/locale",
    "post",
    operation("updateAdminProfileLocale", "Update administrator language", {
      body: profileLocaleInput,
      output: profileLocaleInput,
      access: "admin",
      statuses: [400, 401, 403, 404, 429, 503],
    }),
  );
  add(
    "/admin/get-session",
    "get",
    operation("getAdminSession", "Read administrator session", {
      output: adminSession.nullable(),
      statuses: [400, 401, 403, 404, 503],
    }),
  );
}
