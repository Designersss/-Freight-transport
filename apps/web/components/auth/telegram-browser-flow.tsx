"use client";

import { readAccountLocale } from "@freight/auth/browser-locale";
import { type Locale, messages } from "@freight/i18n";
import { writeLocaleCookie } from "@freight/i18n/routing";
import { Alert, AlertDescription, Button, Spinner } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  forgetTelegramWait,
  parseTelegramReturn,
  readTelegramWait,
  rememberTelegramDraftId,
  type TelegramWait,
  telegramBrowserRequest,
  telegramFinishResponse,
  telegramStatusResponse,
} from "../../lib/telegram-browser";
import { AuthPanel } from "./auth-panel";
import { ProofCodeForm } from "./proof-code-form";
import { useProofFragment } from "./use-proof-fragment";

type Destination = "/dashboard" | "/account/telegram" | "/signup/telegram";
const success = z.strictObject({ success: z.literal(true) });

async function finish(requestId: string): Promise<Destination> {
  const result = await telegramBrowserRequest(
    { action: "finish", requestId },
    telegramFinishResponse,
  );
  if (result.outcome === "registration") {
    rememberTelegramDraftId(result.draftId);
    return "/signup/telegram";
  }
  if (result.outcome === "linked") return "/account/telegram";
  const preferred = await readAccountLocale();
  if (preferred) writeLocaleCookie(preferred);
  return "/dashboard";
}

// Another tab may already have consumed the same approval. Only actual
// server state, not the mere "consumed" status, allows navigation.
async function recover(requestId: string): Promise<Destination | null> {
  const state = await telegramBrowserRequest(
    { action: "status", requestId },
    telegramStatusResponse,
  ).catch(() => null);
  if (state?.status !== "consumed") return null;
  // Only consumed registration requests have an idempotent finish result.
  // Login and link cannot issue a second session or binding through this call.
  const destination = await finish(requestId).catch(() => null);
  if (destination) return destination;
  const session = await fetch("/api/auth/get-session", {
    cache: "no-store",
    credentials: "same-origin",
    signal: AbortSignal.timeout(10000),
  });
  if (!session.ok) return null;
  const parsed = z
    .object({ user: z.object({ id: z.string() }) })
    .safeParse(await session.json());
  if (!parsed.success) return null;
  const preferred = await readAccountLocale();
  if (preferred) writeLocaleCookie(preferred);
  return "/dashboard";
}

export function TelegramReturn({ locale }: { locale: Locale }) {
  const t = messages[locale].auth;
  const router = useRouter();
  const captureFragment = useProofFragment();
  const work = useRef<Promise<Destination | null> | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    if (!work.current) {
      const proof = parseTelegramReturn(captureFragment() ?? "");
      work.current = (async () => {
        if (!proof) return null;
        try {
          await telegramBrowserRequest(
            { action: "confirm", ...proof },
            success,
          );
        } catch (error) {
          const { status } = await telegramBrowserRequest(
            { action: "status", requestId: proof.requestId },
            telegramStatusResponse,
          );
          if (status !== "approved" && status !== "consumed") throw error;
        }
        try {
          return await finish(proof.requestId);
        } catch {
          return recover(proof.requestId);
        }
      })().catch(() => null);
    }
    void work.current.then((destination) => {
      if (!active) return;
      if (destination) {
        forgetTelegramWait();
        if (destination === "/dashboard") window.location.replace(destination);
        else router.replace(destination);
      } else setFailed(true);
    });
    return () => {
      active = false;
    };
  }, [captureFragment, router]);

  return (
    <AuthPanel
      title={failed ? t.telegramBotTitle : t.telegramBotReturn}
      compactHeading
    >
      {failed ? (
        <div className="flex flex-col gap-3">
          <Alert variant="destructive">
            <AlertDescription>{t.telegramBotReturnError}</AlertDescription>
          </Alert>
          <Button asChild size="lg">
            <Link href="/login">{t.telegramBotRestart}</Link>
          </Button>
        </div>
      ) : (
        <div className="flex justify-center" role="status">
          <Spinner className="size-7 text-primary" />
          <span className="sr-only">{t.telegramBotReturn}</span>
        </div>
      )}
    </AuthPanel>
  );
}

