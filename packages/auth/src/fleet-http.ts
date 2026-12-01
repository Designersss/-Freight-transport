import type { Pool } from "pg";
import { z } from "zod";
import type { EmailAuth } from "./auth.js";
import { type AuthConfig, telegramEnabled } from "./config.js";
import {
  type FleetDirectory,
  fleetCommandAllowed,
  fleetCommandInput,
  fleetCommandOutput,
  fleetCommandWrites,
} from "./fleet-contracts.js";
import { reserveCompanyRequest } from "./mail-rate-limit.js";
import { readPublicPrincipal } from "./public-principal.js";
import { readAuthSession } from "./verified-session.js";

const failure = z.object({
  outcome: z.enum([
    "invalid",
    "invalid-category",
    "denied",
    "not-found",
    "archived",
    "membership-exists",
    "conflict",
  ]),
});

// All commands require a live public session and an allowed role.
export async function handleFleet(
  request: Request,
  config: AuthConfig,
  auth: EmailAuth,
  pool: Pool,
  directory: FleetDirectory,
): Promise<Response> {
  const headers = new Headers({
    "cache-control": "no-store",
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
    request.headers.get("content-type")?.split(";")[0] !== "application/json"
  )
    return fail(400, "INVALID_REQUEST");

  try {
    const session = await readAuthSession(request, config, auth, headers);
    if (session instanceof Response) return session;
    const principal = await readPublicPrincipal(
      pool,
      { userId: session.user.id, sessionId: session.session.id },
      telegramEnabled(config),
    );
    if (!principal) return fail(403, "AUTH_REQUEST_FAILED");
    const parsed = fleetCommandInput.safeParse(
      await request.json().catch(() => null),
    );
    if (!parsed.success) return fail(400, "INVALID_REQUEST");
    if (!fleetCommandAllowed(principal, parsed.data))
      return fail(403, "AUTH_REQUEST_FAILED");

    const retry = await reserveCompanyRequest(
      pool,
      config.AUTH_SECRET,
      principal.userId,
      fleetCommandWrites(parsed.data),
    );
    if (retry !== null) {
      headers.set("retry-after", String(retry));
      return fail(429, "RATE_LIMITED");
    }
    const result = await directory.executeFleet(principal, parsed.data);
    const rejected = failure.safeParse(result);
    if (rejected.success) {
      switch (rejected.data.outcome) {
        case "invalid":
        case "invalid-category":
          return fail(400, "INVALID_REQUEST");
        case "denied":
          return fail(403, "AUTH_REQUEST_FAILED");
        case "not-found":
          return fail(404, "NOT_FOUND");
        case "archived":
        case "membership-exists":
        case "conflict":
          return fail(409, "FLEET_CONFLICT");
      }
    }
    const serialized: unknown = JSON.parse(JSON.stringify(result));
    return Response.json(fleetCommandOutput.parse(serialized), { headers });
  } catch {
    return fail(503, "AUTH_REQUEST_FAILED");
  }
}
