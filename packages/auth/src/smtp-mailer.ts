import { createTransport } from "nodemailer";
import type { AuthConfig } from "./config.js";
import {
  type AuthMailer,
  type AuthMailKind,
  isDeliverableEmail,
} from "./email.js";

export function createSmtpMailer(config: AuthConfig): AuthMailer {
  const transport = createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_SECURITY === "tls",
    requireTLS: config.SMTP_SECURITY === "starttls",
    ignoreTLS: config.SMTP_SECURITY === "local",
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    tls: { rejectUnauthorized: true },
    ...(config.SMTP_USER && config.SMTP_PASSWORD
      ? { auth: { user: config.SMTP_USER, pass: config.SMTP_PASSWORD } }
      : {}),
    logger: false,
    debug: false,
  });

  return {
    async send(kind: AuthMailKind, email: string, url: string): Promise<void> {
      if (!isDeliverableEmail(email)) {
        throw new Error("Invalid auth mail recipient");
      }
      const link = new URL(url);
      const change = kind === "email-change-old" || kind === "email-change-new";
      const changeLink =
        link.origin === config.AUTH_WEB_ORIGIN &&
        link.pathname === "/email-change-confirmation" &&
        !link.search &&
        /^#token=[A-Za-z0-9_-]{43}$/.test(link.hash);
      const registration = kind === "registration-email";
      const registrationLink =
        link.origin === config.AUTH_WEB_ORIGIN &&
        link.pathname === "/signup/confirm" &&
        !link.search &&
        /^#token=[A-Za-z0-9_-]{43}$/.test(link.hash);
      const resetLink =
        link.origin === config.AUTH_BASE_URL &&
        !link.hash &&
        /^\/api\/v1\/auth\/reset-password\/[A-Za-z0-9]{24}$/.test(
          link.pathname,
        ) &&
        [...link.searchParams.keys()].length === 1 &&
        link.searchParams.get("callbackURL") ===
          new URL("/reset-password", config.AUTH_WEB_ORIGIN).href;
      if (
        link.username ||
        link.password ||
        !(change ? changeLink : registration ? registrationLink : resetLink)
      ) {
        throw new Error("Invalid auth mail URL");
      }
      // Only the code leaves the trusted mail adapter, never a proof URL.
      const code = resetLink
        ? link.pathname.split("/").at(-1)
        : link.hash.slice(7);
      if (!code) throw new Error("Missing auth mail code");
      const verification = registration;
      const subject = change
        ? kind === "email-change-old"
          ? "Orvano — Confirm email change / Подтвердите смену email"
          : "Orvano — Confirm new email / Подтвердите новый email"
        : verification
          ? "Orvano — Confirm your email / Подтвердите email"
          : "Orvano — Reset password / Сброс пароля";
      const instruction = change
        ? kind === "email-change-old"
          ? "Код подтверждения смены email / Email change confirmation code (15 min):"
          : "Код для нового email / New email confirmation code (15 min):"
        : verification
          ? "Код подтверждения регистрации / Registration confirmation code (60 min):"
          : "Код восстановления пароля / Password reset code (15 min):";
      const content = `${code}\n\nВведите код в Orvano. Никому не передавайте код. / Enter the code in Orvano. Never share it.`;
      try {
        const result = await transport.sendMail({
          from: config.SMTP_FROM,
          to: email,
          subject,
          text: `${instruction}\n${content}\n\nЕсли вы не запрашивали письмо, проигнорируйте его. / If you did not request this message, ignore it.`,
          disableFileAccess: true,
          disableUrlAccess: true,
        });
        if (result.rejected.length || !result.accepted.length) {
          throw new Error("SMTP recipient rejected");
        }
      } catch {
        // Deliberately omit recipient, token, URL, credentials and provider response.
        console.error("AUTH_SMTP_DELIVERY_FAILED");
        // Never propagate provider responses that may include address or message data.
        throw new Error("Auth mail delivery failed");
      }
    },
  };
}
