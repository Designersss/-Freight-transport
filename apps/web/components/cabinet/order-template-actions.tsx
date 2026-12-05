"use client";

import {
  type OrderCommand,
  orderCommandInput,
  orderDraftCreatedOutput,
  orderTemplateChangedOutput,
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
  Input,
  Label,
} from "@freight/ui";
import { Link, useRouter } from "@freight/ui/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { requestOrder } from "../../lib/order-request";

type UseCommand = Extract<OrderCommand, { action: "template-use" }>;
type Action = "use" | "rename" | "archive";
function storedUse(key: string, id: string): UseCommand | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = orderCommandInput.safeParse(JSON.parse(raw));
    return parsed.success &&
      parsed.data.action === "template-use" &&
      parsed.data.id === id
      ? parsed.data
      : null;
  } catch {
    return null;
  }
}
function persistUse(key: string, command: UseCommand | null) {
  try {
    if (command) sessionStorage.setItem(key, JSON.stringify(command));
    else sessionStorage.removeItem(key);
  } catch {
    /* The mounted component retains the same request. */
  }
}

export function OrderTemplateActions({
  locale,
  template,
  source,
}: {
  locale: Locale;
  template: { id: string; name: string; revision: number };
  source: "COMPANY" | "MARKETPLACE";
}) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const router = useRouter();
  const fieldId = useId();
  const key = `orvano:template-use:${template.id}`;
  const command = useRef<UseCommand | null>(null);
  const active = useRef<AbortController | null>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [name, setName] = useState(template.name);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [destination, setDestination] = useState<string | null>(null);
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  function open(next: Action) {
    previousFocus.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setAction(next);
    setName(template.name);
    setError("");
    setConflict(false);
    setDestination(null);
  }
  async function submit() {
    if (!action || active.current || conflict || destination) return;
    const next: OrderCommand =
      action === "use"
        ? (command.current ??
          storedUse(key, template.id) ?? {
            action: "template-use",
            id: template.id,
            revision: template.revision,
            requestId: crypto.randomUUID(),
          })
        : action === "rename"
          ? {
              action: "template-rename",
              id: template.id,
              revision: template.revision,
              name,
            }
          : {
              action: "template-archive",
              id: template.id,
              revision: template.revision,
            };
    if (!orderCommandInput.safeParse(next).success) {
      setError(t.orderInvalid);
      return;
    }
    if (next.action === "template-use") {
      command.current = next;
      persistUse(key, next);
    }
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
      if ([400, 403, 404, 409].includes(response.status)) {
        if (
          next.action === "template-use" &&
          [400, 409].includes(response.status)
        ) {
          command.current = null;
          persistUse(key, null);
        }
        setConflict(true);
        setError(
          response.status === 403 || response.status === 404
            ? t.orderMissing
            : t.orderTemplateConflict,
        );
        return;
      }
      if (!response.ok) {
        setError(
          response.status === 429 ? auth.limited : t.orderTemplateUncertain,
        );
        return;
      }
      const body: unknown = await response.json();
      if (controller.signal.aborted) return;
      if (next.action === "template-use") {
        const result = orderDraftCreatedOutput.parse(body);
        if (result.source !== source)
          throw new Error("Unexpected order source");
        const href =
          result.status === "DRAFT"
            ? `/orders/${result.id}/edit`
            : `/orders/${result.id}`;
        command.current = null;
        persistUse(key, null);
        setDestination(href);
        router.push(href, { locale });
      } else {
        const result = orderTemplateChangedOutput.parse(body);
        if (
          result.id !== template.id ||
          result.revision !== template.revision + 1
        )
          throw new Error("Unexpected template revision");
        setAction(null);
        router.refresh();
      }
    } catch {
      if (!controller.signal.aborted) setError(t.orderTemplateUncertain);
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(false);
      }
    }
  }
  const label =
    action === "rename"
      ? t.orderTemplateRename
      : action === "archive"
        ? t.orderTemplateArchive
        : t.orderTemplateUse;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline">
          <Link
            href={`/orders/series/new?templateId=${template.id}`}
            prefetch={false}
          >
            {t.orderSeriesNew}
          </Link>
        </Button>
        <Button type="button" onClick={() => open("use")}>
          {t.orderTemplateUse}
        </Button>
        <Button type="button" variant="outline" onClick={() => open("rename")}>
          {t.orderTemplateRename}
        </Button>
        <Button type="button" variant="outline" onClick={() => open("archive")}>
          {t.orderTemplateArchive}
        </Button>
      </div>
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
            <DialogTitle>{label}</DialogTitle>
            <DialogDescription>
              {action === "archive"
                ? t.orderTemplateArchiveHint
                : action === "rename"
                  ? template.name
                  : t.orderTemplateUseHint}
            </DialogDescription>
          </DialogHeader>
          {action === "rename" && (
            <div className="flex flex-col gap-2">
              <Label htmlFor={fieldId}>{t.orderTemplateName}</Label>
              <Input
                id={fieldId}
                maxLength={100}
                value={name}
                onChange={(event) => setName(event.target.value)}
                readOnly={pending || conflict}
              />
            </div>
          )}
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
            {destination ? (
              <Button asChild>
                <Link href={destination} prefetch={false}>
                  {t.orderTemplateOpen}
                </Link>
              </Button>
            ) : (
              <Button
                type="button"
                variant={
                  action === "archive" && !conflict ? "destructive" : "default"
                }
                disabled={pending || (action === "rename" && !name.trim())}
                onClick={() => {
                  if (conflict) window.location.reload();
                  else void submit();
                }}
              >
                {pending
                  ? auth.submitting
                  : conflict
                    ? t.orderTemplateRefresh
                    : label}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
