"use client";

import { equipmentCategoryPage } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import {
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  WorkspaceIcon,
} from "@freight/ui";
import { useEffect, useState } from "react";
import type { z } from "zod";

type Category = z.infer<typeof equipmentCategoryPage>["items"][number];

async function readCategories(signal: AbortSignal) {
  const items: Category[] = [];
  let offset = 0;
  for (;;) {
    const response = await fetch("/api/auth/equipment-categories/search", {
      method: "POST",
      headers: { "content-type": "application/json" },
      cache: "no-store",
      redirect: "error",
      signal,
      body: JSON.stringify({ query: "", offset }),
    });
    if (!response.ok) throw new Error("Category request failed");
    const page = equipmentCategoryPage.parse(await response.json());
    items.push(...page.items.filter((item) => item.active));
    if (!page.hasMore) return items;
    offset += page.items.length;
    if (!page.items.length || offset > 10000)
      throw new Error("Invalid category page");
  }
}

export function CategoryPicker({
  locale,
  value,
  onChange,
  disabled,
  invalid,
}: {
  locale: Locale;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  invalid: boolean;
}) {
  const t = messages[locale].workspace;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    attempt: number;
    items: Category[] | null;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void readCategories(
      AbortSignal.any([controller.signal, AbortSignal.timeout(25000)]),
    )
      .then((items) => {
        if (!controller.signal.aborted) setResult({ attempt, items });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ attempt, items: null });
      });
    return () => controller.abort();
  }, [attempt]);
  const current = result?.attempt === attempt ? result : null;
  const name = (item: Category) =>
    locale === "ru" ? item.nameRu : item.nameEn;
  const selected = current?.items?.find((item) => item.id === value);
  const filtered = current?.items?.filter((item) =>
    name(item).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id="equipment-category"
          variant="outline"
          className="w-full justify-between"
          aria-invalid={invalid}
          aria-describedby={invalid ? "equipment-category-error" : undefined}
          disabled={disabled}
        >
          <span className="truncate">
            {selected ? name(selected) : t.equipmentCategoryChoose}
          </span>
          <WorkspaceIcon name="chevronDown" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[var(--radix-popover-trigger-width)]"
        aria-label={t.equipmentCategory}
      >
        <div className="flex flex-col gap-2">
          <Input
            aria-label={t.equipmentCategorySearch}
            placeholder={t.equipmentCategorySearch}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            maxLength={100}
          />
          {!current ? (
            <p role="status">{messages[locale].auth.submitting}</p>
          ) : !current.items ? (
            <>
              <p role="alert">{t.equipmentCategoryFailed}</p>
              <Button
                variant="outline"
                onClick={() => setAttempt((n) => n + 1)}
              >
                {messages[locale].auth.retry}
              </Button>
            </>
          ) : (
            <div className="max-h-56 overflow-y-auto">
              {filtered?.length === 0 && (
                <p role="status">{t.equipmentCategoryEmpty}</p>
              )}
              {filtered?.map((item) => (
                <Button
                  key={item.id}
                  variant="ghost"
                  className="h-auto min-h-9 w-full justify-between whitespace-normal text-left"
                  aria-pressed={item.id === value}
                  onClick={() => {
                    onChange(item.id);
                    setOpen(false);
                    setQuery("");
                  }}
                >
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {name(item)}
                  </span>
                  {item.id === value && <WorkspaceIcon name="check" />}
                </Button>
              ))}
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
