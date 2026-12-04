"use client";

import { orderHistoryOutput } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import { Alert, AlertDescription, Button, WorkspaceIcon } from "@freight/ui";
import { useEffect, useRef, useState } from "react";
import type { z } from "zod";
import { requestOrder } from "../../lib/order-request";
import { DetailSection } from "./detail-page";
import { orderDate } from "./order-display";

type HistoryPage = z.infer<typeof orderHistoryOutput>;
type HistoryError =
  | "anonymous"
  | "denied"
  | "missing"
  | "limited"
  | "unavailable";
type HistoryAccess =
  | { kind: "allowed"; data: HistoryPage }
  | { kind: HistoryError };

function failure(status: number): HistoryError {
  if (status === 401) return "anonymous";
  if (status === 403) return "denied";
  if (status === 404) return "missing";
  if (status === 429) return "limited";
  return "unavailable";
}

export function OrderHistory({
  locale,
  orderId,
  source,
  timeZone,
  initial,
}: {
  locale: Locale;
  orderId: string;
  source: "COMPANY" | "MARKETPLACE";
  timeZone: string;
  initial: HistoryAccess;
}) {
  const t = messages[locale].workspace;
  const [page, setPage] = useState<HistoryPage | null>(
    initial.kind === "allowed" ? initial.data : null,
  );
  const [error, setError] = useState<HistoryError | null>(
    initial.kind === "allowed" ? null : initial.kind,
  );
  const [pending, setPending] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, []);

  async function load() {
    if (active.current || (page && !page.hasMore)) return;
    const beforeRevision = page?.nextBeforeRevision ?? undefined;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError(null);
    setAnnouncement("");
    try {
      const response = await requestOrder(
        {
          action: "history",
          id: orderId,
          ...(beforeRevision === undefined ? {} : { beforeRevision }),
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (!response.ok) {
        const kind = failure(response.status);
        if (kind === "anonymous" || kind === "denied" || kind === "missing") {
          setPage(null);
        }
        setError(kind);
        return;
      }
      const next = orderHistoryOutput.parse(await response.json());
      if (controller.signal.aborted) return;
      if (
        beforeRevision !== undefined &&
        next.items.some((item) => item.revision >= beforeRevision)
      ) {
        throw new Error("Unexpected history page");
      }
      setPage({
        ...next,
        items: [...(page?.items ?? []), ...next.items],
      });
      setAnnouncement(t.orderHistoryLoaded);
    } catch {
      if (!controller.signal.aborted) setError("unavailable");
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(false);
      }
    }
  }

  const labels = {
    CREATED: t.orderHistoryCreated,
    UPDATED: t.orderHistoryUpdated,
    ARCHIVED: t.orderHistoryArchived,
    RESTORED: t.orderHistoryRestored,
    SUBMITTED:
      source === "COMPANY"
        ? t.orderHistorySubmitted
        : t.requestHistorySubmitted,
  };
  const icons = {
    CREATED: "requests",
    UPDATED: "edit",
    ARCHIVED: "requests",
    RESTORED: "check",
    SUBMITTED: "check",
  } as const;
  const retry = error === "limited" || error === "unavailable";

  return (
    <DetailSection title={t.orderHistory}>
      {page?.items.length === 0 && !error && (
        <p className="text-muted-foreground">{t.orderHistoryEmpty}</p>
      )}
      {page && page.items.length > 0 && (
        <ol className="divide-y divide-border">
          {page.items.map((item) => (
            <li
              key={item.revision}
              className="flex min-w-0 items-start gap-3 py-3"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <WorkspaceIcon name={icons[item.kind]} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium">{labels[item.kind]}</p>
                <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
                  {item.actor.firstName} {item.actor.lastName}
                </p>
                <time
                  dateTime={item.createdAt}
                  className="text-muted-foreground text-xs tabular-nums"
                >
                  {orderDate(locale, item.createdAt, timeZone)}
                </time>
              </div>
            </li>
          ))}
        </ol>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>
            {error === "limited"
              ? messages[locale].auth.limited
              : error === "missing"
                ? t.orderMissing
                : error === "anonymous" || error === "denied"
                  ? t.orderDenied
                  : t.orderHistoryFailed}
          </AlertDescription>
        </Alert>
      )}
      {(retry || page?.hasMore || pending) && (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          disabled={pending}
          onClick={() => void load()}
        >
          {pending
            ? t.orderHistoryLoading
            : retry
              ? t.orderHistoryRetry
              : t.orderHistoryMore}
        </Button>
      )}
      <p role="status" className="sr-only">
        {pending ? t.orderHistoryLoading : announcement}
      </p>
    </DetailSection>
  );
}
