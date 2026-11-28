import { hashPassword } from "better-auth/crypto";
import type { Pool } from "pg";
import { isDeliverableEmail } from "./email.js";
import {
  createRegistrationEmailToken,
  REGISTRATION_EMAIL_TTL_SECONDS,
  registrationEmailProofHash,
} from "./registration-email-token.js";

function browserCookieName(origin: string): string {
  return origin.startsWith("https://")
    ? "__Host-movaro-registration-browser"
    : "movaro-registration-browser";
}

export function readRegistrationBrowser(
  headers: Headers,
  origin: string,
): string | null {
  const name = browserCookieName(origin);
  const values = (headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${name}=`));
  if (values.length !== 1) return null;
  const value = values[0]?.slice(name.length + 1);
  return value && registrationEmailProofHash(value) ? value : null;
}

export function registrationBrowserCookie(origin: string, browser: string) {
  if (!registrationEmailProofHash(browser))
    throw new Error("Invalid registration browser");
  const secure = origin.startsWith("https://") ? "; Secure" : "";
  return `${browserCookieName(origin)}=${browser}; Path=/; Max-Age=${REGISTRATION_EMAIL_TTL_SECONDS}; HttpOnly; SameSite=Lax${secure}`;
}

async function storeProof(
  pool: Pool,
  email: string,
  browser: string,
  passwordHash: string,
  locale: "ru" | "en",
) {
  const normalized = email.trim().toLowerCase();
  const browserHash = registrationEmailProofHash(browser);
  if (!isDeliverableEmail(normalized) || !browserHash || !passwordHash)
    throw new Error("Invalid registration proof");
  const { token, hash } = createRegistrationEmailToken();
  await pool.query(
    `INSERT INTO registration_email_proofs
       (token_hash, email, browser_hash, password_hash, locale, expires_at)
     VALUES ($1, $2, $3, $4, $5, clock_timestamp() + $6 * interval '1 second')`,
    [
      hash,
      normalized,
      browserHash,
      passwordHash,
      locale,
      REGISTRATION_EMAIL_TTL_SECONDS,
    ],
  );
  return token;
}

// The password is hashed using Better Auth's own credential algorithm.
// No account, role, profile or username is reserved before mailbox proof.
export async function issueRegistrationEmailProof(
  pool: Pool,
  email: string,
  browser: string,
  password: string,
  locale: "ru" | "en" = "ru",
) {
  return storeProof(pool, email, browser, await hashPassword(password), locale);
}

// Re-send only an unexpired draft belonging to this browser and address.
// Earlier links remain valid with the same hash if mail delivery fails.
export async function resendRegistrationEmailProof(
  pool: Pool,
  email: string,
  browser: string,
  locale: "ru" | "en",
) {
  const browserHash = registrationEmailProofHash(browser);
  if (!browserHash) return null;
  const result = await pool.query<{ password_hash: string }>(
    `SELECT password_hash FROM registration_email_proofs
     WHERE browser_hash = $1 AND email = $2 AND expires_at > clock_timestamp()
     ORDER BY expires_at DESC LIMIT 1`,
    [browserHash, email],
  );
  const passwordHash = result.rows[0]?.password_hash;
  return passwordHash
    ? storeProof(pool, email, browser, passwordHash, locale)
    : null;
}

// A link alone is not sufficient. The initiating browser is an independent
// capability, so clicking an unsolicited link cannot adopt an attacker's password.
export async function readRegistrationEmailProof(
  pool: Pool,
  token: unknown,
  browser: unknown,
) {
  const hash = registrationEmailProofHash(token);
  const browserHash = registrationEmailProofHash(browser);
  if (!hash || !browserHash) return null;
  const result = await pool.query<{ email: string }>(
    `SELECT email FROM registration_email_proofs
     WHERE token_hash = $1 AND browser_hash = $2 AND expires_at > clock_timestamp()`,
    [hash, browserHash],
  );
  return result.rows[0]?.email ?? null;
}
