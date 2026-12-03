"use client";

import {
  type FleetCommand,
  fleetCommandInput,
  type fleetMaintenanceListOutput,
} from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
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
import { Link, useRouter } from "@freight/ui/navigation";
import { useId, useRef, useState, useSyncExternalStore } from "react";
import { useForm } from "react-hook-form";
import { Temporal } from "temporal-polyfill";
import { z } from "zod";
import { calendarLocalInstant } from "../../lib/calendar-local-time";
import { requestFleet } from "../../lib/fleet-request";

type Work = z.infer<typeof fleetMaintenanceListOutput>["items"][number];
type Mutation = Extract<
  FleetCommand,
  { action: "maintenance-change" }
>["mutation"];
type Action = Mutation["action"];
type Values = {
  title: string;
  description: string;
  costRub: string;
  start: string;
  end: string;
  reason: string;
};
type Context = {
  locale: Locale;
  equipmentId: string;
  work: Work;
  timeZone: string;
};

const subscribeHydration = () => () => undefined;
const savedOutput = z.strictObject({
  outcome: z.literal("saved"),
  id: z.uuid(),
  revision: z.number().int().nonnegative(),
});

function localValue(value: string, timeZone: string) {
  return Temporal.Instant.from(value)
    .toZonedDateTimeISO(timeZone)
    .toPlainDateTime()
    .toString({ smallestUnit: "minute" });
}

function periodValue(value: string, original: string, timeZone: string) {
  if (value !== localValue(original, timeZone)) {
    return calendarLocalInstant(value, timeZone);
  }
  // An early start can contain seconds and milliseconds; do not round it.
  return Temporal.Instant.from(original).toZonedDateTimeISO(timeZone).toString({
    timeZoneName: "never",
    calendarName: "never",
    fractionalSecondDigits: 3,
  });
}

type FormField = {
  name: keyof Values;
  label: string;
  type?: "datetime-local";
  maxLength?: number;
  required?: boolean;
  readOnly?: boolean;
};

