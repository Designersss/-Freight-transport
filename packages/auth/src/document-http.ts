import { type PrivateStorage, validateFile } from "@freight/storage";
import type { Pool } from "pg";
import { z } from "zod";
import type { EmailAuth } from "./auth.js";
import { type AuthConfig, telegramEnabled } from "./config.js";
import {
  DOCUMENT_MAX_BYTES,
  DOCUMENT_UPLOAD_BODY_LIMIT,
  type DocumentDirectory,
  documentCommandInput,
  documentCommandOutput,
  documentDownloadInput,
  documentOutput,
  documentSavedOutput,
  documentUploadInput,
} from "./document-contracts.js";
import { reserveDocumentRequest } from "./mail-rate-limit.js";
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
  document: documentOutput,
});

async function boundedJson(request: Request, limit: number): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) return null;
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks, size).toString("utf8"));
  } catch {
    return null;
  } finally {
    await reader.cancel();
  }
}

export async function handleDocuments(
  request: Request,
  config: AuthConfig,
  auth: EmailAuth,
  pool: Pool,
  directory: DocumentDirectory,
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
        return fail(409, "FLEET_CONFLICT");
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
      (actor.role !== "COMPANY_OWNER" && actor.role !== "DRIVER") ||
      (operation === "upload" && actor.role !== "COMPANY_OWNER")
    ) {
      return fail(403, "AUTH_REQUEST_FAILED");
    }
    const raw = await boundedJson(
      request,
      operation === "upload" ? DOCUMENT_UPLOAD_BODY_LIMIT : 16_384,
    );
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

    if (operation === "command") {
      const parsed = documentCommandInput.safeParse(raw);
      if (!parsed.success) return fail(400, "INVALID_REQUEST");
      const command = parsed.data;
      if (command.action === "archive" && actor.role !== "COMPANY_OWNER")
        return fail(403, "AUTH_REQUEST_FAILED");
      const result =
        command.action === "list"
          ? await directory.listDocuments(
              actor.userId,
              command.companyId,
              command.subject,
              command.offset,
            )
          : await directory.archiveDocument(
              actor.userId,
              command.subject,
              command.id,
            );
      return (
        rejected(result) ??
        Response.json(documentCommandOutput.parse(result), { headers })
      );
    }

    if (operation === "download") {
      const parsed = documentDownloadInput.safeParse(raw);
      if (!parsed.success) return fail(400, "INVALID_REQUEST");
      const id = parsed.data.id;
      const result = await directory.readDocumentFile(actor.userId, id);
      const error = rejected(result);
      if (error) return error;
      const current = file.parse(result);
      if (current.document.id !== id) return fail(503, "AUTH_REQUEST_FAILED");
      const stored = await storage.get(current.storageKey);
      if (
        stored.contentType !== current.document.contentType ||
        stored.bytes.byteLength !== current.document.byteSize
      ) {
        return fail(503, "AUTH_REQUEST_FAILED");
      }
      const latestActor = await readPrincipal();
      if (!latestActor || latestActor.role !== actor.role)
        return fail(403, "AUTH_REQUEST_FAILED");
      const latest = await directory.readDocumentFile(actor.userId, id);
      const latestError = rejected(latest);
      if (latestError) return latestError;
      const checked = file.parse(latest);
      if (
        checked.document.id !== id ||
        checked.storageKey !== current.storageKey ||
        checked.document.byteSize !== stored.bytes.byteLength ||
        checked.document.contentType !== stored.contentType
      ) {
        return fail(409, "FLEET_CONFLICT");
      }
      const suffix = {
        "application/pdf": "pdf",
        "image/jpeg": "jpg",
        "image/png": "png",
      }[stored.contentType];
      headers.set("content-type", stored.contentType);
      headers.set(
        "content-disposition",
        `attachment; filename="document.${suffix}"`,
      );
      headers.set("content-security-policy", "sandbox; default-src 'none'");
      return new Response(new Uint8Array(stored.bytes), { headers });
    }

    const parsed = documentUploadInput.safeParse(raw);
    if (!parsed.success) return fail(400, "INVALID_REQUEST");
    const { id, subject, metadata, contentType, base64, replacesId } =
      parsed.data;
    const bytes = Buffer.from(base64, "base64");
    if (
      bytes.byteLength > DOCUMENT_MAX_BYTES ||
      bytes.toString("base64") !== base64 ||
      replacesId === id
    ) {
      return fail(400, "INVALID_REQUEST");
    }
    try {
      validateFile(contentType, bytes);
    } catch {
      return fail(400, "INVALID_REQUEST");
    }
    const before = await readPrincipal();
    if (before?.role !== "COMPANY_OWNER")
      return fail(403, "AUTH_REQUEST_FAILED");
    const result = await directory.reserveDocument(actor.userId, {
      id,
      subject,
      metadata,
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
      return fail(409, "FLEET_CONFLICT");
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
    if (latest?.role !== "COMPANY_OWNER")
      return fail(403, "AUTH_REQUEST_FAILED");
    const published = await directory.publishDocument(
      actor.userId,
      subject,
      {
        id,
        storageKey: stored.key,
        contentType: stored.contentType,
        byteSize: stored.size,
      },
      replacesId,
    );
    // Never delete the object on an ambiguous commit result; the durable
    // pending reservation is reconciled by the cleanup worker.
    return (
      rejected(published) ??
      Response.json(documentSavedOutput.parse(published), { headers })
    );
  } catch {
    return fail(503, "AUTH_REQUEST_FAILED");
  }
}
