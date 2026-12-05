"use client";

import {
  type OrderCommand,
  orderSeriesChangedOutput,
  orderSeriesCreatedOutput,
  orderSeriesSettings,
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
  Field,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
  Input,
} from "@freight/ui";
import { Link, useRouter } from "@freight/ui/navigation";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { requestOrder } from "../../lib/order-request";
import { type OrderSeries, weekdayLabel } from "./order-series-display";

type Create = {
  mode: "create";
  template: { id: string; name: string; revision: number };
  schedule: { anchorDate: string; earliestDate: string; timeZone: string };
};
type Edit = { mode: "edit"; series: OrderSeries };
type Command = Extract<
  OrderCommand,
  { action: "series-create" | "series-change" }
>;
const frequencies = ["DAILY", "WEEKLY", "MONTHLY"] as const;
const days = [1, 2, 3, 4, 5, 6, 7];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function intentId(key: string) {
  try {
    const stored = sessionStorage.getItem(key);
    if (stored && uuid.test(stored)) return stored;
  } catch {
    /* Memory still protects retries in this mount. */
  }
  const id = crypto.randomUUID();
  try {
    sessionStorage.setItem(key, id);
  } catch {
    /* Storage is optional. */
  }
  return id;
}
function clearIntent(key: string) {
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* Storage is optional. */
  }
}

