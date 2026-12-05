import type { Pool } from "pg";
import { z } from "zod";
import type { EmailAuth } from "./auth.js";
import { boundedJson } from "./bounded-json.js";
import { type AuthConfig, telegramEnabled } from "./config.js";
import { reserveOrderRequest } from "./mail-rate-limit.js";
import {
  ORDER_COMMAND_BODY_LIMIT,
  type OrderCommand,
  type OrderDirectory,
  orderArchiveSavedOutput,
  orderCategoriesOutput,
  orderCommandAllowed,
  orderCommandInput,
  orderCommandWrites,
  orderDraftCreatedOutput,
  orderDraftReadOutput,
  orderDraftSavedOutput,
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
  orderQuoteOutput,
  orderReadOutput,
  orderSavedOutput,
  orderSeriesChangedOutput,
  orderSeriesCreatedOutput,
  orderSeriesListOutput,
  orderSeriesTemplateOutput,
  orderTemplateChangedOutput,
  orderTemplateCreatedOutput,
  orderTemplatesOutput,
} from "./order-contracts.js";
import { readPublicPrincipal } from "./public-principal.js";
import { readAuthSession } from "./verified-session.js";

export const orderFailureOutput = z.strictObject({
  outcome: z.enum([
    "invalid",
    "invalid-catalog",
    "denied",
    "not-found",
    "conflict",
  ]),
});

export function orderSuccessOutput(command: OrderCommand, result: unknown) {
  switch (command.action) {
    case "list": {
      const list = orderListOutput.parse(result);
      if (
        list.items.some(
          (item) => Boolean(item.archivedAt) !== Boolean(command.archived),
        )
      ) {
        throw new Error("Unexpected archive scope");
      }
      return list;
    }
    case "archive-set": {
      const saved = orderArchiveSavedOutput.parse(result);
      if (
        saved.id !== command.id.toLowerCase() ||
        Boolean(saved.archivedAt) !== command.archived ||
        (saved.revision !== command.revision &&
          saved.revision !== command.revision + 1)
      ) {
        throw new Error("Unexpected archive transition");
      }
      return saved;
    }
    case "read":
      return orderReadOutput.parse(result);
    case "labels": {
      const labels = orderLabelsOutput.parse(result);
      if (command.id === undefined && labels.assignedIds.length !== 0) {
        throw new Error("Unexpected assigned labels");
      }
      return labels;
    }
    case "label-create":
      return orderLabelCreatedOutput.parse(result);
    case "label-edit": {
      const updated = orderLabelUpdatedOutput.parse(result);
      if (updated.label.id !== command.labelId.toLowerCase()) {
        throw new Error("Unexpected label update");
      }
      return updated;
    }
    case "label-delete": {
      const deleted = orderLabelDeletedOutput.parse(result);
      if (deleted.id !== command.labelId.toLowerCase()) {
        throw new Error("Unexpected label deletion");
      }
      return deleted;
    }
    case "label-set": {
      const assigned = orderLabelAssignmentOutput.parse(result);
      if (
        assigned.orderId !== command.id.toLowerCase() ||
        assigned.labelId !== command.labelId.toLowerCase() ||
        assigned.assigned !== command.assigned
      ) {
        throw new Error("Unexpected label assignment");
      }
      return assigned;
    }
    case "history":
      return orderHistoryOutput.parse(result);
    case "notes":
      return orderNotesOutput.parse(result);
    case "note-create":
      return orderNoteCreatedOutput.parse(result);
    case "note-edit": {
      const updated = orderNoteUpdatedOutput.parse(result);
      if (
        updated.id !== command.noteId.toLowerCase() ||
        (updated.revision !== command.revision &&
          updated.revision !== command.revision + 1)
      ) {
        throw new Error("Unexpected note update");
      }
      return updated;
    }
    case "note-delete": {
      const deleted = orderNoteDeletedOutput.parse(result);
      if (
        deleted.id !== command.noteId.toLowerCase() ||
        deleted.revision !== command.revision + 1
      ) {
        throw new Error("Unexpected note deletion");
      }
      return deleted;
    }
    case "categories":
      return orderCategoriesOutput.parse(result);
    case "quote":
      return orderQuoteOutput.parse(result);
    case "create-draft":
      return orderDraftCreatedOutput.parse(result);
    case "duplicate": {
      const copy = orderDraftCreatedOutput.parse(result);
      if (copy.id === command.id.toLowerCase()) {
        throw new Error("Duplicate resolved to original order");
      }
      return copy;
    }
    case "templates":
      return orderTemplatesOutput.parse(result);
    case "template-create": {
      const created = orderTemplateCreatedOutput.parse(result);
      if (
        created.template.id !== command.requestId.toLowerCase() ||
        created.template.revision !== 0
      )
        throw new Error("Unexpected template identity");
      return created;
    }
    case "template-rename":
    case "template-archive": {
      const saved = orderTemplateChangedOutput.parse(result);
      if (
        saved.id !== command.id.toLowerCase() ||
        saved.revision !== command.revision + 1
      )
        throw new Error("Unexpected template revision");
      return saved;
    }
    case "template-use":
      return orderDraftCreatedOutput.parse(result);
    case "series-template": {
      const preview = orderSeriesTemplateOutput.parse(result);
      if (preview.template.id !== command.id.toLowerCase())
        throw new Error("Unexpected template identity");
      return preview;
    }
    case "series-list":
      return orderSeriesListOutput.parse(result);
    case "series-occurrences": {
      const occurrences = orderOccurrencesOutput.parse(result);
      if (occurrences.series.id !== command.id.toLowerCase())
        throw new Error("Unexpected series identity");
      return occurrences;
    }
    case "series-create": {
      const created = orderSeriesCreatedOutput.parse(result);
      if (
        created.series.id !== command.requestId.toLowerCase() ||
        created.series.templateId !== command.templateId.toLowerCase() ||
        created.series.templateRevision !== command.templateRevision ||
        created.series.revision !== 0
      )
        throw new Error("Unexpected series creation");
      return created;
    }
    case "series-change": {
      const saved = orderSeriesChangedOutput.parse(result);
      if (
        saved.series.id !== command.id.toLowerCase() ||
        saved.series.revision !== command.revision + 1
      )
        throw new Error("Unexpected series revision");
      return saved;
    }
    case "read-draft":
      return orderDraftReadOutput.parse(result);
    case "save-draft":
      return orderDraftSavedOutput.parse(result);
    case "save":
      return orderSavedOutput.parse(result);
  }
}

