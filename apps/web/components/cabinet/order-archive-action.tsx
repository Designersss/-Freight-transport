"use client";

import { orderArchiveSavedOutput } from "@freight/auth/contracts";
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
  DialogTrigger,
} from "@freight/ui";
import { useRouter } from "@freight/ui/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { requestOrder } from "../../lib/order-request";

export function OrderArchiveAction({
  locale,
  orderId,
  revision,
  archived,
}: {
  locale: Locale;
  orderId: string;
  revision: number;
  archived: boolean;
}) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const router = useRouter();
  const active = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const label = archived ? t.orderRestoreAction : t.orderArchiveAction;

  useEffect(() => {
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, []);

  function refresh() {
    startTransition(() => router.refresh());
  }

  async function submit() {
    if (active.current || needsRefresh || refreshing) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError("");
    try {
      const response = await requestOrder(
        {
          action: "archive-set",
          id: orderId,
          revision,
          archived: !archived,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (response.status === 401) {
        setNeedsRefresh(true);
        router.replace("/login", { locale });
        return;
      }
      if (!response.ok) {
        const denied = response.status === 403 || response.status === 404;
        setNeedsRefresh(
          denied || response.status === 409 || response.status >= 500,
        );
        setError(
          denied
            ? t.orderMissing
            : response.status === 429
              ? auth.limited
              : t.orderArchiveUncertain,
        );
        return;
      }
      const result = orderArchiveSavedOutput.parse(await response.json());
      if (controller.signal.aborted) return;
      if (
        result.id !== orderId ||
        Boolean(result.archivedAt) === archived ||
        result.revision !== revision + 1
      ) {
        throw new Error("Unexpected archive result");
      }
      setNeedsRefresh(true);
      setConfirmed(true);
      refresh();
    } catch {
      if (!controller.signal.aborted) {
        setNeedsRefresh(true);
        setError(t.orderArchiveUncertain);
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(false);
      }
    }
  }

  const busy = pending || refreshing;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!active.current && !refreshing) setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="outline">
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent
        closeLabel={messages[locale].common.close}
        closeDisabled={busy}
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {archived ? t.orderRestoreConfirm : t.orderArchiveConfirm}
          </DialogTitle>
          <DialogDescription>
            {archived ? t.orderRestoreConfirmHint : t.orderArchiveConfirmHint}
          </DialogDescription>
        </DialogHeader>
        {confirmed && <p role="status">{t.orderArchiveChanged}</p>}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => setOpen(false)}
          >
            {auth.cancelAction}
          </Button>
          <Button
            type="button"
            disabled={busy}
            onClick={() => {
              if (needsRefresh) window.location.reload();
              else void submit();
            }}
          >
            {busy
              ? auth.submitting
              : needsRefresh
                ? t.orderArchiveRefresh
                : label}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
