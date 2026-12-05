"use client";

import { orderSeriesChangedOutput } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@freight/ui";
import { Link, useRouter } from "@freight/ui/navigation";
import { useEffect, useRef, useState } from "react";
import { requestOrder } from "../../lib/order-request";
import type { OrderSeries } from "./order-series-display";

type Action = "pause" | "resume" | "stop";

export function OrderSeriesActions({
  locale,
  series,
}: {
  locale: Locale;
  series: OrderSeries;
}) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const router = useRouter();
  const active = useRef<AbortController | null>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(false);
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  if (series.state !== "ACTIVE" && series.state !== "PAUSED") return null;
  const toggle = series.state === "ACTIVE" ? "pause" : "resume";
  const labels = {
    pause: t.orderSeriesPause,
    resume: t.orderSeriesResume,
    stop: t.orderSeriesStop,
  };
  function open(next: Action) {
    previousFocus.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setAction(next);
    setError("");
    setRefresh(false);
  }
  async function submit() {
    if (!action || active.current || refresh) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError("");
    try {
      const response = await requestOrder(
        {
          action: "series-change",
          id: series.id,
          revision: series.revision,
          change: { action },
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (response.status === 401) {
        router.replace("/login", { locale });
        return;
      }
      if (!response.ok) {
        setRefresh(response.status !== 429);
        setError(
          response.status === 429
            ? auth.limited
            : response.status === 409
              ? t.orderSeriesConflict
              : response.status === 403 || response.status === 404
                ? t.orderMissing
                : t.orderSeriesUncertain,
        );
        return;
      }
      const result = orderSeriesChangedOutput.parse(await response.json());
      if (controller.signal.aborted) return;
      const expected =
        action === "pause"
          ? "PAUSED"
          : action === "resume"
            ? "ACTIVE"
            : "STOPPED";
      if (
        result.series.id !== series.id ||
        result.series.revision !== series.revision + 1 ||
        result.series.state !== expected
      )
        throw new Error("Unexpected series transition");
      setAction(null);
      setRefresh(true);
      router.refresh();
    } catch {
      if (!controller.signal.aborted) {
        setError(t.orderSeriesUncertain);
        setRefresh(true);
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(false);
      }
    }
  }
  return (
    <>
      <Button asChild variant="outline">
        <Link href={`/orders/series/${series.id}/edit`} prefetch={false}>
          {t.orderSeriesEdit}
        </Link>
      </Button>
      <Button
        type="button"
        variant="outline"
        disabled={pending || refresh}
        onClick={() => open(toggle)}
      >
        {labels[toggle]}
      </Button>
      <Button
        type="button"
        variant="outline"
        disabled={pending || refresh}
        onClick={() => open("stop")}
      >
        {t.orderSeriesStop}
      </Button>
      {refresh && !action && (
        <Button
          variant="outline"
          type="button"
          onClick={() => window.location.reload()}
        >
          {t.orderTemplateRefresh}
        </Button>
      )}
      <Dialog
        open={action !== null}
        onOpenChange={(next) => {
          if (!next && !active.current) setAction(null);
        }}
      >
        <DialogContent
          closeLabel={messages[locale].common.close}
          closeDisabled={pending}
          onCloseAutoFocus={(event) => {
            if (previousFocus.current?.isConnected) {
              event.preventDefault();
              previousFocus.current.focus();
            }
          }}
          onEscapeKeyDown={(event) => {
            if (pending) event.preventDefault();
          }}
          onPointerDownOutside={(event) => {
            if (pending) event.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {action ? labels[action] : t.orderSeriesStop}
            </DialogTitle>
            <DialogDescription>
              {action === "stop"
                ? t.orderSeriesStopHint
                : t.orderSeriesActionHint}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setAction(null)}
            >
              {auth.cancelAction}
            </Button>
            <Button
              type="button"
              variant={
                action === "stop" && !refresh ? "destructive" : "default"
              }
              disabled={pending}
              onClick={() => {
                if (refresh) window.location.reload();
                else void submit();
              }}
            >
              {pending
                ? auth.submitting
                : refresh
                  ? t.orderTemplateRefresh
                  : action
                    ? labels[action]
                    : t.orderSeriesStop}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