export async function handleOrders(
  request: Request,
  config: AuthConfig,
  auth: EmailAuth,
  pool: Pool,
  directory: OrderDirectory,
): Promise<Response> {
  const headers = new Headers({
    "cache-control": "private, no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  });
  const fail = (status: number, code: string) =>
    Response.json({ code }, { status, headers });

  if (request.method !== "POST") {
    headers.set("allow", "POST");
    return fail(405, "METHOD_NOT_ALLOWED");
  }
  if (request.headers.get("origin") !== config.AUTH_WEB_ORIGIN)
    return fail(403, "INVALID_ORIGIN");
  if (
    new URL(request.url).search ||
    request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
    (request.headers.has("content-encoding") &&
      request.headers.get("content-encoding") !== "identity")
  ) {
    return fail(400, "INVALID_REQUEST");
  }

  try {
    const session = await readAuthSession(request, config, auth, headers);
    if (session instanceof Response) return session;
    const principal = await readPublicPrincipal(
      pool,
      { userId: session.user.id, sessionId: session.session.id },
      telegramEnabled(config),
    );
    if (
      !principal ||
      (principal.role !== "COMPANY_OWNER" && principal.role !== "DISPATCHER")
    ) {
      return fail(403, "AUTH_REQUEST_FAILED");
    }
    const parsed = orderCommandInput.safeParse(
      await boundedJson(request, ORDER_COMMAND_BODY_LIMIT),
    );
    if (!parsed.success) return fail(400, "INVALID_REQUEST");
    const command = parsed.data;
    if (!orderCommandAllowed(principal, command))
      return fail(403, "AUTH_REQUEST_FAILED");

    const retry = await reserveOrderRequest(
      pool,
      config.AUTH_SECRET,
      principal.userId,
      orderCommandWrites(command),
    );
    if (retry !== null) {
      headers.set("retry-after", String(retry));
      return fail(429, "RATE_LIMITED");
    }
    const result = await directory.executeOrder(principal, command);
    const rejected = orderFailureOutput.safeParse(result);
    if (rejected.success) {
      switch (rejected.data.outcome) {
        case "invalid":
        case "invalid-catalog":
          return fail(400, "INVALID_REQUEST");
        case "denied":
          return fail(403, "AUTH_REQUEST_FAILED");
        case "not-found":
          return fail(404, "NOT_FOUND");
        case "conflict":
          return fail(409, "ORDER_CONFLICT");
      }
    }
    return Response.json(orderSuccessOutput(command, result), { headers });
  } catch {
    return fail(503, "AUTH_REQUEST_FAILED");
  }
}
