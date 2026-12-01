"use client";

import { getAuthMessage, type Locale, messages } from "@freight/i18n";
import {
  Button,
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  WorkspaceIcon,
} from "@freight/ui";
import { type Ref, useMemo, useState } from "react";

function zoneLabel(zone: string, locale: Locale) {
  const name = new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    timeZoneName: "longGeneric",
  })
    .formatToParts(new Date())
    .find((part) => part.type === "timeZoneName")?.value;
  return name ? `${name} · ${zone}` : zone;
}

export function TimeZonePicker({
  locale,
  value,
  onChange,
  onBlur,
  inputRef,
  disabled,
  error,
}: {
  locale: Locale;
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  inputRef: Ref<HTMLButtonElement>;
  disabled: boolean;
  error: string | undefined;
}) {
  const t = messages[locale].auth;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const items = useMemo(() => {
    if (!open) return [];
    return [...new Set(["UTC", value, ...Intl.supportedValuesOf("timeZone")])]
      .sort()
      .map((id) => ({ id, name: zoneLabel(id, locale) }));
  }, [open, value, locale]);
  const filtered = items.filter((item) =>
    item.name.toLowerCase().includes(query.trim().toLowerCase()),
  );

  function changeOpen(next: boolean) {
    setOpen(next);
    setQuery("");
  }

  return (
    <Field data-invalid={Boolean(error)}>
      <FieldLabel id="account-time-zone-label" htmlFor="account-time-zone">
        {t.timeZone}
      </FieldLabel>
      <Popover open={open} onOpenChange={changeOpen}>
        <PopoverTrigger asChild>
          <Button
            id="account-time-zone"
            ref={inputRef}
            type="button"
            variant="outline"
            className="w-full justify-between"
            aria-labelledby="account-time-zone-label account-time-zone-value"
            aria-invalid={Boolean(error)}
            aria-describedby={
              error
                ? "account-time-zone-hint account-time-zone-error"
                : "account-time-zone-hint"
            }
            disabled={disabled}
            onBlur={onBlur}
          >
            <span id="account-time-zone-value" className="truncate">
              {zoneLabel(value, locale)}
            </span>
            <WorkspaceIcon name="chevronDown" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          aria-label={t.timeZone}
          className="w-[var(--radix-popover-trigger-width)]"
        >
          <div className="flex flex-col gap-2">
            <Input
              aria-label={t.timeZoneSearch}
              placeholder={t.timeZoneSearch}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              maxLength={100}
            />
            <div className="max-h-56 overflow-y-auto">
              {filtered.length === 0 && <p role="status">{t.timeZoneEmpty}</p>}
              {filtered.map((item) => (
                <Button
                  key={item.id}
                  type="button"
                  variant="ghost"
                  className="h-auto min-h-9 w-full justify-between whitespace-normal text-left"
                  aria-pressed={item.id === value}
                  onClick={() => {
                    onChange(item.id);
                    changeOpen(false);
                  }}
                >
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {item.name}
                  </span>
                  {item.id === value && <WorkspaceIcon name="check" />}
                </Button>
              ))}
            </div>
          </div>
        </PopoverContent>
      </Popover>
      <FieldDescription id="account-time-zone-hint">
        {t.timeZoneHint}
      </FieldDescription>
      <FieldError id="account-time-zone-error">
        {getAuthMessage(locale, error)}
      </FieldError>
    </Field>
  );
}
