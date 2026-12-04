import { type PrivateStorage, validateFile } from "@freight/storage";
import type { Pool } from "pg";
import { z } from "zod";
import type { EmailAuth } from "./auth.js";
import { boundedJson } from "./bounded-json.js";
import { type AuthConfig, telegramEnabled } from "./config.js";
import { DOCUMENT_MAX_BYTES } from "./document-contracts.js";
import { reserveDocumentRequest } from "./mail-rate-limit.js";
import {
  ORDER_ATTACHMENT_UPLOAD_BODY_LIMIT,
  type OrderAttachmentDirectory,
  orderAttachmentCommandInput,
  orderAttachmentCommandOutput,
  orderAttachmentDownloadInput,
  orderAttachmentOutput,
  orderAttachmentSavedOutput,
  orderAttachmentUploadInput,
} from "./order-attachment-contracts.js";
import { readPublicPrincipal } from "./public-principal.js";
import { readAuthSession } from "./verified-session.js";

const failure = z.strictObject({
  outcome: z.enum(["invalid", "denied", "not-found", "conflict"]),
});
const reservation = z.strictObject({
  outcome: z.literal("reserved"),
  id: z.uuid(),
  storageKey: z
    .string()
    .regex(
      /^files\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    ),
  expiresAt: z.iso.datetime(),
});
const file = z.strictObject({
  outcome: z.literal("found"),
  storageKey: reservation.shape.storageKey,
  attachment: orderAttachmentOutput,
});

