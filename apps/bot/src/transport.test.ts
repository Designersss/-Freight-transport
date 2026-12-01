import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { type BotConfig, parseBotConfig } from "./config.js";
import { createBotInternalApi } from "./internal-api.js";
import { pollTelegram } from "./polling.js";
import type { TelegramTransport } from "./telegram.js";
import { welcomeBanner } from "./welcome-banner.js";

const env = {
  NODE_ENV: "test",
  TELEGRAM_BOT_TOKEN: "123456:synthetic-token-for-tests",
  AUTH_TELEGRAM_BOT_INTERNAL_SECRET: "a".repeat(64),
  TELEGRAM_BOT_API_ORIGIN: "http://127.0.0.1:4000",
  AUTH_WEB_ORIGIN: "https://movaro.test",
} satisfies BotConfig;

describe("bot brand assets", () => {
  it("uses the approved Orvano avatar as its welcome photo", () => {
    const hash = createHash("sha256").update(welcomeBanner).digest("hex");
    expect(hash).toBe(
      "f32db69bcc1157dedf8e130f869e8b753bad4ab5753775278dd63c7190d839d1",
    );
  });
});

describe("bot config", () => {
  it("only accepts a loopback API and an HTTPS Web origin", () => {
    expect(parseBotConfig(env)).toEqual(env);
    for (const override of [
      { TELEGRAM_BOT_API_ORIGIN: "https://attacker.example" },
      { TELEGRAM_BOT_API_ORIGIN: "http://127.0.0.1:4000/path" },
      { TELEGRAM_BOT_API_ORIGIN: "http://127.0.0.1:4000@attacker.example" },
      { AUTH_WEB_ORIGIN: "http://movaro.test" },
      { AUTH_TELEGRAM_BOT_INTERNAL_SECRET: "invalid" },
      { NODE_ENV: "production" },
    ]) {
      expect(() => parseBotConfig({ ...env, ...override })).toThrow();
    }
  });
});

async function withServer(
  handler: RequestListener,
  run: (config: BotConfig) => Promise<void>,
): Promise<void> {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Expected TCP address");
    await run({
      ...env,
      TELEGRAM_BOT_API_ORIGIN: `http://127.0.0.1:${address.port}`,
    });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    });
  }
}

describe("internal bot client", () => {
  const command = {
    action: "draft-find",
    actor: { chatType: "private", chatId: "123456", userId: "123456" },
  } as const;

  it("sends a direct local HTTP request without browser headers", async () => {
    const received: unknown[] = [];
    await withServer(
      (request, response) => {
        let body = "";
        request.setEncoding("utf8");
        request.on("data", (chunk: string) => {
          body += chunk;
        });
        request.on("end", () => {
          received.push({
            method: request.method,
            url: request.url,
            authorization: request.headers.authorization,
            contentType: request.headers["content-type"],
            browserHeaders: Object.keys(request.headers).filter(
              (name) =>
                name.startsWith("sec-fetch-") ||
                name === "origin" ||
                name === "cookie",
            ),
            body: JSON.parse(body),
          });
          response.setHeader("content-type", "application/json");
          response.end('{"result":null}');
        });
      },
      async (config) => {
        expect(
          await createBotInternalApi(config).send(command, z.null()),
        ).toBeNull();
      },
    );
    expect(received).toEqual([
      {
        method: "POST",
        url: "/internal/telegram-bot",
        authorization: `Bearer ${env.AUTH_TELEGRAM_BOT_INTERNAL_SECRET}`,
        contentType: "application/json",
        browserHeaders: [],
        body: command,
      },
    ]);
  });

  it.each([
    { status: 403, body: env.AUTH_TELEGRAM_BOT_INTERNAL_SECRET },
    { status: 200, body: "{" },
    { status: 200, body: '{"result":"invalid"}' },
    { status: 200, body: '{"result":null,"extra":true}' },
    { status: 200, body: "x".repeat(65537) },
    { status: 302, body: "" },
  ])(
    "rejects unsuccessful or malformed responses",
    async ({ status, body }) => {
      let calls = 0;
      await withServer(
        (request, response) => {
          calls++;
          request.resume();
          response.writeHead(status, { location: "/must-not-follow" });
          response.end(body);
        },
        async (config) => {
          await expect(
            createBotInternalApi(config).send(command, z.null()),
          ).rejects.toThrow("Telegram internal API unavailable");
        },
      );
      expect(calls).toBe(1);
    },
  );

  it("sanitizes a disconnected transport", async () => {
    await withServer(
      (request) => request.socket.destroy(),
      async (config) => {
        await expect(
          createBotInternalApi(config).send(command, z.null()),
        ).rejects.toThrow("Telegram internal API unavailable");
      },
    );
  });
});

describe("long polling", () => {
  it("serializes updates, skips duplicates and advances after an uncertain mutation", async () => {
    const shutdown = new AbortController();
    const seen: number[] = [];
    const offsets: (number | undefined)[] = [];
    const report = vi.fn();
    const telegram: TelegramTransport = {
      async getUpdates(offset) {
        offsets.push(offset);
        if (offset === undefined) {
          return [
            { update_id: 3 },
            { update_id: 1 },
            { update_id: 1 },
            { update_id: 2 },
          ];
        }
        shutdown.abort();
        return [];
      },
      sendMessage: vi.fn(async () => 1),
      editScreen: vi.fn(async () => true),
      deleteMessages: vi.fn(async () => undefined),
      answerCallback: vi.fn(async () => undefined),
    };
    await pollTelegram(
      telegram,
      async ({ update_id }) => {
        seen.push(update_id);
        if (update_id === 2) throw new Error("uncertain mutation");
      },
      shutdown.signal,
      report,
    );
    expect(seen).toEqual([1, 2, 3]);
    expect(offsets).toEqual([undefined, 4]);
    expect(report).toHaveBeenCalledExactlyOnceWith("update-failed");
  });

  it("releases an acknowledged offset after an empty response", async () => {
    const shutdown = new AbortController();
    const seen: number[] = [];
    const offsets: (number | undefined)[] = [];
    const telegram: TelegramTransport = {
      async getUpdates(offset) {
        offsets.push(offset);
        switch (offsets.length) {
          case 1:
            return [{ update_id: 900 }];
          case 2:
            return [];
          case 3:
            return [{ update_id: 10 }];
          default:
            shutdown.abort();
            return [];
        }
      },
      sendMessage: vi.fn(async () => 1),
      editScreen: vi.fn(async () => true),
      deleteMessages: vi.fn(async () => undefined),
      answerCallback: vi.fn(async () => undefined),
    };
    await pollTelegram(
      telegram,
      async ({ update_id }) => {
        seen.push(update_id);
      },
      shutdown.signal,
      vi.fn(),
    );
    expect(seen).toEqual([900, 10]);
    expect(offsets).toEqual([undefined, 901, undefined, 11]);
  });
});
