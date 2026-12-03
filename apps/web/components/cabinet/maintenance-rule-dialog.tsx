"use client";

import {
  fleetCommandInput,
  type fleetMaintenanceRulesOutput,
} from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Field,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
  Input,
} from "@freight/ui";
import { useRouter } from "@freight/ui/navigation";
import { useId, useRef, useState, useSyncExternalStore } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { requestFleet } from "../../lib/fleet-request";

type Rule = z.infer<typeof fleetMaintenanceRulesOutput>["items"][number];
type Unit = Rule["unit"];
type Action = "create" | "edit" | "archive" | "advance";
type Values = {
  title: string;
  interval: string;
  dueDate: string;
  dueValue: string;
  warning: string;
};

const subscribeHydration = () => () => undefined;
const savedOutput = z.strictObject({
  outcome: z.literal("saved"),
  id: z.uuid(),
  revision: z.number().int().nonnegative(),
});
const changedOutput = savedOutput.extend({
  cycle: z.number().int().nonnegative(),
});
const units = ["DAYS", "MONTHS", "ODOMETER", "ENGINE_HOURS"] as const;

export function ruleUnits(locale: Locale) {
  const t = messages[locale].workspace;
  return {
    DAYS: t.rulesDays,
    MONTHS: t.rulesMonths,
    ODOMETER: t.rulesKm,
    ENGINE_HOURS: t.rulesHours,
  };
}

function isDateUnit(unit: Unit) {
  return unit === "DAYS" || unit === "MONTHS";
}

function initialValues(rule: Rule | null): Values {
  return {
    title: rule?.title ?? "",
    interval: rule
      ? isDateUnit(rule.unit)
        ? String(Number(rule.interval))
        : rule.interval
      : "",
    dueDate: rule?.dueDate ?? "",
    dueValue: rule?.dueValue ?? "",
    warning: rule
      ? isDateUnit(rule.unit)
        ? String(Number(rule.warning))
        : rule.warning
      : "7",
  };
}

