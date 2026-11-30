import type { PoolClient } from "pg";
import { eligibleAccount } from "./active-account.js";
import {
  type TelegramBotActor,
  activeBotAccount,
  privateTelegramActor,
} from "./telegram-bot-requests.js";

export type SettingsAccess =
  | { userId: string; sessionId: string }
  | { actor: TelegramBotActor };

// Resolve and recheck the account under the same locks for either channel.
// Only trusted server adapters construct this access object.
export async function lockSettingsAccount(
  client: PoolClient,
  access: SettingsAccess,
): Promise<string | null> {
  const bot = "actor" in access;
  if (bot && !privateTelegramActor(access.actor)) return null;
  const scope =
    "actor" in access
      ? `FROM "account" a JOIN "user" u ON u.id = a."userId"
         JOIN user_profiles p ON p.user_id = u.id
         WHERE a."providerId" = 'telegram' AND a."accountId" = 'bot:' || $1
           AND (${activeBotAccount})`
      : eligibleAccount;
  const params =
    "actor" in access
      ? [access.actor.userId]
      : [access.userId, access.sessionId];
  const locked = await client.query(
    `SELECT u.id ${scope} FOR UPDATE OF u, p, ${bot ? "a" : "s"}`,
    params,
  );
  if (!locked.rowCount) return null;
  const checked = await client.query<{ id: string }>(
    `SELECT u.id ${scope}`,
    params,
  );
  return checked.rows[0]?.id ?? null;
}
