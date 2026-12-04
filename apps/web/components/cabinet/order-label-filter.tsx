"use client";

import { type Locale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  WorkspaceIcon,
} from "@freight/ui";
import { Link, useRouter } from "@freight/ui/navigation";
import { useState, useTransition } from "react";
import { type OrderLabel, OrderLabelDot } from "./order-label-badges";

export function OrderLabelFilter({
  locale,
  catalog,
  labelId,
  clearHref,
  status,
  archived = false,
}: {
  locale: Locale;
  catalog: OrderLabel[] | null;
  labelId: string | undefined;
  clearHref: string;
  status: "DRAFT" | "SUBMITTED" | undefined;
  archived?: boolean;
}) {
  const t = messages[locale].workspace;
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = catalog?.find((label) => label.id === labelId);
  const visible = catalog?.filter((label) =>
    label.name
      .toLocaleLowerCase(locale)
      .includes(query.trim().toLocaleLowerCase(locale)),
  );
  function href(id: string) {
    const params = new URLSearchParams({ labelId: id });
    if (archived) params.set("archived", "true");
    else if (status) params.set("status", status);
    return `/orders?${params}`;
  }
  function changeOpen(next: boolean) {
    setOpen(next);
    setQuery("");
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {catalog === null ? (
        <Alert variant="destructive">
          <AlertDescription>
            {t.orderLabelLoadFailed}
            <Button
              variant="outline"
              className="mt-2"
              disabled={refreshing}
              onClick={() => startTransition(() => router.refresh())}
            >
              {t.orderHistoryRetry}
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <Popover open={open} onOpenChange={changeOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              className="max-w-full min-w-0 justify-between"
              aria-label={`${t.orderLabelFilter}: ${selected?.name ?? t.orderLabelAll}`}
            >
              {selected && <OrderLabelDot color={selected.color} />}
              <span className="truncate">
                {selected?.name ?? t.orderLabelAll}
              </span>
              <WorkspaceIcon name="chevronDown" />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            aria-label={t.orderLabelFilter}
            className="flex w-72 flex-col gap-2"
          >
            <Input
              aria-label={t.orderLabelSearch}
              placeholder={t.orderLabelSearch}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              maxLength={48}
            />
            <div className="max-h-56 overflow-y-auto">
              <Button
                asChild
                variant="ghost"
                className="h-auto min-h-9 w-full justify-between"
              >
                <Link
                  href={clearHref}
                  prefetch={false}
                  aria-current={!labelId ? "true" : undefined}
                  onClick={() => changeOpen(false)}
                >
                  {t.orderLabelAll}
                  {!labelId && <WorkspaceIcon name="check" />}
                </Link>
              </Button>
              {visible?.map((label) => (
                <Button
                  key={label.id}
                  asChild
                  variant="ghost"
                  className="h-auto min-h-9 w-full justify-start whitespace-normal text-left"
                >
                  <Link
                    href={href(label.id)}
                    prefetch={false}
                    aria-current={label.id === labelId ? "true" : undefined}
                    onClick={() => changeOpen(false)}
                  >
                    <OrderLabelDot color={label.color} />
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      {label.name}
                    </span>
                    {label.id === labelId && <WorkspaceIcon name="check" />}
                  </Link>
                </Button>
              ))}
              {visible?.length === 0 && (
                <p className="p-2 text-muted-foreground text-xs">
                  {catalog.length
                    ? t.orderLabelNoResults
                    : t.orderLabelCatalogEmpty}
                </p>
              )}
            </div>
          </PopoverContent>
        </Popover>
      )}
      {labelId && (
        <Button asChild variant="ghost">
          <Link href={clearHref} prefetch={false}>
            {t.orderLabelClearFilter}
          </Link>
        </Button>
      )}
    </div>
  );
}
