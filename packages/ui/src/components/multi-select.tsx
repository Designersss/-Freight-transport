"use client";

import { Check, ChevronDown } from "lucide-react";
import { type Ref, useState } from "react";
import { Button } from "./button";
import { Input } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

type Item = { id: string; name: string };

type MultiSelectProps = {
  id: string;
  label: string;
  placeholder: string;
  searchLabel: string;
  emptyLabel: string;
  loadingLabel: string;
  errorLabel: string;
  retryLabel: string;
  clearUnavailableLabel: string;
  selectedLabel: string;
  items: Item[] | null;
  failed: boolean;
  onRetry: () => void;
  value: string[];
  onChange: (value: string[]) => void;
  onBlur: () => void;
  inputRef: Ref<HTMLButtonElement>;
  disabled: boolean;
  invalid: boolean;
  errorId: string;
  max: number;
};

export function MultiSelect({
  id,
  label,
  placeholder,
  searchLabel,
  emptyLabel,
  loadingLabel,
  errorLabel,
  retryLabel,
  clearUnavailableLabel,
  selectedLabel,
  items,
  failed,
  onRetry,
  value,
  onChange,
  onBlur,
  inputRef,
  disabled,
  invalid,
  errorId,
  max,
}: MultiSelectProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const selected = new Set(value);
  const visible = items?.filter((item) =>
    item.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const active = new Set(items?.map((item) => item.id));
  const hasUnavailable = items !== null && value.some((id) => !active.has(id));
  const summary = value.length
    ? `${selectedLabel} ${value.length}`
    : placeholder;

  function changeOpen(next: boolean) {
    setOpen(next);
    setQuery("");
  }

  function select(next: string[]) {
    onChange(next);
    changeOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          ref={inputRef}
          variant="outline"
          className="h-10 w-full justify-between"
          aria-label={label}
          aria-invalid={invalid}
          aria-describedby={
            invalid ? `${id}-summary ${errorId}` : `${id}-summary`
          }
          onBlur={onBlur}
          disabled={disabled}
        >
          <span id={`${id}-summary`} className="truncate">
            {summary}
          </span>
          <ChevronDown aria-hidden="true" className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={label}
        className="w-[var(--radix-popover-trigger-width)]"
      >
        <div className="flex flex-col gap-2">
          <Input
            aria-label={searchLabel}
            placeholder={searchLabel}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            maxLength={100}
            disabled={disabled}
          />
          {failed ? (
            <div className="flex flex-col gap-2">
              <p role="alert" className="text-xs text-destructive">
                {errorLabel}
              </p>
              <Button variant="outline" onClick={onRetry} disabled={disabled}>
                {retryLabel}
              </Button>
            </div>
          ) : items === null ? (
            <p role="status" className="text-xs text-muted-foreground">
              {loadingLabel}
            </p>
          ) : (
            <>
              {hasUnavailable && (
                <Button
                  variant="outline"
                  disabled={disabled}
                  onClick={() => select(value.filter((id) => active.has(id)))}
                >
                  {clearUnavailableLabel}
                </Button>
              )}
              <div className="max-h-56 overflow-y-auto">
                {visible?.length === 0 && (
                  <p
                    role="status"
                    className="p-2 text-xs text-muted-foreground"
                  >
                    {emptyLabel}
                  </p>
                )}
                {visible?.map((item) => {
                  const checked = selected.has(item.id);
                  return (
                    <Button
                      key={item.id}
                      variant="ghost"
                      className="h-auto min-h-9 w-full justify-between whitespace-normal text-left"
                      aria-pressed={checked}
                      disabled={disabled || (!checked && value.length >= max)}
                      onClick={() =>
                        select(
                          checked
                            ? value.filter((id) => id !== item.id)
                            : [...value, item.id],
                        )
                      }
                    >
                      <span>{item.name}</span>
                      {checked && <Check aria-hidden="true" />}
                    </Button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