export function TelegramWaitScreen({ locale }: { locale: Locale }) {
  const t = messages[locale].auth;
  const router = useRouter();
  const [wait, setWait] = useState<TelegramWait | null>(null);
  const [state, setState] = useState<
    "loading" | "waiting" | "expired" | "consumed" | "error"
  >("loading");
  const [cancelling, setCancelling] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [codeFailed, setCodeFailed] = useState(false);
  const confirmingRef = useRef(false);
  const polling = useRef<AbortController | null>(null);

  useEffect(() => {
    const current = readTelegramWait();
    setWait(current);
    setState(current ? "waiting" : "expired");
  }, []);

  useEffect(() => {
    if (!wait || state !== "waiting" || cancelling) return;
    const controller = new AbortController();
    polling.current = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function stop(next: "expired" | "consumed" | "error") {
      if (controller.signal.aborted) return;
      forgetTelegramWait();
      setState(next);
    }
    async function check() {
      if (!wait || controller.signal.aborted) return;
      try {
        const { status } = await telegramBrowserRequest(
          { action: "status", requestId: wait.requestId },
          telegramStatusResponse,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        if (status === "approved" || status === "consumed") {
          const destination =
            status === "approved"
              ? await finish(wait.requestId).catch(() =>
                  recover(wait.requestId),
                )
              : await recover(wait.requestId);
          if (controller.signal.aborted) return;
          if (destination) {
            forgetTelegramWait();
            if (destination === "/dashboard")
              window.location.replace(destination);
            else router.replace(destination);
          } else stop(status === "consumed" ? "consumed" : "error");
          return;
        }
        if (status !== "pending" && status !== "claimed") {
          stop("expired");
          return;
        }
        if (Date.parse(wait.expiresAt) <= Date.now()) {
          stop("expired");
          return;
        }
        timer = setTimeout(() => void check(), 2500);
      } catch {
        if (controller.signal.aborted) return;
        if (Date.parse(wait.expiresAt) <= Date.now()) stop("expired");
        else timer = setTimeout(() => void check(), 5000);
      }
    }
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
      if (polling.current === controller) polling.current = null;
    };
  }, [wait, state, cancelling, router]);

  async function confirmCode(proof: string) {
    if (!wait || confirmingRef.current || cancelling) return;
    confirmingRef.current = true;
    setConfirming(true);
    setCodeFailed(false);
    try {
      if (!/^[A-Za-z0-9_-]{43}$/.test(proof)) {
        setCodeFailed(true);
        return;
      }
      await telegramBrowserRequest(
        { action: "confirm", requestId: wait.requestId, proof },
        success,
      );
    } catch {
      setCodeFailed(true);
    } finally {
      confirmingRef.current = false;
      setConfirming(false);
    }
  }

  async function cancel() {
    if (!wait || cancelling || confirmingRef.current) return;
    polling.current?.abort();
    setCancelling(true);
    try {
      const result = await telegramBrowserRequest(
        { action: "cancel", requestId: wait.requestId },
        z.strictObject({ success: z.boolean() }),
      );
      if (result.success) {
        forgetTelegramWait();
        setState("expired");
      }
    } catch {
      // Resume polling after an uncertain cancellation.
    } finally {
      setCancelling(false);
    }
  }

  return (
    <AuthPanel
      title={t.telegramBotTitle}
      description={t.telegramBotWait}
      compactHeading
    >
      <div className="flex flex-col gap-4">
        {state === "waiting" && wait ? (
          <>
            <p className="text-center text-2xl font-semibold tabular-nums tracking-widest">
              {wait.displayCode}
            </p>
            <Button asChild size="lg">
              <a href={wait.url} target="_blank" rel="noopener noreferrer">
                {t.telegramBotOpen}
              </a>
            </Button>
            <ProofCodeForm
              locale={locale}
              hint={t.telegramPasteHint}
              disabled={cancelling || confirming}
              onSubmit={confirmCode}
            />
            {codeFailed && (
              <Alert variant="destructive">
                <AlertDescription>{t.telegramBotReturnError}</AlertDescription>
              </Alert>
            )}
            <Button
              variant="outline"
              disabled={cancelling || confirming}
              onClick={() => void cancel()}
            >
              {cancelling ? t.submitting : t.telegramBotCancel}
            </Button>
          </>
        ) : state === "loading" ? (
          <>
            <Button size="lg" disabled aria-busy="true">
              {t.telegramBotOpen}
            </Button>
            <Button variant="outline" disabled>
              {t.telegramBotCancel}
            </Button>
          </>
        ) : (
          <>
            <Alert variant={state === "consumed" ? "default" : "destructive"}>
              <AlertDescription>
                {state === "expired"
                  ? t.telegramBotExpired
                  : state === "consumed"
                    ? t.telegramBotConsumed
                    : t.telegramBotReturnError}
              </AlertDescription>
            </Alert>
            <Button asChild>
              <Link href="/login">{t.telegramBotRestart}</Link>
            </Button>
          </>
        )}
      </div>
    </AuthPanel>
  );
}
