"use client";

import {
  orderCommandInput,
  orderNoteCreatedOutput,
  orderNotesOutput,
} from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import { Alert, AlertDescription, Button, Label, Textarea } from "@freight/ui";
import { useRouter } from "@freight/ui/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { requestOrder } from "../../lib/order-request";
import { DetailSection } from "./detail-page";
import { orderDate } from "./order-display";
import { NoteActions } from "./order-note-actions";

type NotesPage = z.infer<typeof orderNotesOutput>;
type NotesAccess =
  | { kind: "allowed"; data: NotesPage }
  | { kind: "anonymous" | "denied" | "missing" | "limited" | "unavailable" };
type NotesProps = {
  locale: Locale;
  orderId: string;
  timeZone: string;
  readOnly?: boolean;
};

function denied(status: number) {
  return status === 401 || status === 403 || status === 404;
}

function NoteComposer({
  locale,
  orderId,
  onDenied,
}: Pick<NotesProps, "locale" | "orderId"> & { onDenied: () => void }) {
  const t = messages[locale].workspace;
  const router = useRouter();
  const fieldId = useId();
  const form = useForm<{ body: string }>({ defaultValues: { body: "" } });
  const body = form.watch("body");
  const [retry, setRetry] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const requestId = useRef<string | null>(null);
  const active = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, []);

  const valid = orderCommandInput.safeParse({
    action: "note-create",
    id: orderId,
    requestId: orderId,
    body,
  }).success;

  async function submit(values: { body: string }) {
    if (active.current || conflict) return;
    const id = requestId.current ?? crypto.randomUUID();
    const command = orderCommandInput.safeParse({
      action: "note-create",
      id: orderId,
      requestId: id,
      body: values.body,
    });
    if (!command.success) {
      setError(t.orderNoteInvalid);
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    requestId.current = id;
    setError("");
    setSaved(false);
    try {
      const response = await requestOrder(command.data, controller.signal);
      if (controller.signal.aborted) return;
      if (denied(response.status)) {
        onDenied();
        return;
      }
      if (response.status === 409) {
        setConflict(true);
        setError(t.orderNoteCreateConflict);
        return;
      }
      if (response.status === 400) {
        requestId.current = null;
        setRetry(false);
        setError(t.orderNoteInvalid);
        return;
      }
      if (!response.ok) {
        setRetry(true);
        setError(
          response.status === 429
            ? messages[locale].auth.limited
            : t.orderNoteUncertain,
        );
        return;
      }
      const result = orderNoteCreatedOutput.parse(await response.json());
      if (controller.signal.aborted) return;
      if (result.note.body !== values.body.replace(/\r\n?/g, "\n").trim()) {
        throw new Error("Unexpected saved note");
      }
      requestId.current = null;
      form.resetField("body");
      setRetry(false);
      setSaved(true);
      router.refresh();
    } catch {
      if (!controller.signal.aborted) {
        setRetry(true);
        setError(t.orderNoteUncertain);
      }
    } finally {
      if (active.current === controller) active.current = null;
    }
  }

  return (
    <form
      className="flex min-w-0 flex-col gap-2"
      onSubmit={form.handleSubmit(submit)}
    >
      <Label htmlFor={fieldId}>{t.orderNoteBody}</Label>
      <Textarea
        {...form.register("body")}
        id={fieldId}
        maxLength={2000}
        rows={3}
        readOnly={form.formState.isSubmitting || retry || conflict}
        aria-describedby={`${fieldId}-hint`}
      />
      <p id={`${fieldId}-hint`} className="text-muted-foreground text-xs">
        {t.orderNoteHint}{" "}
        <span className="tabular-nums">{body.length}/2000</span>
      </p>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {conflict ? (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          disabled={form.formState.isSubmitting}
          onClick={() => {
            requestId.current = null;
            form.resetField("body");
            setConflict(false);
            setRetry(false);
            setError("");
            router.refresh();
          }}
        >
          {t.orderNoteDiscard}
        </Button>
      ) : (
        <Button
          type="submit"
          className="self-start"
          disabled={!valid || form.formState.isSubmitting}
        >
          {form.formState.isSubmitting
            ? t.orderNotePending
            : retry
              ? t.orderNoteRetry
              : t.orderNoteAdd}
        </Button>
      )}
      <p role="status" className="text-muted-foreground text-xs">
        {saved ? t.orderNoteSaved : ""}
      </p>
    </form>
  );
}

