import type { Pool } from "pg";
import type { EmailAuth } from "./auth.js";
import type { CompanyDirectory } from "./company-directory.js";
import { type AuthConfig, telegramEnabled } from "./config.js";
import { companySettingsInput, ownedCompany } from "./contracts.js";
import { reserveCompanyRequest } from "./mail-rate-limit.js";
import { hasPublicRole, readPublicPrincipal } from "./public-principal.js";
import { readAuthSession } from "./verified-session.js";

export async function handleOwnedCompany(
  request: Request,
  config: AuthConfig,
  auth: EmailAuth,
  pool: Pool,
  directory: CompanyDirectory,
): Promise<Response> {
  const headers = new Headers({
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  });
  const fail = (status: number, code: string) =>
    Response.json({ code }, { status, headers });

  const write = request.method === "POST";
  if (!write && request.method !== "GET") {
    headers.set("allow", "GET, POST");
    return fail(405, "METHOD_NOT_ALLOWED");
  }
  if (new URL(request.url).search) return fail(400, "INVALID_REQUEST");
  if (write && request.headers.get("origin") !== config.AUTH_WEB_ORIGIN)
    return fail(403, "INVALID_ORIGIN");
  if (
    write &&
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
    if (!principal || !hasPublicRole(principal, "COMPANY_OWNER"))
      return fail(403, "AUTH_REQUEST_FAILED");

    const retry = await reserveCompanyRequest(
      pool,
      config.AUTH_SECRET,
      principal.userId,
      write,
    );
    if (retry !== null) {
      headers.set("retry-after", String(retry));
      return fail(429, "RATE_LIMITED");
    }

    if (!write) {
      const company = await directory.readCompany(principal.userId);
      if (!company) return fail(404, "NOT_FOUND");
      return Response.json(ownedCompany.parse(company), { headers });
    }
    const input = companySettingsInput.safeParse(
      await request.json().catch(() => null),
    );
    if (!input.success) return fail(400, "INVALID_REQUEST");

    const result = await directory.updateCompany(principal.userId, input.data);
    switch (result.outcome) {
      case "saved":
        return Response.json(ownedCompany.parse(result.company), { headers });
      case "invalid-name":
        return fail(400, "INVALID_REQUEST");
      case "invalid-regions":
        return fail(400, "INVALID_REGIONS");
      case "blocked":
        return fail(403, "COMPANY_BLOCKED");
      case "denied":
        return fail(403, "AUTH_REQUEST_FAILED");
      case "not-found":
        return fail(404, "NOT_FOUND");
    }
  } catch {
    return fail(503, "AUTH_REQUEST_FAILED");
  }
}
