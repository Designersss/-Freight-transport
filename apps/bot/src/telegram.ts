import { Api, GrammyError, InputFile } from "grammy";
import { z } from "zod";
import { withTelegramSignal } from "./telegram-signal.js";
import { welcomeBanner } from "./welcome-banner.js";

const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const user = z.object({
  id,
  is_bot: z.boolean(),
  first_name: z.string().max(128),
  last_name: z.string().max(128).optional(),
  language_code: z.string().max(32).optional(),
});
const chat = z.object({ id: z.number().int(), type: z.string() });
const message = z.object({
  message_id: id,
  date: z.number().int().nonnegative(),
  chat,
  from: user.optional(),
  text: z.string().max(4096).optional(),
  contact: z
    .object({
      user_id: id.optional(),
      phone_number: z.string().max(64),
    })
    .optional(),
  forward_origin: z.unknown().optional(),
  sender_chat: z.unknown().optional(),
  via_bot: z.unknown().optional(),
  reply_to_message: z.object({ message_id: id }).optional(),
});
const callback = z.object({
  id: z.string().min(1).max(128),
  from: user,
  message: message.optional(),
  data: z.string().max(64).optional(),
});
const update = z.object({
  update_id: z
    .number()
    .int()
    .nonnegative()
    .max(Number.MAX_SAFE_INTEGER - 1),
  message: z.unknown().optional(),
  callback_query: z.unknown().optional(),
});
export type TelegramUpdate = z.infer<typeof update>;
export type TelegramMessage = z.infer<typeof message>;

export function privateMessage(raw: unknown) {
  const parsed = message.safeParse(raw);
  if (!parsed.success) return null;
  const m = parsed.data;
  if (
    !m.from ||
    m.from.is_bot ||
    m.chat.type !== "private" ||
    m.chat.id !== m.from.id ||
    m.forward_origin !== undefined ||
    m.sender_chat !== undefined ||
    m.via_bot !== undefined
  ) {
    return null;
  }
  return { message: m, user: m.from, actor: actorFor(m.from.id) };
}

export function privateCallback(raw: unknown) {
  const parsed = callback.safeParse(raw);
  if (!parsed.success) return null;
  const c = parsed.data;
  if (
    c.from.is_bot ||
    !c.message ||
    c.message.date === 0 ||
    c.message.chat.type !== "private" ||
    c.message.chat.id !== c.from.id ||
    !c.data
  ) {
    return null;
  }
  return { callback: c, actor: actorFor(c.from.id), message: c.message };
}

function actorFor(userId: number) {
  return {
    chatType: "private" as const,
    chatId: String(userId),
    userId: String(userId),
  };
}

type InlineButton =
  | { text: string; callback_data: string }
  | { text: string; url: string }
  | { text: string; copy_text: { text: string } };
export type InlineMarkup = { inline_keyboard: InlineButton[][] };
export type ReplyMarkup =
  | InlineMarkup
  | {
      keyboard: { text: string; request_contact: true }[][];
      resize_keyboard: true;
      one_time_keyboard: true;
    }
  | { remove_keyboard: true }
  | { force_reply: true; selective: false };

export interface TelegramTransport {
  getUpdates(
    offset: number | undefined,
    signal: AbortSignal,
  ): Promise<TelegramUpdate[]>;
  sendMessage(
    chatId: string,
    text: string,
    markup?: ReplyMarkup,
    banner?: boolean,
  ): Promise<number>;
  editScreen(
    chatId: string,
    messageId: number,
    text: string,
    markup: InlineMarkup,
    banner?: boolean,
  ): Promise<boolean>;
  deleteMessages(chatId: string, messageIds: number[]): Promise<void>;
  answerCallback(id: string, text?: string): Promise<void>;
}

// Preserve only a safe numeric retry hint, never a grammY error payload.
export class TelegramPollError extends Error {
  constructor(
    public readonly retryAfterSeconds: number | undefined,
    public readonly fatal: boolean,
  ) {
    super("Telegram polling unavailable");
  }
}

