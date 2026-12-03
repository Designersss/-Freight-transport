"use client";

import {
  fleetCommandInput,
  fleetMaintenanceMetersOutput,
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
  Input,
} from "@freight/ui";
import { useRouter } from "@freight/ui/navigation";
import { useId, useRef, useState, useSyncExternalStore } from "react";
import { useForm } from "react-hook-form";
import { Temporal } from "temporal-polyfill";
import { z } from "zod";
import { calendarLocalInstant } from "../../lib/calendar-local-time";
import { requestFleet } from "../../lib/fleet-request";

const subscribeHydration = () => () => undefined;
const savedOutput = z.strictObject({
  outcome: z.literal("saved"),
  reading: fleetMaintenanceMetersOutput.shape.items.element,
});

type Values = {
  measuredAt: string;
  odometerKm: string;
  engineHours: string;
};

function localValue(instant: string, timeZone: string) {
  return Temporal.Instant.from(instant)
    .toZonedDateTimeISO(timeZone)
    .toPlainDateTime()
    .toString({ smallestUnit: "minute" });
}

export function MeterRecordDialog({
  locale,
  equipmentId,
  resourceName,
  timeZone,
  work,
}: {
  locale: Locale;
  equipmentId: string;
  resourceName: string;
  timeZone: string;
  work?: { id: string; startAt: string; endAt: string };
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
  const {
    register,
    handleSubmit,
    reset,
    clearErrors,
    setError: setFieldError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    defaultValues: { measuredAt: "", odometerKm: "", engineHours: "" },
  });

  async function submit(values: Values) {
    if (busy.current || saved || !ready) return;
    clearErrors();
    setError("");
    const odometerKm = values.odometerKm.trim().replace(",", ".");
    const engineHours = values.engineHours.trim().replace(",", ".");
    if (!odometerKm && !engineHours) {
      setError(t.metersAtLeastOne);
      return;
    }
    const localInstant = calendarLocalInstant(values.measuredAt, timeZone);
    // Keep the exact completion instant when the default value is unchanged.
    const measuredAt =
      work && values.measuredAt === localValue(work.endAt, timeZone)
        ? work.endAt
        : localInstant
          ? new Date(localInstant).toISOString()
          : null;
    if (!measuredAt) {
      setFieldError("measuredAt", { message: t.calendarInvalidLocalTime });
      return;
    }
    const instant = Date.parse(measuredAt);
    if (instant > Date.now()) {
      setFieldError("measuredAt", { message: t.metersInvalidTime });
      return;
    }
    if (
      work &&
      (instant < Date.parse(work.startAt) || instant > Date.parse(work.endAt))
    ) {
      setFieldError("measuredAt", { message: t.metersWorkTime });
      return;
    }
    requestId.current ??= crypto.randomUUID();
    const parsed = fleetCommandInput.safeParse({
      action: "maintenance-meter-record",
      equipmentId,
      input: {
        id: requestId.current,
        measuredAt,
        ...(odometerKm ? { odometerKm } : {}),
        ...(engineHours ? { engineHours } : {}),
        ...(work ? { maintenanceId: work.id } : {}),
      },
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const name = issue.path[1];
        if (name === "odometerKm" || name === "engineHours") {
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
            ? t.metersConflict
            : response.status === 403
              ? t.companyDenied
              : response.status === 429
                ? auth.limited
                : response.status === 400 || response.status === 422
                  ? t.maintenanceInvalid
                  : t.metersSaveFailed,
        );
        return;
      }
      const result = savedOutput.parse(await response.json());
      if (result.reading.id !== requestId.current) {
        throw new Error("Unexpected meter reading");
      }
      requestId.current = null;
      setSaved(Boolean(work));
      setOpen(false);
      router.refresh();
    } catch {
      setError(t.metersSaveFailed);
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
          reset({
            measuredAt: localValue(
              work?.endAt ?? new Date().toISOString(),
              timeZone,
            ),
            odometerKm: "",
            engineHours: "",
          });
          setError("");
        }
        setOpen(value);
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="secondary"
          disabled={!ready || saved}
          className="h-auto min-h-9 whitespace-normal"
        >
          {t.metersRecord}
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
          <DialogTitle>{t.metersRecord}</DialogTitle>
          <DialogDescription>
            {resourceName}. {t.metersHint}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={handleSubmit(submit)}
          className="flex flex-col gap-4"
        >
          <fieldset
            disabled={isSubmitting || saved}
            className="flex min-w-0 flex-col gap-4"
          >
            <Field data-invalid={Boolean(errors.measuredAt)}>
              <FieldLabel htmlFor={`${id}-date`}>
                {t.metersMeasuredAt}
              </FieldLabel>
              <Input
                id={`${id}-date`}
                type="datetime-local"
                required
                aria-invalid={Boolean(errors.measuredAt)}
                aria-describedby={
                  errors.measuredAt ? `${id}-date-error` : undefined
                }
                {...register("measuredAt", {
                  required: t.calendarInvalidLocalTime,
                })}
              />
              <FieldError id={`${id}-date-error`}>
                {errors.measuredAt?.message}
              </FieldError>
            </Field>
            <p className="text-muted-foreground text-xs">
              {t.metersTimeZone} {timeZone}
            </p>
            {(["odometerKm", "engineHours"] as const).map((name) => (
              <Field key={name} data-invalid={Boolean(errors[name])}>
                <FieldLabel htmlFor={`${id}-${name}`}>
                  {name === "odometerKm" ? t.metersOdometer : t.metersHours}
                </FieldLabel>
                <Input
                  id={`${id}-${name}`}
                  inputMode="decimal"
                  maxLength={13}
                  aria-invalid={Boolean(errors[name])}
                  aria-describedby={
                    errors[name] ? `${id}-${name}-error` : undefined
                  }
                  {...register(name)}
                />
                <FieldError id={`${id}-${name}-error`}>
                  {errors[name]?.message}
                </FieldError>
              </Field>
            ))}
          </fieldset>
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
            <Button type="submit" disabled={isSubmitting || saved}>
              {isSubmitting ? auth.submitting : t.equipmentSave}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
