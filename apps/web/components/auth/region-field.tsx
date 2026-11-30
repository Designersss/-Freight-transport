"use client";

import { geographySearchOutput } from "@freight/auth/contracts";
import { getAuthMessage, type Locale, messages } from "@freight/i18n";
import { Field, FieldError, FieldLabel, MultiSelect } from "@freight/ui";
import { useEffect, useState } from "react";
import { Controller, type UseFormReturn } from "react-hook-form";
import type { ProfileValues } from "./profile-fields";

export type RegionAccess =
  | { type: "email"; token: string }
  | { type: "telegram"; draftId: string };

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
  const t = messages[locale].auth;
  const [result, setResult] = useState<{
    attempt: number;
    items: Region[] | null;
    failed: boolean;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const type = access.type;
  const credential = access.type === "email" ? access.token : access.draftId;

  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    void fetchRegions(
      type === "email"
        ? { type, token: credential }
        : { type, draftId: credential },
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

  const error = form.formState.errors.regionIds?.message;
  return (
    <Field data-invalid={Boolean(error)}>
      <FieldLabel htmlFor="regionIds">{t.companyRegions}</FieldLabel>
      <Controller
        control={form.control}
        name="regionIds"
        render={({ field }) => (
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
            items={result?.attempt === attempt ? result.items : null}
            failed={result?.attempt === attempt && result.failed}
            onRetry={() => setAttempt((value) => value + 1)}
            value={field.value}
            onChange={(value) => {
              field.onChange(value);
              form.clearErrors("regionIds");
            }}
            onBlur={field.onBlur}
            inputRef={field.ref}
            disabled={disabled}
            invalid={Boolean(error)}
            errorId="region-ids-error"
            max={200}
          />
        )}
      />
      <FieldError id="region-ids-error">
        {getAuthMessage(locale, error)}
      </FieldError>
    </Field>
  );
}
