"use client";

import {
  type OrderCommand,
  orderCommandInput,
  orderLabelAssignmentOutput,
  orderLabelCreatedOutput,
  orderLabelDeletedOutput,
  orderLabelsOutput,
  orderLabelUpdatedOutput,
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
  WorkspaceIcon,
} from "@freight/ui";
import { useRouter } from "@freight/ui/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import type { z } from "zod";
import { requestOrder } from "../../lib/order-request";
import { DetailSection } from "./detail-page";
import {
  type OrderLabel,
  OrderLabelBadges,
  OrderLabelDot,
} from "./order-label-badges";
import { OrderLabelEditor } from "./order-label-editor";

type Catalog = z.infer<typeof orderLabelsOutput>;
export type LabelWrite = Extract<
  OrderCommand,
  { action: "label-create" | "label-edit" | "label-delete" | "label-set" }
>;
type Mode =
  | { kind: "catalog" }
  | { kind: "create" }
  | { kind: "edit" | "delete"; label: OrderLabel };

function confirmResult(command: LabelWrite, payload: unknown) {
  switch (command.action) {
    case "label-create":
      orderLabelCreatedOutput.parse(payload);
      return;
    case "label-edit":
      if (orderLabelUpdatedOutput.parse(payload).label.id !== command.labelId)
        throw new Error("Unexpected label ID");
      return;
    case "label-delete":
      if (orderLabelDeletedOutput.parse(payload).id !== command.labelId)
        throw new Error("Unexpected label ID");
      return;
    case "label-set": {
      const result = orderLabelAssignmentOutput.parse(payload);
      if (
        result.orderId !== command.id ||
        result.labelId !== command.labelId ||
        result.assigned !== command.assigned
      ) {
        throw new Error("Unexpected assignment");
      }
    }
  }
}

