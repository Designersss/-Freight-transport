"use client";

import {
  type FleetCalendarCommand,
  fleetCommandInput,
  fleetUnavailabilityCreatedOutput,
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
import { z } from "zod";
import { calendarLocalInstant } from "../../lib/calendar-local-time";
import { requestFleet } from "../../lib/fleet-request";

type Mutation = Extract<
  FleetCalendarCommand,
  { action: "unavailability-create" | "unavailability-release" }
>;

// Keep SSR controls disabled until their client event handlers are ready.
const subscribeHydration = () => () => undefined;

function useCalendarMutation(locale: Locale) {
  const ready = useSyncExternalStore(
    subscribeHydration,
    () => true,
    () => false,
  );
  const t = messages[locale].workspace;
  const router = useRouter();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function save(command: Mutation) {
    if (busy.current) return false;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const response = await requestFleet(command);
      if (response.status === 401) {
        router.replace("/login", { locale });
        return false;
      }
      if (!response.ok) {
        setError(
          response.status === 409
            ? t.calendarConflict
            : response.status === 400
              ? t.calendarInvalidPeriod
              : response.status === 403
                ? t.calendarDenied
                : response.status === 429
                  ? messages[locale].auth.limited
                  : t.calendarMutationFailed,
        );
        return false;
      }
      const raw: unknown = await response.json();
      if (command.action === "unavailability-create") {
        fleetUnavailabilityCreatedOutput.parse(raw);
      } else {
        z.strictObject({ outcome: z.literal("saved") }).parse(raw);
      }
      router.refresh();
      return true;
    } catch {
      setError(t.calendarMutationFailed);
      return false;
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return { ready, busy, pending, error, setError, save };
}

type Values = {
  start: string;
  end: string;
  reason: string;
};

export function CreateUnavailability({
  locale,
  date,
  timeZone,
  equipmentId,
  resourceName,
}: {
  locale: Locale;
  date: string;
  timeZone: string;
  equipmentId: string;
  resourceName: string;
}) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const id = useId();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const mutation = useCalendarMutation(locale);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    clearErrors,
    formState: { errors },
  } = useForm<Values>({
    defaultValues: {
      start: `${date}T08:00`,
      end: `${date}T16:00`,
      reason: "",
    },
  });
  async function submit(values: Values) {
    if (mutation.busy.current) return;
    clearErrors();
    mutation.setError("");
    const startAt = calendarLocalInstant(values.start, timeZone);
    const endAt = calendarLocalInstant(values.end, timeZone);
    if (!startAt || !endAt) {
      mutation.setError(t.calendarInvalidLocalTime);
      return;
    }
    if (
      Date.parse(startAt) >= Date.parse(endAt) ||
      Date.parse(endAt) <= Date.now()
    ) {
      setError("end", { message: t.calendarInvalidPeriod });
      return;
    }
    const reason = values.reason.trim();
    const parsed = fleetCommandInput.safeParse({
      action: "unavailability-create",
      equipmentId,
      startAt,
      endAt,
      timeZone,
      ...(reason ? { reason } : {}),
    });
    if (!parsed.success || parsed.data.action !== "unavailability-create") {
      mutation.setError(t.calendarInvalidPeriod);
      return;
    }
    if (await mutation.save(parsed.data)) {
      setOpen(false);
      setSaved(true);
      reset();
    }
  }
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (mutation.busy.current) return;
          mutation.setError("");
          if (value) setSaved(false);
          if (!value) reset();
          setOpen(value);
        }}
      >
        <DialogTrigger asChild>
          <Button
            variant="secondary"
            disabled={!mutation.ready}
            className="h-auto min-h-9 whitespace-normal"
          >
            {t.calendarCreate}
          </Button>
        </DialogTrigger>
        <DialogContent
          closeLabel={messages[locale].common.close}
          closeDisabled={mutation.pending}
          onEscapeKeyDown={(event) => {
            if (mutation.busy.current) event.preventDefault();
          }}
          onPointerDownOutside={(event) => {
            if (mutation.busy.current) event.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t.calendarCreate}</DialogTitle>
            <DialogDescription>{resourceName}</DialogDescription>
          </DialogHeader>
          <form
            noValidate
            onSubmit={handleSubmit(submit)}
            className="flex flex-col gap-4"
          >
            <fieldset
              disabled={mutation.pending}
              className="flex min-w-0 flex-col gap-4"
            >
              <Field>
                <FieldLabel htmlFor={`${id}-start`}>
                  {t.calendarStart}
                </FieldLabel>
                <Input
                  id={`${id}-start`}
                  type="datetime-local"
                  required
                  {...register("start", {
                    required: t.calendarInvalidLocalTime,
                  })}
                  aria-invalid={Boolean(errors.start)}
                  aria-describedby={
                    errors.start ? `${id}-start-error` : undefined
                  }
                />
                <FieldError id={`${id}-start-error`}>
                  {errors.start?.message}
                </FieldError>
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-end`}>{t.calendarEnd}</FieldLabel>
                <Input
                  id={`${id}-end`}
                  type="datetime-local"
                  required
                  {...register("end", { required: t.calendarInvalidLocalTime })}
                  aria-invalid={Boolean(errors.end)}
                  aria-describedby={errors.end ? `${id}-end-error` : undefined}
                />
                <FieldError id={`${id}-end-error`}>
                  {errors.end?.message}
                </FieldError>
              </Field>
              <p className="text-muted-foreground text-xs">
                {t.calendarPeriodZone} {timeZone}
              </p>
              <Field>
                <FieldLabel htmlFor={`${id}-reason`}>
                  {t.calendarReason}
                </FieldLabel>
                <Input
                  id={`${id}-reason`}
                  maxLength={200}
                  {...register("reason")}
                />
              </Field>
            </fieldset>
            {mutation.error && (
              <Alert variant="destructive">
                <AlertDescription>{mutation.error}</AlertDescription>
              </Alert>
            )}
            <DialogFooter className="grid grid-cols-1 sm:flex sm:flex-wrap">
              <Button
                type="button"
                variant="outline"
                disabled={mutation.pending}
                onClick={() => {
                  reset();
                  mutation.setError("");
                  setOpen(false);
                }}
              >
                {auth.cancelAction}
              </Button>
              <Button type="submit" disabled={mutation.pending}>
                {mutation.pending ? auth.submitting : t.calendarCreate}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {saved && <p role="status">{t.calendarCreated}</p>}
    </>
  );
}

export function ReleaseUnavailability({
  locale,
  equipmentId,
  id,
  resourceName,
}: {
  locale: Locale;
  equipmentId: string;
  id: string;
  resourceName: string;
}) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const [open, setOpen] = useState(false);
  const mutation = useCalendarMutation(locale);
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (mutation.busy.current) return;
        mutation.setError("");
        setOpen(value);
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="outline"
          disabled={!mutation.ready}
          className="h-auto min-h-9 max-w-full whitespace-normal"
        >
          {t.calendarRelease}
        </Button>
      </DialogTrigger>
      <DialogContent
        closeLabel={messages[locale].common.close}
        closeDisabled={mutation.pending}
        onEscapeKeyDown={(event) => {
          if (mutation.busy.current) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (mutation.busy.current) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t.calendarRelease}</DialogTitle>
          <DialogDescription>
            {resourceName}. {t.calendarReleaseHint}
          </DialogDescription>
        </DialogHeader>
        {mutation.error && (
          <Alert variant="destructive">
            <AlertDescription>{mutation.error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter className="grid grid-cols-1 sm:flex sm:flex-wrap">
          <Button
            variant="outline"
            disabled={mutation.pending}
            onClick={() => setOpen(false)}
          >
            {auth.cancelAction}
          </Button>
          <Button
            disabled={mutation.pending}
            onClick={async () => {
              if (
                await mutation.save({
                  action: "unavailability-release",
                  equipmentId,
                  id,
                })
              )
                setOpen(false);
            }}
          >
            {mutation.pending ? auth.submitting : t.calendarRelease}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