export async function handleOrderAttachments(
  request: Request,
  config: AuthConfig,
  auth: EmailAuth,
  pool: Pool,
  directory: OrderAttachmentDirectory,
  storage: PrivateStorage,
  operation: "command" | "upload" | "download",
): Promise<Response> {
  const headers = new Headers({
    "cache-control": "private, no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  });
  const fail = (status: number, code: string) =>
    Response.json({ code }, { status, headers });

  function rejected(result: unknown) {
    const parsed = failure.safeParse(result);
    if (!parsed.success) return null;
    switch (parsed.data.outcome) {
      case "invalid":
        return fail(400, "INVALID_REQUEST");
      case "denied":
        return fail(403, "AUTH_REQUEST_FAILED");
      case "not-found":
        return fail(404, "NOT_FOUND");
      case "conflict":
        return fail(409, "ORDER_CONFLICT");
    }
  }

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
    const identity = {
      userId: session.user.id,
      sessionId: session.session.id,
    };
    const readPrincipal = () =>
      readPublicPrincipal(pool, identity, telegramEnabled(config));
    const actor = await readPrincipal();
    if (
      !actor ||
      (actor.role !== "COMPANY_OWNER" && actor.role !== "DISPATCHER")
    ) {
      return fail(403, "AUTH_REQUEST_FAILED");
    }
    const retry = await reserveDocumentRequest(
      pool,
      config.AUTH_SECRET,
      actor.userId,
      operation,
    );
    if (retry !== null) {
      headers.set("retry-after", String(retry));
      return fail(429, "RATE_LIMITED");
    }

    const raw = await boundedJson(
      request,
      operation === "upload" ? ORDER_ATTACHMENT_UPLOAD_BODY_LIMIT : 16_384,
    );

    if (operation === "command") {
      const parsed = orderAttachmentCommandInput.safeParse(raw);
      if (!parsed.success) return fail(400, "INVALID_REQUEST");
      const command = parsed.data;
      const result =
        command.action === "list"
          ? await directory.listAttachments(actor.userId, command.orderId)
          : await directory.removeAttachment(
              actor.userId,
              command.orderId,
              command.id,
            );
      const error = rejected(result);
      if (error) return error;
      const output = orderAttachmentCommandOutput.parse(result);
      if (
        (command.action === "list" && output.outcome !== "found") ||
        (command.action === "remove" &&
          (output.outcome !== "removed" ||
            output.id !== command.id.toLowerCase()))
      ) {
        return fail(503, "AUTH_REQUEST_FAILED");
      }
      return Response.json(output, { headers });
    }

    if (operation === "download") {
      const parsed = orderAttachmentDownloadInput.safeParse(raw);
      if (!parsed.success) return fail(400, "INVALID_REQUEST");
      const orderId = parsed.data.orderId.toLowerCase();
      const id = parsed.data.id.toLowerCase();
      const result = await directory.readAttachmentFile(
        actor.userId,
        orderId,
        id,
      );
      const error = rejected(result);
      if (error) return error;
      const current = file.parse(result);
      if (current.attachment.id !== id) return fail(503, "AUTH_REQUEST_FAILED");
      const stored = await storage.get(current.storageKey);
      if (
        stored.contentType !== current.attachment.contentType ||
        stored.bytes.byteLength !== current.attachment.byteSize
      ) {
        return fail(503, "AUTH_REQUEST_FAILED");
      }
      const latestActor = await readPrincipal();
      if (!latestActor || latestActor.role !== actor.role)
        return fail(403, "AUTH_REQUEST_FAILED");
      const latest = await directory.readAttachmentFile(
        actor.userId,
        orderId,
        id,
      );
      const latestError = rejected(latest);
      if (latestError) return latestError;
      const checked = file.parse(latest);
      if (
        checked.attachment.id !== id ||
        checked.storageKey !== current.storageKey ||
        checked.attachment.byteSize !== stored.bytes.byteLength ||
        checked.attachment.contentType !== stored.contentType
      ) {
        return fail(409, "ORDER_CONFLICT");
      }
      const suffix = {
        "application/pdf": "pdf",
        "image/jpeg": "jpg",
        "image/png": "png",
      }[stored.contentType];
      headers.set("content-type", stored.contentType);
      headers.set(
        "content-disposition",
        `attachment; filename="attachment.${suffix}"`,
      );
      headers.set("content-security-policy", "sandbox; default-src 'none'");
      return new Response(new Uint8Array(stored.bytes), { headers });
    }

    const parsed = orderAttachmentUploadInput.safeParse(raw);
    if (!parsed.success) return fail(400, "INVALID_REQUEST");
    const { fileName, contentType, base64 } = parsed.data;
    const id = parsed.data.id.toLowerCase();
    const orderId = parsed.data.orderId.toLowerCase();
    const bytes = Buffer.from(base64, "base64");
    if (
      bytes.byteLength > DOCUMENT_MAX_BYTES ||
      bytes.toString("base64") !== base64
    ) {
      return fail(400, "INVALID_REQUEST");
    }
    try {
      validateFile(contentType, bytes);
    } catch {
      return fail(400, "INVALID_REQUEST");
    }
    const before = await readPrincipal();
    if (before?.role !== actor.role)
      return fail(403, "AUTH_REQUEST_FAILED");
    const result = await directory.reserveAttachment(actor.userId, {
      id,
      orderId,
      fileName,
      contentType,
      byteSize: bytes.byteLength,
    });
    const error = rejected(result);
    if (error) return error;
    const pending = reservation.parse(result);
    // Keep a generous margin relative to the storage adapter's 15s timeout.
    if (
      pending.id !== id ||
      Date.parse(pending.expiresAt) <= Date.now() + 30_000
    )
      return fail(409, "ORDER_CONFLICT");
    const stored = await storage.putReserved(
      pending.storageKey,
      bytes,
      contentType,
    );
    if (
      stored.key !== pending.storageKey ||
      stored.contentType !== contentType ||
      stored.size !== bytes.byteLength
    ) {
      return fail(503, "AUTH_REQUEST_FAILED");
    }
    const latest = await readPrincipal();
    if (latest?.role !== actor.role)
      return fail(403, "AUTH_REQUEST_FAILED");
    const published = await directory.publishAttachment(actor.userId, {
      id,
      orderId,
      storageKey: stored.key,
      contentType: stored.contentType,
      byteSize: stored.size,
    });
    // Never delete the object on an ambiguous commit result; the durable
    // pending reservation is reconciled by the cleanup worker.
    const publishError = rejected(published);
    if (publishError) return publishError;
    const output = orderAttachmentSavedOutput.parse(published);
    if (output.id !== id) return fail(503, "AUTH_REQUEST_FAILED");
    return Response.json(output, { headers });
  } catch {
    return fail(503, "AUTH_REQUEST_FAILED");
  }
}