export function OrderSeriesForm(props: { locale: Locale } & (Create | Edit)) {
  const { locale } = props;
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const router = useRouter();
  const id = useId();
  const existing = props.mode === "edit" ? props.series : null;
  const [name, setName] = useState(
    props.mode === "create" ? props.template.name : props.series.name,
  );
  const [frequency, setFrequency] = useState<OrderSeries["frequency"]>(
    existing?.frequency ?? "DAILY",
  );
  const [weekdays, setWeekdays] = useState<number[]>(existing?.weekdays ?? [1]);
  const [monthDay, setMonthDay] = useState(String(existing?.monthDay ?? 1));
  const [startDate, setStartDate] = useState(
    props.mode === "create"
      ? props.schedule.earliestDate
      : props.series.startDate,
  );
  const [endDate, setEndDate] = useState(existing?.endDate ?? "");
  const [lead, setLead] = useState(String(existing?.leadDays ?? 1));
  const command = useRef<Command | null>(null);
  const active = useRef<AbortController | null>(null);
  const requestId = useRef<string | null>(null);
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [error, setError] = useState("");
  const [destination, setDestination] = useState<string | null>(null);
  const storageKey =
    props.mode === "create"
      ? `orvano:series-intent:${props.template.id}`
      : null;
  const minDate =
    props.mode === "create"
      ? props.schedule.earliestDate
      : props.series.anchorDate;
  const timeZone =
    props.mode === "create" ? props.schedule.timeZone : props.series.timeZone;
  const disabled = pending || retry || conflict || destination !== null;
  const labels = {
    DAILY: t.orderSeriesDaily,
    WEEKLY: t.orderSeriesWeekly,
    MONTHLY: t.orderSeriesMonthly,
  };
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  function toggleDay(day: number) {
    setWeekdays((previous) =>
      previous.includes(day)
        ? previous.filter((value) => value !== day)
        : [...previous, day].sort((a, b) => a - b),
    );
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current || conflict || destination) return;
    const parsed = orderSeriesSettings.safeParse({
      name,
      frequency,
      weekdays: frequency === "WEEKLY" ? weekdays : [],
      monthDay:
        frequency === "MONTHLY" && monthDay.trim() ? Number(monthDay) : null,
      startDate,
      endDate: endDate || null,
      leadDays: lead.trim() ? Number(lead) : Number.NaN,
    });
    if (!command.current && !parsed.success) {
      setError(t.orderSeriesInvalid);
      return;
    }
    let next = command.current;
    if (!next && parsed.success) {
      if (props.mode === "create" && storageKey) {
        requestId.current ??= intentId(storageKey);
        next = {
          action: "series-create",
          requestId: requestId.current,
          templateId: props.template.id,
          templateRevision: props.template.revision,
          settings: parsed.data,
        };
      } else if (props.mode === "edit")
        next = {
          action: "series-change",
          id: props.series.id,
          revision: props.series.revision,
          change: { action: "edit", settings: parsed.data },
        };
    }
    if (!next) return;
    command.current = next;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError("");
    try {
      const response = await requestOrder(next, controller.signal);
      if (controller.signal.aborted) return;
      if (response.status === 401) {
        router.replace("/login", { locale });
        return;
      }
      if ([400, 403, 404, 409].includes(response.status)) {
        command.current = null;
        setRetry(false);
        setConflict(response.status !== 400);
        setError(
          response.status === 400
            ? t.orderSeriesInvalid
            : response.status === 409
              ? t.orderSeriesConflict
              : t.orderMissing,
        );
        return;
      }
      if (!response.ok) {
        setRetry(true);
        setError(
          response.status === 429 ? auth.limited : t.orderSeriesUncertain,
        );
        return;
      }
      const body: unknown = await response.json();
      if (controller.signal.aborted) return;
      const series =
        next.action === "series-create"
          ? orderSeriesCreatedOutput.parse(body).series
          : orderSeriesChangedOutput.parse(body).series;
      if (
        next.action === "series-create"
          ? series.id !== next.requestId ||
            series.templateId !== next.templateId ||
            series.revision !== 0
          : series.id !== next.id || series.revision !== next.revision + 1
      )
        throw new Error("Unexpected series identity");
      if (storageKey) clearIntent(storageKey);
      command.current = null;
      setRetry(false);
      const href = `/orders/series/${series.id}`;
      setDestination(href);
      router.push(href, { locale });
    } catch {
      if (!controller.signal.aborted) {
        setRetry(true);
        setError(t.orderSeriesUncertain);
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(false);
      }
    }
  }
  function newIntent() {
    if (storageKey) clearIntent(storageKey);
    requestId.current = null;
    command.current = null;
    setConflict(false);
    setRetry(false);
    setError("");
    setResetOpen(false);
  }
  return (
    <form
      className="flex min-w-0 flex-col gap-4 rounded-xl bg-card p-4"
      onSubmit={(event) => void submit(event)}
    >
      <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-4">
        <Field>
          <FieldLabel htmlFor={`${id}-name`}>{t.orderSeriesName}</FieldLabel>
          <Input
            id={`${id}-name`}
            required
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <FieldSet>
          <FieldLegend variant="label">{t.orderSeriesFrequency}</FieldLegend>
          <div className="flex flex-wrap gap-2">
            {frequencies.map((value) => (
              <Button
                key={value}
                type="button"
                aria-pressed={frequency === value}
                variant={frequency === value ? "default" : "outline"}
                onClick={() => setFrequency(value)}
              >
                {labels[value]}
              </Button>
            ))}
          </div>
        </FieldSet>
        {frequency === "WEEKLY" && (
          <FieldSet>
            <FieldLegend variant="label">{t.orderSeriesWeekdays}</FieldLegend>
            <div className="flex flex-wrap gap-2">
              {days.map((day) => (
                <Button
                  key={day}
                  type="button"
                  aria-pressed={weekdays.includes(day)}
                  variant={weekdays.includes(day) ? "default" : "outline"}
                  onClick={() => toggleDay(day)}
                >
                  {weekdayLabel(locale, day)}
                </Button>
              ))}
            </div>
          </FieldSet>
        )}
        {frequency === "MONTHLY" && (
          <Field>
            <FieldLabel htmlFor={`${id}-month`}>
              {t.orderSeriesMonthDay}
            </FieldLabel>
            <Input
              id={`${id}-month`}
              type="number"
              min={1}
              max={31}
              required
              value={monthDay}
              onChange={(event) => setMonthDay(event.target.value)}
            />
            <FieldDescription>{t.orderSeriesMonthHint}</FieldDescription>
          </Field>
        )}
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor={`${id}-start`}>
              {t.orderSeriesStart}
            </FieldLabel>
            <Input
              id={`${id}-start`}
              type="date"
              min={minDate}
              required
              value={startDate}
              onChange={(event) => setStartDate(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-end`}>{t.orderSeriesEnd}</FieldLabel>
            <Input
              id={`${id}-end`}
              type="date"
              min={startDate || minDate}
              value={endDate}
              onChange={(event) => setEndDate(event.target.value)}
            />
          </Field>
        </div>
        <Field>
          <FieldLabel htmlFor={`${id}-lead`}>{t.orderSeriesLead}</FieldLabel>
          <Input
            id={`${id}-lead`}
            type="number"
            min={0}
            max={30}
            required
            value={lead}
            onChange={(event) => setLead(event.target.value)}
          />
          <FieldDescription>{t.orderSeriesLeadHint}</FieldDescription>
        </Field>
        <p className="text-muted-foreground text-sm">
          {t.orderSeriesZone}: {timeZone}
        </p>
        <p className="text-muted-foreground text-sm">
          {props.mode === "edit" ? t.orderSeriesActionHint : t.orderSeriesHint}
        </p>
      </fieldset>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap gap-2">
        {destination ? (
          <Button asChild>
            <Link href={destination} prefetch={false}>
              {t.orderOpenCurrent}
            </Link>
          </Button>
        ) : (
          <Button type="submit" disabled={pending || conflict}>
            {pending
              ? auth.submitting
              : retry
                ? t.orderDuplicateRetry
                : props.mode === "create"
                  ? t.orderSeriesNew
                  : t.orderSeriesSave}
          </Button>
        )}
        {conflict && (
          <Button asChild variant="outline">
            <Link
              href={
                props.mode === "create"
                  ? "/orders/series"
                  : `/orders/series/${props.series.id}`
              }
              prefetch={false}
            >
              {t.orderOpenCurrent}
            </Link>
          </Button>
        )}
        {conflict && props.mode === "create" && (
          <Button
            type="button"
            variant="outline"
            onClick={() => setResetOpen(true)}
          >
            {t.orderSeriesNewIntent}
          </Button>
        )}
      </div>
      <Dialog open={resetOpen} onOpenChange={setResetOpen}>
        <DialogContent closeLabel={messages[locale].common.close}>
          <DialogHeader>
            <DialogTitle>{t.orderSeriesNewIntent}</DialogTitle>
            <DialogDescription>{t.orderSeriesNewIntentHint}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setResetOpen(false)}
            >
              {auth.cancelAction}
            </Button>
            <Button type="button" onClick={newIntent}>
              {t.orderSeriesNewIntent}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  );
}
