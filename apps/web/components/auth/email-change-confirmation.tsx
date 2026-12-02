"use client";

import {
  emailChangeResponse,
  emailChangeTokenInput,
} from "@freight/auth/contracts";
import { type AuthFeedback, type Locale, messages } from "@freight/i18n";
import { Alert, AlertDescription, Button } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { useEffect, useRef, useState } from "react";
import { AuthPanel } from "./auth-panel";
import { ProofCodeForm } from "./proof-code-form";

type State = "ready" | "new-sent" | "completed";

export function EmailChangeConfirmation({ locale }: { locale: Locale }) {
  const t = messages[locale].auth;
  const operation = useRef<AbortController | null>(null);
  const [state, setState] = useState<State>("ready");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<AuthFeedback>("");

  useEffect(() => () => operation.current?.abort(), []);

  async function confirm(code: string) {
    if (operation.current || state === "completed") return;
    const parsed = emailChangeTokenInput.safeParse({ token: code });
    if (!parsed.success) {
      setFailure("invalidCode");
      return;
    }
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setFailure("");
    try {
      const response = await fetch("/api/auth/email/change/confirm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
        body: JSON.stringify(parsed.data),
      });
      if (controller.signal.aborted) return;
      if (response.status === 400 || response.status === 403) {
        setFailure("emailChangeInvalid");
        return;
      }
      if (!response.ok) {
        setFailure(response.status === 429 ? "limited" : "emailChangeRetry");
        return;
      }
      const result = emailChangeResponse.parse(await response.json());
      if (controller.signal.aborted) return;
      if (result.stage === "old-sent")
        throw new Error("Unexpected email change stage");
      setState(result.stage);
    } catch {
      if (!controller.signal.aborted) setFailure("emailChangeRetry");
    } finally {
      if (operation.current === controller) operation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <AuthPanel
      title={t.emailChangeConfirmTitle}
      description={t.emailChangeConfirmDescription}
    >
      <div className="flex flex-col gap-4">
        {state !== "completed" ? (
          <>
            {state === "new-sent" && <p role="status">{t.emailChangeNext}</p>}
            {failure && (
              <Alert variant="destructive">
                <AlertDescription>{t[failure]}</AlertDescription>
              </Alert>
            )}
            <ProofCodeForm
              locale={locale}
              hint={t.emailPasteHint}
              disabled={busy}
              onSubmit={confirm}
            />
            <Link
              className="text-primary hover:underline"
              href="/account/security"
            >
              {failure ? t.emailChangeRestart : t.emailChangeBackAccount}
            </Link>
          </>
        ) : (
          <>
            <p role="status">{t.emailChangeDone}</p>
            <Button asChild size="lg">
              <Link href="/login">{t.backLogin}</Link>
            </Button>
          </>
        )}
      </div>
    </AuthPanel>
  );
}
