"use client";

import { fleetCommandInput } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Button,
  Field,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
  Input,
} from "@freight/ui";
import { Link, useRouter } from "@freight/ui/navigation";
import { useId, useRef, useState, useSyncExternalStore } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { calendarLocalInstant } from "../../lib/calendar-local-time";
import { requestFleet } from "../../lib/fleet-request";

const subscribeHydration = () => () => undefined;
const savedOutput = z.strictObject({
  outcome: z.literal("saved"),
  id: z.uuid(),
  revision: z.number().int().nonnegative(),
});

type Values = {
  title: string;
  description: string;
  start: string;
  end: string;
  costRub: string;
};

export function MaintenanceCreateForm({
  locale,
  equipmentId,
  timeZone,
}: {
  locale: Locale;
  equipmentId: string;
  timeZone: string;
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
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [kind, setKind] = useState<"SERVICE" | "REPAIR">("SERVICE");
  const [mode, setMode] = useState<"planned" | "historical">("planned");
  const {
    register,
    handleSubmit,
    clearErrors,
    setError: setFieldError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    defaultValues: {
      title: "",
      description: "",
      start: "",
      end: "",
      costRub: "",
    },
  });
  const href = `/equipment/${equipmentId}/maintenance`;
  const disabled = !ready || isSubmitting || saved;

  async function submit(values: Values) {
    if (busy.current || saved || !ready) return;
    setError("");
    clearErrors();
    const startAt = calendarLocalInstant(values.start, timeZone);
    const endAt = calendarLocalInstant(values.end, timeZone);
    if (!startAt || !endAt) {
      setError(t.calendarInvalidLocalTime);
      return;
    }
    const end = Date.parse(endAt);
    if (
      Date.parse(startAt) >= end ||
      (mode === "planned" ? end <= Date.now() : end > Date.now())
    ) {
      setFieldError("end", { message: t.maintenanceInvalidPeriod });
      return;
    }
    const description = values.description.trim();
    const costRub = values.costRub.trim().replace(",", ".");
    requestId.current ??= crypto.randomUUID();
    const parsed = fleetCommandInput.safeParse({
      action: "maintenance-create",
      equipmentId,
      input: {
        id: requestId.current,
        kind,
        mode,
        title: values.title.trim(),
        startAt,
        endAt,
        timeZone,
        ...(description ? { description } : {}),
        ...(costRub ? { costRub } : {}),
      },
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const name = issue.path[1];
        if (name === "title" || name === "description" || name === "costRub") {
          setFieldError(name, { message: t.maintenanceInvalid });
        }
      }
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
            ? t.maintenanceConflict
            : response.status === 403
              ? t.companyDenied
              : response.status === 429
                ? auth.limited
                : response.status === 400
                  ? t.maintenanceInvalid
                  : t.maintenanceSaveFailed,
        );
        return;
      }
      savedOutput.parse(await response.json());
      setSaved(true);
      router.replace(href, { locale });
      router.refresh();
    } catch {
      setError(t.maintenanceSaveFailed);
    } finally {
      busy.current = false;
    }
  }

  return (
    <form
      noValidate
      onSubmit={handleSubmit(submit)}
      className="flex min-w-0 flex-col gap-4"
    >
      <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-4">
        <FieldSet>
          <FieldLegend variant="label">{t.maintenanceKind}</FieldLegend>
          <div className="flex flex-wrap gap-2">
            {(["SERVICE", "REPAIR"] as const).map((value) => (
              <Button
                key={value}
                type="button"
                variant={kind === value ? "default" : "outline"}
                aria-pressed={kind === value}
                onClick={() => setKind(value)}
                className="h-auto min-h-9 whitespace-normal"
              >
                {value === "SERVICE"
                  ? t.maintenanceService
                  : t.maintenanceRepair}
              </Button>
            ))}
          </div>
        </FieldSet>
        <FieldSet>
          <FieldLegend variant="label">{t.maintenanceMode}</FieldLegend>
          <div className="flex flex-wrap gap-2">
            {(["planned", "historical"] as const).map((value) => (
              <Button
                key={value}
                type="button"
                variant={mode === value ? "default" : "outline"}
                aria-pressed={mode === value}
                onClick={() => setMode(value)}
                className="h-auto min-h-9 whitespace-normal"
              >
                {value === "planned"
                  ? t.maintenanceModePlanned
                  : t.maintenanceModeHistorical}
              </Button>
            ))}
          </div>
          <p className="text-muted-foreground text-xs">
            {mode === "planned"
              ? t.maintenancePlannedHint
              : t.maintenanceHistoricalHint}
          </p>
        </FieldSet>
        <Field data-invalid={Boolean(errors.title)}>
          <FieldLabel htmlFor={`${id}-title`}>
            {t.maintenanceWorkTitle}
          </FieldLabel>
          <Input
            id={`${id}-title`}
            required
            maxLength={200}
            aria-invalid={Boolean(errors.title)}
            aria-describedby={errors.title ? `${id}-title-error` : undefined}
            {...register("title", { required: t.maintenanceInvalid })}
          />
          <FieldError id={`${id}-title-error`}>
            {errors.title?.message}
          </FieldError>
        </Field>
        <Field data-invalid={Boolean(errors.description)}>
          <FieldLabel htmlFor={`${id}-description`}>
            {t.maintenanceDescription}
          </FieldLabel>
          <Input
            id={`${id}-description`}
            maxLength={2000}
            aria-invalid={Boolean(errors.description)}
            aria-describedby={
              errors.description ? `${id}-description-error` : undefined
            }
            {...register("description")}
          />
          <FieldError id={`${id}-description-error`}>
            {errors.description?.message}
          </FieldError>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={Boolean(errors.start)}>
            <FieldLabel htmlFor={`${id}-start`}>{t.calendarStart}</FieldLabel>
            <Input
              id={`${id}-start`}
              type="datetime-local"
              required
              aria-invalid={Boolean(errors.start)}
              aria-describedby={errors.start ? `${id}-start-error` : undefined}
              {...register("start", { required: t.calendarInvalidLocalTime })}
            />
            <FieldError id={`${id}-start-error`}>
              {errors.start?.message}
            </FieldError>
          </Field>
          <Field data-invalid={Boolean(errors.end)}>
            <FieldLabel htmlFor={`${id}-end`}>{t.calendarEnd}</FieldLabel>
            <Input
              id={`${id}-end`}
              type="datetime-local"
              required
              aria-invalid={Boolean(errors.end)}
              aria-describedby={errors.end ? `${id}-end-error` : undefined}
              {...register("end", { required: t.calendarInvalidLocalTime })}
            />
            <FieldError id={`${id}-end-error`}>
              {errors.end?.message}
            </FieldError>
          </Field>
        </div>
        <p className="text-muted-foreground text-xs">
          {t.calendarPeriodZone} {timeZone}
        </p>
        <Field data-invalid={Boolean(errors.costRub)}>
          <FieldLabel htmlFor={`${id}-cost`}>
            {t.maintenanceCostInput}
          </FieldLabel>
          <Input
            id={`${id}-cost`}
            inputMode="decimal"
            maxLength={13}
            aria-invalid={Boolean(errors.costRub)}
            aria-describedby={errors.costRub ? `${id}-cost-error` : undefined}
            {...register("costRub")}
          />
          <FieldError id={`${id}-cost-error`}>
            {errors.costRub?.message}
          </FieldError>
        </Field>
      </fieldset>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={disabled}>
          {isSubmitting ? auth.submitting : t.equipmentSave}
        </Button>
        {!isSubmitting && !saved && (
          <Button asChild variant="outline">
            <Link href={href} prefetch={false}>
              {auth.cancelAction}
            </Link>
          </Button>
        )}
      </div>
    </form>
  );
}