export function MaintenanceRuleDialog({
  locale,
  equipmentId,
  action,
  rule,
  selectedWorkId,
}: {
  locale: Locale;
  equipmentId: string;
  action: Action;
  rule: Rule | null;
  selectedWorkId: string | null;
}) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const router = useRouter();
  const id = useId();
  const ready = useSyncExternalStore(
    subscribeHydration,
    () => true,
    () => false,
  );
  const busy = useRef(false);
  const requestId = useRef<string | null>(null);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [unit, setUnit] = useState<Unit>(rule?.unit ?? "DAYS");
  const {
    register,
    handleSubmit,
    reset,
    clearErrors,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ defaultValues: initialValues(rule) });
  const labels = {
    create: t.rulesCreate,
    edit: t.maintenanceEdit,
    archive: t.rulesArchive,
    advance: t.rulesAdvance,
  };
  const labelsByUnit = ruleUnits(locale);
  const settingsForm = action === "create" || action === "edit";
  const dateUnit = isDateUnit(unit);

  async function submit(values: Values) {
    if (busy.current || saved || !ready) return;
    clearErrors();
    setError("");
    let command: unknown;
    if (settingsForm) {
      const interval = values.interval.trim().replace(",", ".");
      const warning = values.warning.trim().replace(",", ".");
      if (dateUnit && (!/^\d+$/.test(interval) || !/^\d+$/.test(warning))) {
        setError(t.maintenanceInvalid);
        return;
      }
      const settings = dateUnit
        ? {
            title: values.title.trim(),
            unit,
            interval: Number(interval),
            dueDate: values.dueDate,
            warningDays: Number(warning),
          }
        : {
            title: values.title.trim(),
            unit,
            interval,
            dueValue: values.dueValue.trim().replace(",", "."),
            warningValue: warning,
          };
      if (action === "create") {
        requestId.current ??= crypto.randomUUID();
        command = {
          action: "maintenance-rule-create",
          equipmentId,
          input: { ...settings, id: requestId.current },
        };
      } else {
        if (!rule) return;
        command = {
          action: "maintenance-rule-change",
          equipmentId,
          id: rule.id,
          mutation: { action: "edit", revision: rule.revision, settings },
        };
      }
    } else {
      if (!rule || (action === "advance" && !selectedWorkId)) return;
      command = {
        action: "maintenance-rule-change",
        equipmentId,
        id: rule.id,
        mutation: {
          action,
          revision: rule.revision,
          ...(action === "advance" ? { maintenanceId: selectedWorkId } : {}),
        },
      };
    }
    const parsed = fleetCommandInput.safeParse(command);
    if (!parsed.success) {
      setError(t.maintenanceInvalid);
      return;
    }
    busy.current = true;
    try {
      const response = await requestFleet(parsed.data);
      if (response.status === 401) {
        router.replace("/login", { locale });
        return;
      }
      if (!response.ok) {
        setError(
          response.status === 409
            ? t.rulesConflict
            : response.status === 403
              ? t.companyDenied
              : response.status === 429
                ? auth.limited
                : response.status === 400 || response.status === 422
                  ? t.maintenanceInvalid
                  : t.rulesSaveFailed,
        );
        return;
      }
      const raw: unknown = await response.json();
      if (action === "create") {
        const result = savedOutput.parse(raw);
        if (result.id !== requestId.current) {
          throw new Error("Unexpected schedule ID");
        }
        requestId.current = null;
      } else {
        const result = changedOutput.parse(raw);
        if (
          !rule ||
          result.id !== rule.id ||
          (result.revision !== rule.revision + 1 &&
            !(action === "edit" && result.revision === rule.revision))
        ) {
          throw new Error("Unexpected schedule revision");
        }
        setSaved(result.revision !== rule.revision);
      }
      setOpen(false);
      router.refresh();
    } catch {
      setError(t.rulesSaveFailed);
    } finally {
      busy.current = false;
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (busy.current) return;
        if (value) {
          reset(initialValues(rule));
          setUnit(rule?.unit ?? "DAYS");
          setError("");
        }
        setOpen(value);
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant={action === "create" ? "default" : "outline"}
          disabled={!ready || saved}
          className="h-auto min-h-9 whitespace-normal"
        >
          {labels[action]}
        </Button>
      </DialogTrigger>
      <DialogContent
        closeLabel={messages[locale].common.close}
        closeDisabled={isSubmitting}
        onEscapeKeyDown={(event) => {
          if (busy.current) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (busy.current) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{labels[action]}</DialogTitle>
          <DialogDescription>
            {rule && `${rule.title}. `}
            {action === "archive"
              ? t.rulesArchiveHint
              : action === "advance"
                ? t.rulesAdvanceHint
                : t.rulesSettingsHint}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={handleSubmit(submit)}
          className="flex flex-col gap-4"
        >
          {settingsForm && (
            <fieldset
              disabled={isSubmitting || saved}
              className="flex min-w-0 flex-col gap-4"
            >
              <Field data-invalid={Boolean(errors.title)}>
                <FieldLabel htmlFor={`${id}-title`}>{t.rulesName}</FieldLabel>
                <Input
                  id={`${id}-title`}
                  required
                  maxLength={200}
                  aria-invalid={Boolean(errors.title)}
                  aria-describedby={
                    errors.title ? `${id}-title-error` : undefined
                  }
                  {...register("title", { required: t.maintenanceInvalid })}
                />
                <FieldError id={`${id}-title-error`}>
                  {errors.title?.message}
                </FieldError>
              </Field>
              <FieldSet>
                <FieldLegend variant="label">{t.rulesUnit}</FieldLegend>
                <div className="flex flex-wrap gap-2">
                  {units.map((value) => (
                    <Button
                      key={value}
                      type="button"
                      variant={unit === value ? "default" : "outline"}
                      aria-pressed={unit === value}
                      disabled={action === "edit"}
                      onClick={() => setUnit(value)}
                    >
                      {labelsByUnit[value]}
                    </Button>
                  ))}
                </div>
                {action === "edit" && (
                  <p className="text-muted-foreground text-xs">
                    {t.rulesUnitLocked}
                  </p>
                )}
              </FieldSet>
              <Field>
                <FieldLabel htmlFor={`${id}-interval`}>
                  {t.rulesInterval}
                </FieldLabel>
                <Input
                  id={`${id}-interval`}
                  inputMode={dateUnit ? "numeric" : "decimal"}
                  maxLength={13}
                  {...register("interval")}
                />
              </Field>
              {dateUnit ? (
                <Field>
                  <FieldLabel htmlFor={`${id}-due-date`}>
                    {t.rulesDueDate}
                  </FieldLabel>
                  <Input
                    id={`${id}-due-date`}
                    type="date"
                    {...register("dueDate")}
                  />
                </Field>
              ) : (
                <Field>
                  <FieldLabel htmlFor={`${id}-due-value`}>
                    {t.rulesDueValue}
                  </FieldLabel>
                  <Input
                    id={`${id}-due-value`}
                    inputMode="decimal"
                    maxLength={13}
                    {...register("dueValue")}
                  />
                </Field>
              )}
              <Field>
                <FieldLabel htmlFor={`${id}-warning`}>
                  {dateUnit ? t.rulesWarningDays : t.rulesWarningValue}
                </FieldLabel>
                <Input
                  id={`${id}-warning`}
                  inputMode={dateUnit ? "numeric" : "decimal"}
                  maxLength={13}
                  {...register("warning")}
                />
              </Field>
              <p className="text-muted-foreground text-xs">
                {labelsByUnit[unit]}
              </p>
            </fieldset>
          )}
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={isSubmitting}
              onClick={() => setOpen(false)}
            >
              {auth.cancelAction}
            </Button>
            <Button
              type="submit"
              disabled={isSubmitting || saved}
              variant={action === "archive" ? "destructive" : "default"}
            >
              {isSubmitting
                ? auth.submitting
                : settingsForm
                  ? t.equipmentSave
                  : labels[action]}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
