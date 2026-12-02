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
      // Better Auth creates an internal API link. Mail must be reachable
      // through the public Web origin without exposing the API listener.
      const deliveryLink = resetLink
        ? new URL(
            link.pathname.replace("/api/v1/auth/", "/api/auth/"),
            config.AUTH_WEB_ORIGIN,
          )
        : link;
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
          ? "Подтвердите запрос на смену email / Confirm your email change request (15 min):"
          : "Подтвердите новый email / Confirm your new email (15 min):"
        : verification
          ? "Продолжите регистрацию / Continue registration (60 min):"
          : "Установите новый пароль / Reset your password (15 min):";
      const handoff = registration
        ? `\n\nЕсли вы начали регистрацию в приложении Orvano, скопируйте код и вставьте его в исходном приложении. / If you started registration in the Orvano app, copy this code and paste it in the original app:\n${link.hash.slice(7)}`
        : resetLink
          ? `\n\nЕсли вы восстанавливаете пароль в приложении Orvano, скопируйте код из этого письма. / If you are resetting your password in the Orvano app, copy this code:\n${link.pathname.split("/").at(-1)}`
          : "";
      try {
        const result = await transport.sendMail({
          from: config.SMTP_FROM,
          to: email,
          subject,
          text: `${instruction}\n${deliveryLink.href}${handoff}\n\nЕсли вы не запрашивали письмо, проигнорируйте его. / If you did not request this message, ignore it.`,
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