function NoteList({
  locale,
  orderId,
  timeZone,
  readOnly = false,
  initial,
  onDenied,
}: NotesProps & { initial: NotesPage; onDenied: () => void }) {
  const t = messages[locale].workspace;
  const [page, setPage] = useState<NotesPage | null>(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const active = useRef<AbortController | null>(null);
  const listFocus = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, []);

  async function load(reset = false) {
    if (active.current) {
      if (!reset) return;
      active.current.abort();
    }
    const beforeId = reset ? undefined : page?.nextBeforeId;
    if (!reset && page && !beforeId) return;
    if (reset) setPage(null);
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError("");
    setAnnouncement("");
    try {
      const response = await requestOrder(
        {
          action: "notes",
          id: orderId,
          ...(beforeId ? { beforeId } : {}),
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (denied(response.status)) {
        onDenied();
        return;
      }
      if (!response.ok) {
        setError(
          response.status === 429
            ? messages[locale].auth.limited
            : t.orderNotesFailed,
        );
        return;
      }
      const next = orderNotesOutput.parse(await response.json());
      if (controller.signal.aborted) return;
      const previous = beforeId ? (page?.items ?? []) : [];
      const last = previous.at(-1);
      const seen = new Set(previous.map((item) => item.id));
      if (
        beforeId &&
        (!last ||
          next.items.some(
            (item) =>
              seen.has(item.id) ||
              item.createdAt > last.createdAt ||
              (item.createdAt === last.createdAt && item.id >= last.id),
          ))
      ) {
        throw new Error("Unexpected notes page");
      }
      setPage({ ...next, items: [...previous, ...next.items] });
      setAnnouncement(t.orderNotesLoaded);
    } catch {
      if (!controller.signal.aborted) setError(t.orderNotesFailed);
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(false);
      }
    }
  }

  return (
    <div ref={listFocus} tabIndex={-1} className="flex min-w-0 flex-col gap-3">
      {page?.items.length === 0 && (
        <p className="text-muted-foreground">{t.orderNotesEmpty}</p>
      )}
      {page && page.items.length > 0 && (
        <ol className="divide-y divide-border">
          {page.items.map((note) => (
            <li key={note.id} className="flex min-w-0 flex-col gap-1 py-3">
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
                <p className="font-medium [overflow-wrap:anywhere]">
                  {note.author.firstName} {note.author.lastName}
                </p>
                <time
                  dateTime={note.createdAt}
                  className="text-muted-foreground text-xs tabular-nums"
                >
                  {orderDate(locale, note.createdAt, timeZone)}
                </time>
                {!readOnly && (
                  <div className="ml-auto">
                    <NoteActions
                      locale={locale}
                      orderId={orderId}
                      note={note}
                      disabled={pending}
                      onReload={() => void load(true)}
                      onDenied={onDenied}
                      restoreListFocus={() => listFocus.current?.focus()}
                    />
                  </div>
                )}
              </div>
              {note.editedAt && (
                <p className="text-muted-foreground text-xs">
                  {t.orderNoteEdited}{" "}
                  <time dateTime={note.editedAt}>
                    {orderDate(locale, note.editedAt, timeZone)}
                  </time>
                </p>
              )}
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                {note.body}
              </p>
            </li>
          ))}
        </ol>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {(!page || page.hasMore) && (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          disabled={pending}
          onClick={() => void load()}
        >
          {pending
            ? t.orderNotesLoading
            : error
              ? t.orderHistoryRetry
              : t.orderHistoryMore}
        </Button>
      )}
      <p role="status" className="sr-only">
        {pending ? t.orderNotesLoading : announcement}
      </p>
    </div>
  );
}

export function OrderNotes({
  initial,
  readOnly = false,
  ...props
}: NotesProps & { initial: NotesAccess }) {
  const t = messages[props.locale].workspace;
  const router = useRouter();
  const [blocked, setBlocked] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const onDenied = () => setBlocked(true);
  return (
    <DetailSection title={t.orderNotes}>
      {blocked ||
      initial.kind === "anonymous" ||
      initial.kind === "denied" ||
      initial.kind === "missing" ? (
        <Alert variant="destructive">
          <AlertDescription>{t.orderMissing}</AlertDescription>
        </Alert>
      ) : initial.kind === "allowed" ? (
        <>
          {!readOnly && (
            <NoteComposer
              locale={props.locale}
              orderId={props.orderId}
              onDenied={onDenied}
            />
          )}
          <NoteList
            key={initial.data.items
              .map((item) => `${item.id}:${item.revision}`)
              .join(",")}
            {...props}
            readOnly={readOnly}
            initial={initial.data}
            onDenied={onDenied}
          />
        </>
      ) : (
        <>
          <Alert variant="destructive">
            <AlertDescription>
              {initial.kind === "limited"
                ? messages[props.locale].auth.limited
                : t.orderNotesFailed}
            </AlertDescription>
          </Alert>
          <Button
            variant="outline"
            type="button"
            className="self-start"
            disabled={refreshing}
            onClick={() => startTransition(() => router.refresh())}
          >
            {refreshing ? t.orderNotesLoading : t.orderHistoryRetry}
          </Button>
        </>
      )}
    </DetailSection>
  );
}
