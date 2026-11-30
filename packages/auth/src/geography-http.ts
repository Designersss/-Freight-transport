import type { Pool } from "pg";
import type { z } from "zod";
import type { EmailAuth } from "./auth.js";
import { type AuthConfig, telegramEnabled } from "./config.js";
import { geographySearchInput, geographySearchOutput } from "./contracts.js";
import { reserveGeographyRequest } from "./mail-rate-limit.js";
import {
  readRegistrationBrowser,
  readRegistrationEmailProof,
} from "./registration-email-proof.js";
import { readTelegramBrowserCookie } from "./telegram-browser-http.js";
import { readTelegramRegistrationDraft } from "./telegram-registration-draft.js";
import { readAuthSession, readVerifiedSession } from "./verified-session.js";

type SearchOutput = z.infer<typeof geographySearchOutput>;

export interface GeographyReader {
  searchRegions(query: string, offset: number): Promise<SearchOutput>;
  searchLocalities(
    regionId: string,
    query: string,
    offset: number,
  ): Promise<SearchOutput>;
}

export async function handleGeographySearch(
  request: Request,
  config: AuthConfig,
  auth: EmailAuth,
  pool: Pool,
  geography: GeographyReader,
): Promise<Response> {
  const headers = new Headers({
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  });
  const fail = (status: number, code: string) =>
    Response.json({ code }, { status, headers });

  // Registration proofs stay in the body, never in the query string.
  if (request.method !== "POST") return fail(405, "METHOD_NOT_ALLOWED");
  if (request.headers.get("origin") !== config.AUTH_WEB_ORIGIN)
    return fail(403, "INVALID_ORIGIN");
  if (
    new URL(request.url).search ||
    request.headers.get("content-type")?.split(";")[0] !== "application/json"
  )
    return fail(400, "INVALID_REQUEST");
  const parsed = geographySearchInput.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return fail(400, "INVALID_REQUEST");
  const { access, query, offset, regionId } = parsed.data;

  try {
    const retry = await reserveGeographyRequest(
      pool,
      config.AUTH_SECRET,
      request.headers.get("x-movaro-client-ip"),
    );
    if (retry !== null) {
      headers.set("retry-after", String(retry));
      return fail(429, "RATE_LIMITED");
    }

    if (access.type === "session") {
      const session = await readVerifiedSession(
        request,
        config,
        auth,
        headers,
        pool,
      );
      if (session instanceof Response) return session;
    } else {
      const session = await readAuthSession(request, config, auth, headers);
      if (!(session instanceof Response)) return fail(409, "AUTH_REQUEST_FAILED");
      if (session.status !== 401) return session;

      if (access.type === "email") {
        const browser = readRegistrationBrowser(
          request.headers,
          config.AUTH_WEB_ORIGIN,
        );
        const email = await readRegistrationEmailProof(pool, access.token, browser);
        if (!email) return fail(403, "AUTH_REQUEST_FAILED");
        const existing = await pool.query(
          'SELECT id FROM "user" WHERE email = $1',
          [email],
        );
        if (existing.rowCount) return fail(409, "AUTH_REQUEST_FAILED");
      } else {
        if (!telegramEnabled(config)) return fail(404, "NOT_FOUND");
        const draft = await readTelegramRegistrationDraft(pool, access.draftId, {
          channel: "web",
          browserCapability: readTelegramBrowserCookie(request.headers),
        });
        if (draft?.channel !== "web" || draft.role !== "COMPANY_OWNER")
          return fail(403, "AUTH_REQUEST_FAILED");
      }
      // Registration currently selects regions only.
      if (regionId !== undefined) return fail(403, "AUTH_REQUEST_FAILED");
    }

    const result =
      regionId === undefined
        ? await geography.searchRegions(query, offset)
        : await geography.searchLocalities(regionId, query, offset);
    return Response.json(geographySearchOutput.parse(result), { headers });
  } catch {
    return fail(503, "AUTH_REQUEST_FAILED");
  }
}
