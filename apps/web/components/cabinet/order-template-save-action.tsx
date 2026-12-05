"use client";

import {
  type OrderCommand,
  orderCommandInput,
  orderDraftSnapshot,
  orderTemplateCreatedOutput,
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
  Input,
  Label,
} from "@freight/ui";
import { useRouter } from "@freight/ui/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { requestOrder } from "../../lib/order-request";

type CreateCommand = Extract<OrderCommand, { action: "template-create" }>;

export function OrderTemplateSaveAction({
  locale,
  snapshot,
  disabled = false,
}: {
  locale: Locale;
  snapshot: unknown;
  disabled?: boolean;
}) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const router = useRouter();
  const fieldId = useId();
  const command = useRef<CreateCommand | null>(null);
  const active = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  function changeOpen(next: boolean) {
    if (active.current) return;
    if (!next && done) {
      setDone(false);
      setName("");
      setError("");
    }
    setOpen(next);
  }
  async function submit() {
    if (active.current || done) return;
    const parsed = orderDraftSnapshot.safeParse(snapshot);
    if (!command.current && !parsed.success) {
      setError(t.orderInvalid);
      return;
    }
    const next =
      command.current ??
      (parsed.success
        ? {
            action: "template-create" as const,
            requestId: crypto.randomUUID(),
            name,
            snapshot: parsed.data,
          }
        : null);
    if (!next || !orderCommandInput.safeParse(next).success) {
      setError(t.orderInvalid);
      return;
    }
    command.current = next;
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
        command.current = null;
        setRetry(false);
        setError(
          response.status === 400
            ? t.orderInvalid
            : response.status === 409
              ? t.orderTemplateConflict
              : t.orderDenied,
        );
        return;
      }
      if (!response.ok) {
        setRetry(true);
        setError(
          response.status === 429 ? auth.limited : t.orderTemplateUncertain,
        );
        return;
      }
      const result = orderTemplateCreatedOutput.parse(await response.json());
      if (controller.signal.aborted) return;
      if (
        result.template.id !== next.requestId ||
        result.template.revision !== 0
      )
        throw new Error("Unexpected template identity");
      command.current = null;
      setRetry(false);
      setDone(true);
    } catch {
      if (!controller.signal.aborted) {
        setRetry(true);
        setError(t.orderTemplateUncertain);
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(false);
      }
    }
  }
  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" disabled={disabled}>
          {t.orderTemplateSave}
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
          <DialogTitle>{t.orderTemplateSave}</DialogTitle>
          <DialogDescription>{t.orderTemplateSaveHint}</DialogDescription>
        </DialogHeader>
        {done ? (
          <p role="status">{t.orderTemplateSaved}</p>
        ) : (
          <div className="flex flex-col gap-2">
            <Label htmlFor={fieldId}>{t.orderTemplateName}</Label>
            <Input
              id={fieldId}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={100}
              readOnly={pending || retry}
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
            onClick={() => changeOpen(false)}
          >
            {done ? messages[locale].common.close : auth.cancelAction}
          </Button>
          {!done && (
            <Button
              type="button"
              disabled={pending || !name.trim()}
              onClick={() => void submit()}
            >
              {pending
                ? auth.submitting
                : retry
                  ? t.orderDuplicateRetry
                  : t.orderTemplateSave}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
