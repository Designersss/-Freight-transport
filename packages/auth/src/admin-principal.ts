import type { Pool } from "pg";
import { profileLocaleInput } from "./contracts.js";

const adminAccount = 'FROM "user" u JOIN user_profiles p ON p.user_id = u.id';
const adminEligibility = `WHERE u.id = $1 AND p.role = 'PLATFORM_ADMIN' AND p.status = 'ACTIVE'
    AND u."emailVerified" AND u.email NOT LIKE '%.invalid'
    AND EXISTS (
      SELECT 1 FROM "account" a WHERE a."userId" = u.id
        AND a."providerId" = 'credential' AND a.password IS NOT NULL AND a.password <> ''
    )`;
const adminSessionAccount = `${adminAccount}
  JOIN "session" s ON s."userId" = u.id
  ${adminEligibility}
  AND s.id = $2 AND s."adminSession" AND s."expiresAt" > clock_timestamp()`;

export async function canUseAdminSession(pool: Pool, userId: string) {
  const result = await pool.query(
    `SELECT u.id ${adminAccount} ${adminEligibility}`,
    [userId],
  );
  return result.rowCount === 1;
}

export async function readAdminPrincipal(
  pool: Pool,
  userId: string,
  sessionId: string,
) {
  const result = await pool.query<{
    name: string;
    expiresAt: Date;
    locale: unknown;
  }>(`SELECT u.name, s."expiresAt", p.locale ${adminSessionAccount}`, [
    userId,
    sessionId,
  ]);
  return result.rows[0] ?? null;
}

export async function updateAdminLocale(
  pool: Pool,
  userId: string,
  sessionId: string,
  locale: "ru" | "en",
) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const identity = [userId, sessionId];
    const locked = await client.query(
      `SELECT u.id ${adminSessionAccount} FOR UPDATE OF u, p, s`,
      identity,
    );
    const eligible = locked.rowCount
      ? await client.query(`SELECT u.id ${adminSessionAccount}`, identity)
      : null;
    if (!eligible?.rowCount) {
      await client.query("ROLLBACK");
      return null;
    }
    const result = await client.query(
      `UPDATE user_profiles SET locale = $2, updated_at = clock_timestamp()
       WHERE user_id = $1 RETURNING locale`,
      [userId, locale],
    );
    const value = profileLocaleInput.parse(result.rows[0]);
    await client.query("COMMIT");
    return value;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
