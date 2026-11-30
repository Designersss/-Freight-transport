"use client";

import { geographySearchOutput } from "@freight/auth/contracts";
import { getAuthMessage, type Locale, messages } from "@freight/i18n";
import { Badge, Field, FieldError, FieldLabel, MultiSelect } from "@freight/ui";
import { type Ref, useEffect, useState } from "react";
import { Controller, type UseFormReturn } from "react-hook-form";
import type { ProfileValues } from "./profile-fields";

export type RegionAccess =
  | { type: "email"; token: string }
  | { type: "telegram"; draftId: string }
  | { type: "session" };

type Region = { id: string; name: string };

async function fetchRegions(access: RegionAccess, signal: AbortSignal) {
  const items: Region[] = [];
  let offset = 0;
  for (;;) {
    const response = await fetch("/api/auth/geography/search", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal,
      body: JSON.stringify({ access, query: "", offset }),
    });
    if (!response.ok) throw new Error("Region request failed");
    const page = geographySearchOutput.parse(await response.json());
    for (const item of page.items) {
      if (!("countryCode" in item) || item.countryCode !== "RU")
        throw new Error("Invalid region");
      items.push({ id: item.id, name: item.name });
    }
    if (!page.hasMore) return items;
    offset += page.items.length;
    if (page.items.length === 0 || offset > 10000)
      throw new Error("Invalid region page");
  }
}

export function RegionPicker({
  locale,
  disabled,
  access,
  value,
  onChange,
  onBlur,
  inputRef,
  error,
  selectedItems = [],
}: {
  locale: Locale;
  disabled: boolean;
  access: RegionAccess;
  value: string[];
  onChange: (value: string[]) => void;
  onBlur: () => void;
  inputRef: Ref<HTMLButtonElement>;
  error: string | undefined;
  selectedItems?: Region[];
}) {
  const t = messages[locale].auth;
  const [result, setResult] = useState<{
    attempt: number;
    items: Region[] | null;
    failed: boolean;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const type = access.type;
  const credential =
    access.type === "email"
      ? access.token
      : access.type === "telegram"
        ? access.draftId
        : "";

  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    void fetchRegions(
      type === "email"
        ? { type, token: credential }
        : type === "telegram"
          ? { type, draftId: credential }
          : { type },
      AbortSignal.any([controller.signal, AbortSignal.timeout(25000)]),
    )
      .then((regions) => {
        if (!controller.signal.aborted)
          setResult({ attempt, items: regions, failed: false });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setResult({ attempt, items: null, failed: true });
      });
    return () => controller.abort();
  }, [type, credential, attempt]);

  const items = result?.attempt === attempt ? result.items : null;
  const known = new Map(
    [...selectedItems, ...(items ?? [])].map((item) => [item.id, item.name]),
  );
  return (
    <Field data-invalid={Boolean(error)}>
      <FieldLabel htmlFor="regionIds">{t.companyRegions}</FieldLabel>
      <MultiSelect
        id="regionIds"
        label={t.companyRegions}
        placeholder={t.regionsPlaceholder}
        searchLabel={t.regionsSearch}
        emptyLabel={t.regionsEmpty}
        loadingLabel={t.regionsLoading}
        errorLabel={t.regionsUnavailable}
        retryLabel={t.retry}
        clearUnavailableLabel={t.regionsClearUnavailable}
        selectedLabel={t.regionsSelected}
        items={items}
        failed={result?.attempt === attempt && result.failed}
        onRetry={() => setAttempt((value) => value + 1)}
        value={value}
        onChange={onChange}
        onBlur={onBlur}
        inputRef={inputRef}
        disabled={disabled}
        invalid={Boolean(error)}
        errorId="region-ids-error"
        max={200}
      />
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={t.companyRegions}>
          {value.map((id) => {
            const name = known.get(id);
            if (!name) return null;
            return (
              <li key={id}>
                <Badge variant="outline" className="whitespace-normal">
                  {name}
                </Badge>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-muted-foreground text-xs">
        <a
          href="https://www.geonames.org/"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2"
        >
          GeoNames
        </a>
        {" · "}
        <a
          href="https://creativecommons.org/licenses/by/4.0/"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2"
        >
          CC BY 4.0
        </a>
      </p>
      <FieldError id="region-ids-error">
        {getAuthMessage(locale, error)}
      </FieldError>
    </Field>
  );
}

export function RegionField({
  form,
  locale,
  disabled,
  access,
}: {
  form: UseFormReturn<ProfileValues>;
  locale: Locale;
  disabled: boolean;
  access: RegionAccess;
}) {
  return (
    <Controller
      control={form.control}
      name="regionIds"
      render={({ field }) => (
        <RegionPicker
          locale={locale}
          disabled={disabled}
          access={access}
          value={field.value}
          onChange={(value) => {
            field.onChange(value);
            form.clearErrors("regionIds");
          }}
          onBlur={field.onBlur}
          inputRef={field.ref}
          error={form.formState.errors.regionIds?.message}
        />
      )}
    />
  );
}
