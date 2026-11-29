"use client";

import { type AuthFeedback, type Locale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Button,
  FieldSeparator,
  TelegramIcon,
} from "@freight/ui";
import { useRouter } from "@freight/ui/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { z } from "zod";
import { startTelegramAuth, waitStorageKey } from "../../lib/telegram-browser";

const statusResponse = z.object({ enabled: z.boolean() });

export function TelegramButton({
  locale,
  intent,
  disabled,
  onPendingChange,
}: {
  locale: Locale;
  intent: "login" | "register";
  disabled: boolean;
  onPendingChange: (pending: boolean) => void;
}) {
  const t = messages[locale].auth;
  const router = useRouter();
  const [capability, setCapability] = useState<
    "loading" | "enabled" | "unavailable"
  >("loading");
  const statusId = useId();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<AuthFeedback>("");
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/auth/telegram/status", {
          cache: "no-store",
          signal: controller.signal,
        });
        const enabled =
          response.ok && statusResponse.parse(await response.json()).enabled;
        if (!controller.signal.aborted)
          setCapability(enabled ? "enabled" : "unavailable");
      } catch {
        if (!controller.signal.aborted) setCapability("unavailable");
      }
    }
    void load();
    return () => {
      controller.abort();
      request.current?.abort();
      request.current = null;
    };
  }, []);

  async function start() {
    if (request.current || disabled || capability !== "enabled") return;
    const controller = new AbortController();
    request.current = controller;
    setFailure("");
    setPending(true);
    onPendingChange(true);
    let redirecting = false;
    try {
      const result = await startTelegramAuth(intent, locale, controller.signal);
      if (controller.signal.aborted) return;
      if (result.kind === "error") {
        setFailure(result.status === 429 ? "limited" : "telegramError");
        return;
      }
      sessionStorage.setItem(waitStorageKey, JSON.stringify(result.wait));
      router.push("/telegram/wait", { locale });
      redirecting = true;
    } catch {
      if (!controller.signal.aborted) setFailure("telegramError");
    } finally {
      if (!controller.signal.aborted && !redirecting) {
        setPending(false);
        onPendingChange(false);
        request.current = null;
      }
    }
  }

  const unavailable = capability !== "enabled";
  const error = failure && (
    <Alert variant="destructive">
      <AlertDescription>{t[failure]}</AlertDescription>
    </Alert>
  );

  return (
    <div className="mt-4 flex flex-col gap-3">
      <FieldSeparator>{t.telegramOr}</FieldSeparator>
      {error}
      <Button
        type="button"
        variant="secondary"
        size="lg"
        className="movaro-auth-telegram w-full"
        disabled={disabled || pending || unavailable}
        aria-busy={capability === "loading" || pending}
        aria-describedby={capability === "unavailable" ? statusId : undefined}
        onClick={() => void start()}
      >
        <TelegramIcon />
        {pending
          ? t.submitting
          : intent === "login"
            ? t.telegramLogin
            : t.telegramRegister}
      </Button>
      {capability === "unavailable" && (
        <p id={statusId} className="text-xs text-muted-foreground">
          {t.telegramUnavailable}
        </p>
      )}
    </div>
  );
}