function ActionDialog({
  locale,
  equipmentId,
  work,
  timeZone,
  action,
  disabled,
  onSaved,
  standalone = false,
}: Context & {
  action: Action;
  disabled: boolean;
  onSaved: () => void;
  standalone?: boolean;
}) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const router = useRouter();
  const id = useId();
  const busy = useRef(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [kind, setKind] = useState(work.kind);
  const labels = {
    edit: t.maintenanceEdit,
    reschedule: t.maintenanceReschedule,
    start: t.maintenanceStart,
    complete: t.maintenanceComplete,
    cancel: t.maintenanceCancel,
  };
  const confirmation =
    action === "start" || action === "complete" || action === "cancel";
  const reservation = work.reservation;
  const running = work.status === "IN_PROGRESS";
  const {
    register,
    handleSubmit,
    reset,
    clearErrors,
    setError: setFieldError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    defaultValues: {
      title: work.title,
      description: work.description ?? "",
      costRub: work.costRub ?? "",
      start: reservation ? localValue(reservation.startAt, timeZone) : "",
      end: reservation ? localValue(reservation.endAt, timeZone) : "",
      reason: "",
    },
  });

  async function submit(values: Values) {
    if (busy.current || disabled) return;
    clearErrors();
    setError("");
    const revision = work.revision;
    const costRub = values.costRub.trim().replace(",", ".");
    let mutation: Mutation;
    switch (action) {
      case "edit":
        mutation = {
          action,
          revision,
          kind,
          title: values.title.trim(),
          description: values.description.trim() || null,
          costRub: costRub || null,
        };
        break;
      case "reschedule": {
        if (!reservation) return;
        const startAt = periodValue(
          values.start,
          reservation.startAt,
          timeZone,
        );
        const endAt = periodValue(values.end, reservation.endAt, timeZone);
        if (!startAt || !endAt) {
          setError(t.calendarInvalidLocalTime);
          return;
        }
        if (
          Date.parse(startAt) >= Date.parse(endAt) ||
          Date.parse(endAt) <= Date.now()
        ) {
          setFieldError("end", { message: t.maintenanceInvalidPeriod });
          return;
        }
        mutation = { action, revision, period: { startAt, endAt, timeZone } };
        break;
      }
      case "start":
        mutation = { action, revision };
        break;
      case "complete":
        mutation = { action, revision, ...(costRub ? { costRub } : {}) };
        break;
      case "cancel":
        mutation = { action, revision, reason: values.reason.trim() };
        break;
    }
    const parsed = fleetCommandInput.safeParse({
      action: "maintenance-change",
      equipmentId,
      id: work.id,
      mutation,
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const name = issue.path[1];
        if (
          name === "title" ||
          name === "description" ||
          name === "costRub" ||
          name === "reason"
        ) {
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
            ? t.maintenanceChangeConflict
            : response.status === 403
              ? t.companyDenied
              : response.status === 429
                ? auth.limited
                : response.status === 400 || response.status === 422
                  ? t.maintenanceInvalid
                  : t.maintenanceSaveFailed,
        );
        return;
      }
      const result = savedOutput.parse(await response.json());
      if (result.id !== work.id || result.revision !== revision + 1) {
        throw new Error("Unexpected maintenance revision");
      }
      setOpen(false);
      onSaved();
      if (standalone) {
        router.replace(`/equipment/${equipmentId}/maintenance/${work.id}`, {
          locale,
        });
      }
      router.refresh();
    } catch {
      setError(t.maintenanceSaveFailed);
    } finally {
      busy.current = false;
    }
  }

  const costField: FormField = {
    name: "costRub",
    label: t.maintenanceCostInput,
    maxLength: 13,
  };
  const fields: FormField[] =
    action === "edit"
      ? [
          {
            name: "title",
            label: t.maintenanceWorkTitle,
            maxLength: 200,
            required: true,
          },
          {
            name: "description",
            label: t.maintenanceDescription,
            maxLength: 2000,
          },
          costField,
        ]
      : action === "reschedule"
        ? [
            {
              name: "start",
              label: t.calendarStart,
              type: "datetime-local",
              required: true,
              readOnly: running,
            },
            {
              name: "end",
              label: t.calendarEnd,
              type: "datetime-local",
              required: true,
            },
          ]
        : action === "complete"
          ? [costField]
          : action === "cancel"
            ? [
                {
                  name: "reason",
                  label: t.maintenanceCancellationReason,
                  maxLength: 200,
                  required: true,
                },
              ]
            : [];

  const form = (
    <form
      noValidate
      onSubmit={handleSubmit(submit)}
      className="flex flex-col gap-4"
    >
      <fieldset
        disabled={isSubmitting || disabled}
        className="flex min-w-0 flex-col gap-4"
      >
        {action === "edit" && (
          <FieldSet>
            <FieldLegend variant="label">{t.maintenanceKind}</FieldLegend>
            <div className="flex flex-wrap gap-2">
              {(["SERVICE", "REPAIR"] as const).map((value) => (
                <Button
                  key={value}
                  type="button"
                  variant={kind === value ? "default" : "outline"}
                  aria-pressed={kind === value}
                  disabled={running}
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
        )}
        {fields.map((field) => (
          <Field
            key={field.name}
            data-invalid={Boolean(errors[field.name])}
          >
            <FieldLabel htmlFor={`${id}-${field.name}`}>
              {field.label}
            </FieldLabel>
            <Input
              id={`${id}-${field.name}`}
              type={field.type ?? "text"}
              inputMode={field.name === "costRub" ? "decimal" : undefined}
              required={field.required}
              readOnly={field.readOnly}
              maxLength={field.maxLength}
              aria-invalid={Boolean(errors[field.name])}
              aria-describedby={
                errors[field.name] ? `${id}-${field.name}-error` : undefined
              }
              {...register(
                field.name,
                field.required ? { required: t.maintenanceInvalid } : {},
              )}
            />
            <FieldError id={`${id}-${field.name}-error`}>
              {errors[field.name]?.message}
            </FieldError>
          </Field>
        ))}
        {action === "reschedule" && (
          <p className="text-muted-foreground text-xs">
            {t.calendarPeriodZone} {timeZone}
          </p>
        )}
      </fieldset>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {standalone ? (
          <Button asChild variant="outline">
            <Link
              href={`/equipment/${equipmentId}/maintenance/${work.id}`}
              prefetch={false}
            >
              {auth.cancelAction}
            </Link>
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            disabled={isSubmitting}
            onClick={() => setOpen(false)}
          >
            {auth.cancelAction}
          </Button>
        )}
        <Button
          type="submit"
          variant={action === "cancel" ? "destructive" : "default"}
          disabled={isSubmitting || disabled}
        >
          {isSubmitting
            ? auth.submitting
            : confirmation
              ? labels[action]
              : t.equipmentSave}
        </Button>
      </div>
    </form>
  );
  if (standalone) return form;

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (busy.current) return;
        reset();
        setKind(work.kind);
        setError("");
        setOpen(value);
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="outline"
          disabled={disabled}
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
            {work.title}
            {action === "start" && ` · ${t.maintenanceStartHint}`}
            {(action === "complete" || action === "cancel") &&
              ` · ${t.maintenanceReleaseHint}`}
          </DialogDescription>
        </DialogHeader>
        {form}
      </DialogContent>
    </Dialog>
  );
}

export function MaintenanceActions(context: Context) {
  const { work, timeZone, locale } = context;
  const t = messages[locale].workspace;
  const [saved, setSaved] = useState(false);
  const ready = useSyncExternalStore(
    subscribeHydration,
    () => true,
    () => false,
  );
  if (
    !work.reservation ||
    work.reservation.releasedAt ||
    (work.status !== "PLANNED" && work.status !== "IN_PROGRESS")
  ) {
    return null;
  }
  const actions: Action[] = [];
  const canReschedule = work.status === "PLANNED" || work.timeZone === timeZone;
  if (canReschedule) actions.push("reschedule");
  if (work.status === "PLANNED" && !work.overdue) actions.push("start");
  if (work.status === "IN_PROGRESS") actions.push("complete");
  actions.push("cancel");

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline">
          <Link
            href={`/equipment/${context.equipmentId}/maintenance/${work.id}/edit`}
            prefetch={false}
          >
            {t.maintenanceEdit}
          </Link>
        </Button>
        {actions.map((action) => (
          <ActionDialog
            key={action}
            {...context}
            action={action}
            disabled={!ready || saved}
            onSaved={() => setSaved(true)}
          />
        ))}
      </div>
      {!canReschedule && (
        <p className="text-muted-foreground text-xs">
          {t.maintenanceZoneConflict}
        </p>
      )}
    </div>
  );
}

export function MaintenanceEditForm(context: Context) {
  const [saved, setSaved] = useState(false);
  const ready = useSyncExternalStore(
    subscribeHydration,
    () => true,
    () => false,
  );
  return (
    <ActionDialog
      {...context}
      action="edit"
      standalone
      disabled={!ready || saved}
      onSaved={() => setSaved(true)}
    />
  );
}
