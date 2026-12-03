"use client";

import { orderCategoriesOutput } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import { Field, FieldError, FieldLabel, MultiSelect } from "@freight/ui";
import { type Ref, useEffect, useState } from "react";
import type { z } from "zod";
import { requestOrder } from "../../lib/order-request";

type Category = z.infer<typeof orderCategoriesOutput>["items"][number];

async function loadCategories(regionId: string, signal: AbortSignal) {
  const items: Category[] = [];
  let offset = 0;
  for (;;) {
    const response = await requestOrder(
      { action: "categories", regionId, offset },
      signal,
    );
    if (!response.ok) throw new Error("Order catalog unavailable");
    const page = orderCategoriesOutput.parse(await response.json());
    items.push(...page.items);
    if (!page.hasMore) return items;
    offset += page.items.length;
    if (!page.items.length || offset > 10000)
      throw new Error("Order catalog limit");
  }
}

export function useOrderCatalog(regionId: string) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    regionId: string;
    attempt: number;
    items: Category[] | null;
    failed: boolean;
  } | null>(null);
  useEffect(() => {
    if (!regionId) return;
    const controller = new AbortController();
    setResult(null);
    void loadCategories(regionId, controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) {
          setResult({ regionId, attempt, items, failed: false });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setResult({ regionId, attempt, items: null, failed: true });
        }
      });
    return () => controller.abort();
  }, [regionId, attempt]);
  const current =
    result?.regionId === regionId && result.attempt === attempt ? result : null;
  return {
    items: current?.items ?? null,
    failed: current?.failed ?? false,
    retry: () => setAttempt((value) => value + 1),
  };
}

export function OrderCategoryPicker({
  locale,
  id,
  regionId,
  catalog,
  value,
  onChange,
  onBlur,
  inputRef,
  disabled,
  error,
}: {
  locale: Locale;
  id: string;
  regionId: string;
  catalog: ReturnType<typeof useOrderCatalog>;
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  inputRef: Ref<HTMLButtonElement>;
  disabled: boolean;
  error: string | undefined;
}) {
  const t = messages[locale].workspace;
  const selected = catalog.items?.find((item) => item.id === value);
  const items =
    catalog.items?.map((item) => ({
      id: item.id,
      name: locale === "ru" ? item.nameRu : item.nameEn,
    })) ?? null;
  const errorId = `${id}-error`;
  return (
    <Field data-invalid={Boolean(error)}>
      <FieldLabel htmlFor={id}>{t.equipmentCategory}</FieldLabel>
      <MultiSelect
        id={id}
        label={t.equipmentCategory}
        placeholder={
          regionId ? t.orderSelectCategory : t.orderSelectRegionFirst
        }
        searchLabel={t.orderCategorySearch}
        emptyLabel={t.orderCategoryEmpty}
        loadingLabel={t.orderCatalogLoading}
        errorLabel={t.orderCatalogFailed}
        retryLabel={messages[locale].auth.retry}
        clearUnavailableLabel={t.orderClearCategory}
        selectedLabel={t.orderSelectCategory}
        items={items}
        failed={catalog.failed}
        onRetry={catalog.retry}
        value={value ? [value] : []}
        onChange={(ids) => onChange(ids[0] ?? "")}
        onBlur={onBlur}
        inputRef={inputRef}
        disabled={disabled || !regionId}
        invalid={Boolean(error)}
        errorId={errorId}
        max={1}
      />
      {selected && (
        <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
          {locale === "ru" ? selected.nameRu : selected.nameEn}
        </p>
      )}
      <FieldError id={errorId}>{error}</FieldError>
    </Field>
  );
}
