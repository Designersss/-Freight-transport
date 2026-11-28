import { type IncomingMessage, request } from "node:http";
import type { TelegramBotCommand } from "@freight/auth/telegram-bot-internal";
import { z } from "zod";
import type { BotConfig } from "./config.js";

export interface BotInternalApi {
  send<T>(command: TelegramBotCommand, result: z.ZodType<T>): Promise<T>;
}

async function postJson(
  endpoint: URL,
  secret: string,
  body: string,
): Promise<unknown> {
  // Native fetch adds Sec-Fetch-Mode, which the internal route rejects.
  // Use a direct, non-redirecting HTTP request without browser headers.
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const outgoing = request(
      endpoint,
      {
        method: "POST",
        agent: false,
        headers: {
          authorization: `Bearer ${secret}`,
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
        },
        signal: AbortSignal.timeout(8000),
      },
      resolve,
    );
    outgoing.on("error", reject);
    outgoing.end(body);
  });
  if (response.statusCode !== 200) {
    response.destroy();
    throw new Error("Internal request rejected");
  }

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response) {
    if (!Buffer.isBuffer(chunk)) throw new Error("Invalid internal response");
    size += chunk.length;
    if (size > 64 * 1024) throw new Error("Internal response too large");
    chunks.push(chunk);
  }
  if (!response.complete) throw new Error("Incomplete internal response");
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function createBotInternalApi(config: BotConfig): BotInternalApi {
  const endpoint = new URL(
    "/internal/telegram-bot",
    config.TELEGRAM_BOT_API_ORIGIN,
  );
  return {
    async send(command, result) {
      try {
        const response = await postJson(
          endpoint,
          config.AUTH_TELEGRAM_BOT_INTERNAL_SECRET,
          JSON.stringify(command),
        );
        const parsed = z.strictObject({ result }).safeParse(response);
        if (!parsed.success) throw new Error("Invalid internal response");
        return parsed.data.result;
      } catch {
        // Never expose request bodies, service secrets or upstream URLs.
        throw new Error("Telegram internal API unavailable");
      }
    },
  };
}
