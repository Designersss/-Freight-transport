import type { Pool } from "pg";
import { eligibleAccount } from "./active-account.js";
import type { EmailAuth } from "./auth.js";
import type { AuthConfig } from "./config.js";
import { profileLocaleInput } from "./contracts.js";
import { readVerifiedSession } from "./verified-session.js";

export async function handleProfileLocale(
  request: Request,
  config: AuthConfig,
  auth: EmailAuth,
  pool: Pool,
): Promise<Response> {
  const headers = new Headers({
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
  });
  const fail = (status: number, code: string) =>
    Response.json({ code }, { status, headers });

  if (request.method !== "GET" && request.method !== "POST")
    return fail(405, "METHOD_NOT_ALLOWED");
  if (new URL(request.url).search) return fail(400, "INVALID_REQUEST");
  if (request.method === "POST") {
    if (request.headers.get("origin") !== config.AUTH_WEB_ORIGIN)
      return fail(403, "INVALID_ORIGIN");
    if (
      request.headers.get("content-type")?.split(";")[0] !== "application/json"
    )
      return fail(400, "INVALID_REQUEST");
  }

  try {
    const session = await readVerifiedSession(
      request,
      config,
      auth,
      headers,
      pool,
    );
    if (session instanceof Response) return session;
    const identity = [session.user.id, session.session.id];
    const query = `${eligibleAccount} AND u.username IS NOT NULL AND NOT s."adminSession"`;
    if (request.method === "GET") {
      const result = await pool.query(`SELECT p.locale ${query}`, identity);
      if (!result.rows[0]) return fail(403, "AUTH_REQUEST_FAILED");
      return Response.json(profileLocaleInput.parse(result.rows[0]), {
        headers,
      });
    }
    const input = profileLocaleInput.safeParse(
      await request.json().catch(() => null),
    );
    if (!input.success) return fail(400, "INVALID_REQUEST");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const locked = await client.query(
        `SELECT u.id ${query} FOR UPDATE OF u, p, s`,
        identity,
      );
      const eligible = locked.rowCount
        ? await client.query(`SELECT u.id ${query}`, identity)
        : null;
      if (!eligible?.rowCount) {
        await client.query("ROLLBACK");
        return fail(403, "AUTH_REQUEST_FAILED");
      }
      const result = await client.query(
        `UPDATE user_profiles SET locale = $2, updated_at = clock_timestamp()
         WHERE user_id = $1 RETURNING locale`,
        [session.user.id, input.data.locale],
      );
      const value = profileLocaleInput.parse(result.rows[0]);
      await client.query("COMMIT");
      return Response.json(value, { headers });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } catch {
    return fail(500, "AUTH_REQUEST_FAILED");
  }
}
