"use client";

import { orderCommandInput } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import { Button, DialogFooter, Input, Label } from "@freight/ui";
import { useEffect, useId } from "react";
import { useForm } from "react-hook-form";
import { type OrderLabel, OrderLabelDot } from "./order-label-badges";
import type { LabelWrite } from "./order-labels";

type Fields = Pick<OrderLabel, "name" | "color">;

export function OrderLabelEditor({
  locale,
  label,
  disabled,
  onSubmit,
  onBack,
}: {
  locale: Locale;
  label: OrderLabel | null;
  disabled: boolean;
  onSubmit: (command: LabelWrite) => Promise<void>;
  onBack: () => void;
}) {
  const t = messages[locale].workspace;
  const fieldId = useId();
  const form = useForm<Fields>({
    defaultValues: { name: label?.name ?? "", color: label?.color ?? "GRAY" },
  });
  const { setFocus } = form;
  useEffect(() => {
    setFocus("name");
  }, [setFocus]);
  const values = form.watch();
  const colors: [Fields["color"], string][] = [
    ["GRAY", t.orderLabelGray],
    ["RED", t.orderLabelRed],
    ["AMBER", t.orderLabelAmber],
    ["GREEN", t.orderLabelGreen],
    ["BLUE", t.orderLabelBlue],
    ["PURPLE", t.orderLabelPurple],
  ];
  function command(input: Fields): LabelWrite {
    return label
      ? {
          action: "label-edit",
          labelId: label.id,
          expectedName: label.name,
          expectedColor: label.color,
          ...input,
        }
      : { action: "label-create", ...input };
  }
  const valid = orderCommandInput.safeParse(command(values)).success;
  const unchanged =
    label &&
    values.name.normalize("NFC").trim() === label.name &&
    values.color === label.color;
  return (
    <form
      className="flex min-w-0 flex-col gap-3"
      onSubmit={form.handleSubmit(async (input) => {
        if (!disabled && valid) await onSubmit(command(input));
      })}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor={fieldId}>{t.orderLabelName}</Label>
        <Input
          {...form.register("name")}
          id={fieldId}
          maxLength={48}
          readOnly={disabled}
          aria-describedby={`${fieldId}-length`}
        />
        <p
          id={`${fieldId}-length`}
          className="text-muted-foreground text-xs tabular-nums"
        >
          {values.name.length}/48
        </p>
      </div>
      <fieldset disabled={disabled} className="grid grid-cols-2 gap-2">
        <legend className="mb-2 font-medium">{t.orderLabelColor}</legend>
        {colors.map(([color, name]) => (
          <Label
            key={color}
            className="flex min-h-9 items-center gap-2 rounded-lg bg-muted px-2"
          >
            <input
              type="radio"
              {...form.register("color")}
              value={color}
              className="size-4 shrink-0 accent-primary"
            />
            <OrderLabelDot color={color} />
            <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
          </Label>
        ))}
      </fieldset>
      <DialogFooter>
        <Button variant="outline" disabled={disabled} onClick={onBack}>
          {t.orderLabelBack}
        </Button>
        <Button
          type="submit"
          disabled={
            disabled || !valid || !!unchanged || form.formState.isSubmitting
          }
        >
          {label ? t.orderNoteSaveEdit : t.orderLabelCreate}
        </Button>
      </DialogFooter>
    </form>
  );
}