// Entity offsets are UTF-16 code units; never interpret user data as markup.
function headingEntities(text: string) {
  const length = text.split("\n", 1)[0]?.length ?? 0;
  return length ? [{ type: "bold" as const, offset: 0, length }] : [];
}

export function createTelegramTransport(token: string): TelegramTransport {
  const api = new Api(token, {
    sensitiveLogs: false,
    baseFetchConfig: { redirect: "error" },
    timeoutSeconds: 35,
  });

  return {
    async getUpdates(offset, signal) {
      try {
        const updates = await withTelegramSignal(
          AbortSignal.any([signal, AbortSignal.timeout(35000)]),
          (requestSignal) =>
            api.getUpdates(
              {
                ...(offset === undefined ? {} : { offset }),
                timeout: 25,
                limit: 50,
                allowed_updates: ["message", "callback_query"],
              },
              requestSignal,
            ),
        );
        return z.array(update).parse(updates);
      } catch (error) {
        const telegram = error instanceof GrammyError ? error : null;
        const retry = telegram?.parameters.retry_after;
        throw new TelegramPollError(
          typeof retry === "number" && Number.isSafeInteger(retry) && retry > 0
            ? retry
            : undefined,
          telegram?.error_code === 401 || telegram?.error_code === 409,
        );
      }
    },
    async sendMessage(chatId, text, markup, banner = false) {
      try {
        if (banner && markup && "inline_keyboard" in markup) {
          const sent = await withTelegramSignal(
            AbortSignal.timeout(10000),
            (requestSignal) =>
              api.sendPhoto(
                chatId,
                new InputFile(welcomeBanner, "orvano-avatar.png"),
                {
                  caption: text,
                  caption_entities: headingEntities(text),
                  reply_markup: markup,
                  protect_content: true,
                },
                requestSignal,
              ),
          );
          return id.parse(sent.message_id);
        }
        const sent = await withTelegramSignal(
          AbortSignal.timeout(10000),
          (requestSignal) =>
            api.sendMessage(
              chatId,
              text,
              {
                ...(markup === undefined ? {} : { reply_markup: markup }),
                ...(markup && "inline_keyboard" in markup
                  ? { entities: headingEntities(text) }
                  : {}),
                link_preview_options: { is_disabled: true },
                protect_content: true,
              },
              requestSignal,
            ),
        );
        return id.parse(sent.message_id);
      } catch {
        throw new Error("Telegram transport unavailable");
      }
    },
    async editScreen(chatId, messageId, text, markup, banner = false) {
      try {
        await withTelegramSignal(
          AbortSignal.timeout(10000),
          async (requestSignal) => {
            if (banner) {
              await api.editMessageCaption(
                chatId,
                messageId,
                {
                  caption: text,
                  caption_entities: headingEntities(text),
                  reply_markup: markup,
                },
                requestSignal,
              );
            } else {
              await api.editMessageText(
                chatId,
                messageId,
                text,
                {
                  entities: headingEntities(text),
                  reply_markup: markup,
                  link_preview_options: { is_disabled: true },
                },
                requestSignal,
              );
            }
          },
        );
        return true;
      } catch (error) {
        if (error instanceof GrammyError && error.error_code === 400) {
          if (
            error.description === "Bad Request: message to edit not found" ||
            error.description === "Bad Request: message can't be edited"
          )
            return false;
        }
        throw new Error("Telegram transport unavailable");
      }
    },
    async deleteMessages(chatId, messageIds) {
      try {
        await withTelegramSignal(AbortSignal.timeout(5000), (requestSignal) =>
          api.deleteMessages(chatId, messageIds, requestSignal),
        );
      } catch {
        throw new Error("Telegram transport unavailable");
      }
    },
    async answerCallback(id, text) {
      try {
        await withTelegramSignal(AbortSignal.timeout(5000), (requestSignal) =>
          api.answerCallbackQuery(
            id,
            text === undefined ? {} : { text },
            requestSignal,
          ),
        );
      } catch {
        throw new Error("Telegram transport unavailable");
      }
    },
  };
}
