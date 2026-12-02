"use client";

import { type Locale, messages } from "@freight/i18n";
import { Button, Field, FieldLabel, Input } from "@freight/ui";
import { useId, useState } from "react";

export function ProofCodeForm({
  locale,
  hint,
  disabled,
  onSubmit,
}: {
  locale: Locale;
  hint: string;
  disabled: boolean;
  onSubmit: (code: string) => Promise<void>;
}) {
  const t = messages[locale].auth;
  const id = useId();
  const [code, setCode] = useState("");
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || code.trim().length !== 43) return;
        const value = code.trim();
        setCode("");
        void onSubmit(value);
      }}
    >
      <p className="text-muted-foreground text-sm">{hint}</p>
      <Field>
        <FieldLabel htmlFor={id}>{t.proofCode}</FieldLabel>
        <Input
          id={id}
          type="password"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={43}
          value={code}
          disabled={disabled}
          onChange={(event) => setCode(event.target.value)}
        />
      </Field>
      <Button type="submit" disabled={disabled || code.trim().length !== 43}>
        {t.proofSubmit}
      </Button>
    </form>
  );
}
