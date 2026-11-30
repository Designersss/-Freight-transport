import type { Pool } from "pg";
import { handleAdminAuth } from "./admin-auth.js";
import type { EmailAuth } from "./auth.js";
import type { AuthConfig } from "./config.js";
import {
  adminSession,
  equipmentCategoryAdminInput,
  equipmentCategoryAdminOutput,
  equipmentCategoryPage,
  equipmentCategorySearchInput,
} from "./contracts.js";
import type { EquipmentDirectory } from "./equipment-directory.js";
import { reserveEquipmentRequest } from "./mail-rate-limit.js";
import { readVerifiedSession } from "./verified-session.js";

export async function handleEquipmentDirectory(
  request: Request,
  config: AuthConfig,
  auth: EmailAuth,
  pool: Pool,
  directory: EquipmentDirectory,
  admin: boolean,
): Promise<Response> {
  const headers = new Headers({
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  });
  const fail = (status: number, code: string) =>
    Response.json({ code }, { status, headers });

  if (request.method !== "POST") return fail(405, "METHOD_NOT_ALLOWED");
  const origin = admin ? config.AUTH_ADMIN_ORIGIN : config.AUTH_WEB_ORIGIN;
  if (!origin || request.headers.get("origin") !== origin)
    return fail(403, "INVALID_ORIGIN");
  if (
    new URL(request.url).search ||
    request.headers.get("content-type")?.split(";")[0] !== "application/json"
  )
    return fail(400, "INVALID_REQUEST");

  try {
    const retry = await reserveEquipmentRequest(
      pool,
      config.AUTH_SECRET,
      request.headers.get("x-movaro-client-ip"),
      admin,
    );
    if (retry !== null) {
      headers.set("retry-after", String(retry));
      return fail(429, "RATE_LIMITED");
    }

    if (!admin) {
      const session = await readVerifiedSession(
        request,
        config,
        auth,
        headers,
        pool,
      );
      if (session instanceof Response) return session;
      const parsed = equipmentCategorySearchInput.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) return fail(400, "INVALID_REQUEST");
      const { query, offset } = parsed.data;
      return Response.json(
        equipmentCategoryPage.parse(
          await directory.listCategories(true, query, offset),
        ),
        { headers },
      );
    }

    // Reuse the isolated Admin session handler, including live role and expiry checks.
    const sessionHeaders = new Headers(request.headers);
    sessionHeaders.delete("content-length");
    sessionHeaders.delete("content-type");
    const session = await handleAdminAuth(
      new Request(
        new URL("/api/v1/auth/admin/get-session", config.AUTH_BASE_URL),
        {
          headers: sessionHeaders,
        },
      ),
      config,
      auth,
      pool,
    );
    if (!session.ok) return session;
    const principal: unknown = await session.json();
    if (principal === null) return fail(401, "AUTH_REQUIRED");
    if (!adminSession.safeParse(principal).success)
      return fail(403, "AUTH_REQUEST_FAILED");

    const parsed = equipmentCategoryAdminInput.safeParse(
      await request.json().catch(() => null),
    );
    if (!parsed.success) return fail(400, "INVALID_REQUEST");
    const command = parsed.data;
    if (command.action === "search") {
      const page = await directory.listCategories(
        false,
        command.query,
        command.offset,
      );
      return Response.json(
        equipmentCategoryAdminOutput.parse({ ...page, outcome: "page" }),
        { headers },
      );
    }
    const result =
      command.action === "create"
        ? await directory.createCategory(command)
        : command.action === "rename"
          ? await directory.renameCategory(command.id, command)
          : await directory.setCategoryActive(command.id, command.active);
    if (result.outcome === "conflict") return fail(409, "CATEGORY_CONFLICT");
    if (result.outcome === "not-found") return fail(404, "NOT_FOUND");
    return Response.json(equipmentCategoryAdminOutput.parse(result), {
      headers,
    });
  } catch {
    return fail(503, "AUTH_REQUEST_FAILED");
  }
}