export function OrderLabels({
  locale,
  orderId,
  labels,
}: {
  locale: Locale;
  orderId: string;
  labels: OrderLabel[];
}) {
  const t = messages[locale].workspace;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [mode, setMode] = useState<Mode>({ kind: "catalog" });
  const [phase, setPhase] = useState<"idle" | "loading" | "saving">("idle");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const active = useRef<AbortController | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const assigned = new Set(catalog?.assignedIds);
  const visible = catalog?.items.filter((label) =>
    label.name
      .toLocaleLowerCase(locale)
      .includes(query.trim().toLocaleLowerCase(locale)),
  );
  const busy = phase !== "idle";
  const disabled = busy || needsRefresh;

  useEffect(() => {
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, []);

  useEffect(() => {
    if (mode.kind === "catalog" && catalog) search.current?.focus();
    if (mode.kind === "delete") cancel.current?.focus();
  }, [mode, catalog]);

  async function readCatalog(signal: AbortSignal) {
    const response = await requestOrder(
      { action: "labels", id: orderId },
      signal,
    );
    if (signal.aborted) return false;
    if ([401, 403, 404].includes(response.status)) {
      setCatalog(null);
      setMode({ kind: "catalog" });
      setError(t.orderMissing);
      return false;
    }
    if (!response.ok) {
      setError(
        response.status === 429
          ? messages[locale].auth.limited
          : t.orderLabelLoadFailed,
      );
      return false;
    }
    const next = orderLabelsOutput.parse(await response.json());
    if (signal.aborted) return false;
    setCatalog(next);
    return true;
  }

  async function load() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPhase("loading");
    setError("");
    setAnnouncement("");
    try {
      if (await readCatalog(controller.signal)) {
        setNeedsRefresh(false);
        setMode({ kind: "catalog" });
      } else if (!controller.signal.aborted) {
        setNeedsRefresh(true);
      }
    } catch {
      if (!controller.signal.aborted) {
        setNeedsRefresh(true);
        setError(t.orderLabelLoadFailed);
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPhase("idle");
      }
    }
  }

  function changeOpen(next: boolean) {
    if (phase === "saving" || (next && refreshing)) return;
    if (next) {
      setOpen(true);
      setCatalog(null);
      setMode({ kind: "catalog" });
      setQuery("");
      setNeedsRefresh(false);
      void load();
    } else {
      active.current?.abort();
      active.current = null;
      setPhase("idle");
      setOpen(false);
      startTransition(() => router.refresh());
    }
  }

  function choose(next: Mode) {
    if (disabled) return;
    setError("");
    setAnnouncement("");
    setMode(next);
  }

  async function write(command: LabelWrite) {
    if (active.current || needsRefresh) return;
    const parsed = orderCommandInput.safeParse(command);
    if (!parsed.success) {
      setError(t.orderLabelInvalid);
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setPhase("saving");
    setError("");
    setAnnouncement("");
    let confirmed = false;
    try {
      const response = await requestOrder(command, controller.signal);
      if (controller.signal.aborted) return;
      if (response.status === 401 || response.status === 403) {
        setCatalog(null);
        setMode({ kind: "catalog" });
        setNeedsRefresh(true);
        setError(t.orderMissing);
        return;
      }
      if (response.status === 404 || response.status === 409) {
        setNeedsRefresh(true);
        setError(t.orderLabelConflict);
        return;
      }
      if (response.status === 429 || response.status === 400) {
        setError(
          response.status === 429
            ? messages[locale].auth.limited
            : t.orderLabelInvalid,
        );
        return;
      }
      if (!response.ok) throw new Error("Unconfirmed label change");
      confirmResult(command, await response.json());
      if (controller.signal.aborted) return;
      confirmed = true;
      if (await readCatalog(controller.signal)) {
        setMode({ kind: "catalog" });
        setQuery("");
        setAnnouncement(t.orderLabelSaved);
      } else if (!controller.signal.aborted) {
        setNeedsRefresh(true);
        setError(t.orderLabelReadbackFailed);
      }
    } catch {
      if (!controller.signal.aborted) {
        setNeedsRefresh(true);
        setError(
          confirmed ? t.orderLabelReadbackFailed : t.orderLabelUncertain,
        );
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPhase("idle");
      }
    }
  }

  const title =
    mode.kind === "create"
      ? t.orderLabelCreate
      : mode.kind === "edit"
        ? t.orderLabelEdit
        : mode.kind === "delete"
          ? t.orderLabelDelete
          : t.orderLabelManage;

  return (
    <DetailSection
      title={t.orderLabels}
      action={
        <Dialog open={open} onOpenChange={changeOpen}>
          <DialogTrigger asChild>
            <Button variant="outline" size="sm" aria-disabled={refreshing}>
              {t.orderLabelManage}
            </Button>
          </DialogTrigger>
          <DialogContent
            closeLabel={messages[locale].common.close}
            closeDisabled={phase === "saving"}
          >
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription>
                {mode.kind === "create"
                  ? t.orderLabelCreateHint
                  : mode.kind === "edit"
                    ? t.orderLabelEditHint
                    : mode.kind === "delete"
                      ? t.orderLabelDeleteHint
                      : t.orderLabelManageHint}
              </DialogDescription>
            </DialogHeader>
            <div className="flex min-w-0 flex-col gap-3">
              {mode.kind === "catalog" && catalog && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button
                      disabled={disabled || catalog.items.length >= 100}
                      onClick={() => choose({ kind: "create" })}
                    >
                      {t.orderLabelCreate}
                    </Button>
                    <p className="text-muted-foreground text-xs tabular-nums">
                      {t.orderLabelAssigned} {assigned.size}/10
                    </p>
                  </div>
                  <p className="text-muted-foreground text-xs">
                    {t.orderLabelLimit}
                  </p>
                  <Input
                    ref={search}
                    aria-label={t.orderLabelSearch}
                    placeholder={t.orderLabelSearch}
                    value={query}
                    maxLength={48}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                  <ul className="max-h-64 divide-y divide-border overflow-y-auto">
                    {visible?.map((label) => {
                      const checked = assigned.has(label.id);
                      return (
                        <li
                          key={label.id}
                          className="flex min-w-0 flex-wrap items-center gap-1 py-1"
                        >
                          <Button
                            variant="ghost"
                            className="h-auto min-h-9 min-w-0 flex-1 justify-start whitespace-normal text-left"
                            aria-pressed={checked}
                            disabled={
                              disabled || (!checked && assigned.size >= 10)
                            }
                            onClick={() =>
                              void write({
                                action: "label-set",
                                id: orderId,
                                labelId: label.id,
                                assigned: !checked,
                              })
                            }
                          >
                            <OrderLabelDot color={label.color} />
                            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                              {label.name}
                            </span>
                            {checked && <WorkspaceIcon name="check" />}
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`${t.orderLabelEdit}: ${label.name}`}
                            disabled={disabled}
                            onClick={() => choose({ kind: "edit", label })}
                          >
                            <WorkspaceIcon name="edit" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive"
                            aria-label={`${t.orderLabelDelete}: ${label.name}`}
                            disabled={disabled}
                            onClick={() => choose({ kind: "delete", label })}
                          >
                            {t.orderNoteConfirmDelete}
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                  {visible?.length === 0 && (
                    <p className="text-muted-foreground">
                      {catalog.items.length
                        ? t.orderLabelNoResults
                        : t.orderLabelCatalogEmpty}
                    </p>
                  )}
                </>
              )}
              {(mode.kind === "create" || mode.kind === "edit") && (
                <OrderLabelEditor
                  key={mode.kind === "edit" ? mode.label.id : "create"}
                  locale={locale}
                  label={mode.kind === "edit" ? mode.label : null}
                  disabled={disabled}
                  onSubmit={write}
                  onBack={() => choose({ kind: "catalog" })}
                />
              )}
              {mode.kind === "delete" && (
                <>
                  <OrderLabelBadges labels={[mode.label]} />
                  <DialogFooter>
                    <Button
                      ref={cancel}
                      variant="outline"
                      disabled={disabled}
                      onClick={() => choose({ kind: "catalog" })}
                    >
                      {t.orderNoteCancel}
                    </Button>
                    <Button
                      variant="destructive"
                      disabled={disabled}
                      onClick={() =>
                        void write({
                          action: "label-delete",
                          labelId: mode.label.id,
                          expectedName: mode.label.name,
                          expectedColor: mode.label.color,
                        })
                      }
                    >
                      {t.orderNoteConfirmDelete}
                    </Button>
                  </DialogFooter>
                </>
              )}
              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              {needsRefresh && (
                <>
                  {mode.kind !== "catalog" && (
                    <p className="text-muted-foreground text-xs">
                      {t.orderLabelRefreshHint}
                    </p>
                  )}
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => void load()}
                  >
                    {t.orderLabelRefresh}
                  </Button>
                </>
              )}
              <p role="status" className="text-muted-foreground text-xs">
                {phase === "loading"
                  ? t.orderLabelLoading
                  : phase === "saving"
                    ? t.orderLabelPending
                    : announcement}
              </p>
            </div>
          </DialogContent>
        </Dialog>
      }
    >
      {labels.length ? (
        <OrderLabelBadges labels={labels} />
      ) : (
        <p className="text-muted-foreground">{t.orderLabelsEmpty}</p>
      )}
    </DetailSection>
  );
}
