"use client";

import {
  type OrderCommand,
  orderCommandInput,
  orderDraftCreatedOutput,
} from "@freight/auth/contracts";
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
import { Link, useRouter } from "@freight/ui/navigation";
import { useEffect, useRef, useState } from "react";
import { requestOrder } from "../../lib/order-request";

type DuplicateCommand = Extract<OrderCommand, { action: "duplicate" }>;

function readPending(key: string, orderId: string): DuplicateCommand | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = orderCommandInput.safeParse(JSON.parse(raw));
    if (
      parsed.success &&
      parsed.data.action === "duplicate" &&
      parsed.data.id === orderId
    ) {
      return parsed.data;
    }
  } catch {
    // The mounted component still retains its request if storage is blocked.
  }
  return null;
}

function persist(key: string, command: DuplicateCommand | null) {
  try {
    if (command) sessionStorage.setItem(key, JSON.stringify(command));
    else sessionStorage.removeItem(key);
  } catch {
    // Storage is optional; the operation remains safe within this mount.
  }
}

export function OrderDuplicateAction({
  locale,
  orderId,
  revision,
  source,
}: {
  locale: Locale;
  orderId: string;
  revision: number;
  source: "COMPANY" | "MARKETPLACE";
}) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const router = useRouter();
  const storageKey = `orvano:duplicate:${orderId}`;
  const command = useRef<DuplicateCommand | null>(null);
  const active = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState("");
  const [destination, setDestination] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, []);

  async function submit() {
    if (active.current || conflict || destination) return;
    const next = command.current ??
      readPending(storageKey, orderId) ?? {
        action: "duplicate" as const,
        id: orderId,
        revision,
        requestId: crypto.randomUUID(),
      };
    command.current = next;
    persist(storageKey, next);
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError("");
    try {
      const response = await requestOrder(next, controller.signal);
      if (controller.signal.aborted) return;
      if (response.status === 401) {
        router.replace("/login", { locale });
        return;
      }
      if (response.status === 409 || response.status === 400) {
        command.current = null;
        persist(storageKey, null);
        setConflict(true);
        setError(t.orderDuplicateConflict);
        return;
      }
      if (response.status === 403 || response.status === 404) {
        setConflict(true);
        setError(t.orderMissing);
        return;
      }
      if (!response.ok) {
        setRetry(true);
        setError(
          response.status === 429 ? auth.limited : t.orderDuplicateUncertain,
        );
        return;
      }
      const result = orderDraftCreatedOutput.parse(await response.json());
      if (controller.signal.aborted) return;
      if (result.id === orderId || result.source !== source) {
        throw new Error("Unexpected duplicate identity");
      }
      const href =
        result.status === "DRAFT"
          ? `/orders/${result.id}/edit`
          : `/orders/${result.id}`;
      command.current = null;
      persist(storageKey, null);
      setDestination(href);
      router.push(href, { locale });
    } catch {
      if (!controller.signal.aborted) {
        setRetry(true);
        setError(t.orderDuplicateUncertain);
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(false);
      }
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (active.current) return;
        if (next && !destination && readPending(storageKey, orderId)) {
          setRetry(true);
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="outline">
          {t.orderDuplicateAction}
        </Button>
      </DialogTrigger>
      <DialogContent
        closeLabel={messages[locale].common.close}
        closeDisabled={pending}
        onEscapeKeyDown={(event) => {
          if (pending) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (pending) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t.orderDuplicateConfirm}</DialogTitle>
          <DialogDescription>{t.orderDuplicateHint}</DialogDescription>
        </DialogHeader>
        {destination && <p role="status">{t.orderDuplicateCreated}</p>}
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
            onClick={() => setOpen(false)}
          >
            {auth.cancelAction}
          </Button>
          {destination ? (
            <Button asChild>
              <Link href={destination} prefetch={false}>
                {t.orderDuplicateOpen}
              </Link>
            </Button>
          ) : (
            <Button
              type="button"
              disabled={pending}
              onClick={() => {
                if (conflict) window.location.reload();
                else void submit();
              }}
            >
              {pending
                ? auth.submitting
                : conflict
                  ? t.orderArchiveRefresh
                  : retry
                    ? t.orderDuplicateRetry
                    : t.orderDuplicateAction}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
