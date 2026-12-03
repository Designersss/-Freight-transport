"use client";

import {
  orderCommandInput,
  orderNoteDeletedOutput,
  type orderNotesOutput,
  orderNoteUpdatedOutput,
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
  Label,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Textarea,
  WorkspaceIcon,
} from "@freight/ui";
import { useEffect, useId, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { requestOrder } from "../../lib/order-request";

type Note = z.infer<typeof orderNotesOutput>["items"][number];
type Action = "edit" | "delete";

export function NoteActions({
  locale,
  orderId,
  note,
  disabled,
  onReload,
  onDenied,
  restoreListFocus,
}: {
  locale: Locale;
  orderId: string;
  note: Note;
  disabled: boolean;
  onReload: () => void;
  onDenied: () => void;
  restoreListFocus: () => void;
}) {
  const t = messages[locale].workspace;
  const [menu, setMenu] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const openingDialog = useRef(false);
  const reloading = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);

  function choose(next: Action) {
    if (disabled) return;
    reloading.current = false;
    openingDialog.current = true;
    setMenu(false);
    setAction(next);
  }

  return (
    <>
      <Popover open={menu} onOpenChange={setMenu}>
        <PopoverTrigger asChild>
          <Button
            ref={trigger}
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={t.orderNoteActions}
            disabled={disabled}
          >
            <WorkspaceIcon name="more" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          aria-label={t.orderNoteActions}
          align="end"
          className="flex w-48 flex-col gap-1 p-1"
          onCloseAutoFocus={(event) => {
            if (openingDialog.current) event.preventDefault();
          }}
        >
          <Button
            type="button"
            variant="ghost"
            className="justify-start"
            onClick={() => choose("edit")}
          >
            <WorkspaceIcon name="edit" />
            {t.orderNoteEdit}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="justify-start text-destructive"
            onClick={() => choose("delete")}
          >
            {t.orderNoteDelete}
          </Button>
        </PopoverContent>
      </Popover>
      {action && (
        <NoteActionDialog
          locale={locale}
          orderId={orderId}
          note={note}
          action={action}
          onDenied={onDenied}
          onClose={(reload) => {
            reloading.current = reload;
            setAction(null);
            if (reload) onReload();
          }}
          restoreFocus={() => {
            openingDialog.current = false;
            if (reloading.current || !trigger.current?.isConnected) {
              restoreListFocus();
            } else {
              trigger.current.focus();
            }
          }}
        />
      )}
    </>
  );
}

function NoteActionDialog({
  locale,
  orderId,
  note,
  action,
  onDenied,
  onClose,
  restoreFocus,
}: {
  locale: Locale;
  orderId: string;
  note: Note;
  action: Action;
  onDenied: () => void;
  onClose: (reload: boolean) => void;
  restoreFocus: () => void;
}) {
  const t = messages[locale].workspace;
  const fieldId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const form = useForm<{ body: string }>({
    defaultValues: { body: note.body },
  });
  const body = form.watch("body");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const active = useRef<AbortController | null>(null);
  const pending = form.formState.isSubmitting;
  const deleting = action === "delete";
  const target = { id: orderId, noteId: note.id, revision: note.revision };

  useEffect(() => {
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, []);

  const valid = orderCommandInput.safeParse(
    deleting
      ? { ...target, action: "note-delete" }
      : { ...target, action: "note-edit", body },
  ).success;

  async function submit(values: { body: string }) {
    if (active.current || conflict) return;
    const command = orderCommandInput.safeParse(
      deleting
        ? { ...target, action: "note-delete" }
        : { ...target, action: "note-edit", body: values.body },
    );
    if (!command.success) {
      setError(t.orderNoteInvalid);
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setError("");
    try {
      const response = await requestOrder(command.data, controller.signal);
      if (controller.signal.aborted) return;
      if ([401, 403, 404].includes(response.status)) {
        onDenied();
        return;
      }
      if (response.status === 409) {
        setConflict(true);
        setError(t.orderNoteConflict);
        return;
      }
      if (response.status === 400) {
        setError(t.orderNoteInvalid);
        return;
      }
      if (response.status === 429) {
        setError(messages[locale].auth.limited);
        return;
      }
      if (!response.ok) throw new Error("Unconfirmed note change");
      const result = deleting
        ? orderNoteDeletedOutput.parse(await response.json())
        : orderNoteUpdatedOutput.parse(await response.json());
      if (controller.signal.aborted) return;
      if (
        result.id !== note.id ||
        (result.revision !== note.revision + 1 &&
          (deleting || result.revision !== note.revision))
      ) {
        throw new Error("Unexpected note revision");
      }
      onClose(true);
    } catch {
      if (!controller.signal.aborted) {
        setUncertain(true);
        setError(t.orderNoteChangeUncertain);
      }
    } finally {
      if (active.current === controller) active.current = null;
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !active.current && !pending) {
          onClose(conflict || uncertain);
        }
      }}
    >
      <DialogContent
        closeLabel={messages[locale].common.close}
        closeDisabled={pending}
        onOpenAutoFocus={(event) => {
          if (deleting) {
            event.preventDefault();
            cancel.current?.focus();
          }
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {deleting ? t.orderNoteDelete : t.orderNoteEdit}
          </DialogTitle>
          <DialogDescription>
            {deleting ? t.orderNoteDeleteHint : t.orderNoteEditHint}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex min-w-0 flex-col gap-3"
          onSubmit={form.handleSubmit(submit)}
        >
          {!deleting && (
            <>
              <Label htmlFor={fieldId}>{t.orderNoteBody}</Label>
              <Textarea
                {...form.register("body")}
                id={fieldId}
                maxLength={2000}
                rows={4}
                readOnly={pending || conflict || uncertain}
                aria-describedby={`${fieldId}-length`}
              />
              <p
                id={`${fieldId}-length`}
                className="text-muted-foreground text-xs tabular-nums"
              >
                {body.length}/2000
              </p>
            </>
          )}
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button
              ref={cancel}
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => onClose(conflict || uncertain)}
            >
              {conflict || uncertain ? t.orderNoteRefresh : t.orderNoteCancel}
            </Button>
            {!conflict && (
              <Button
                type="submit"
                variant={deleting ? "destructive" : "default"}
                disabled={pending || !valid}
              >
                {pending
                  ? t.orderNotePending
                  : deleting
                    ? t.orderNoteConfirmDelete
                    : t.orderNoteSaveEdit}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
