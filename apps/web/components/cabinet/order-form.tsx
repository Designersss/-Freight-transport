"use client";

import {
  orderDraftCreatedOutput,
  orderDraftReadOutput,
  orderDraftSavedOutput,
  orderDraftSnapshot,
  orderReadOutput,
  orderSavedOutput,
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
  FieldError,
  FieldLabel,
  Input,
} from "@freight/ui";
import {
  GuardedLink,
  useNavigationGuard,
} from "@freight/ui/components/navigation-guard";
import { useRouter } from "@freight/ui/navigation";
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Controller,
  type FieldPath,
  type UseFormReturn,
  useFieldArray,
  useForm,
} from "react-hook-form";
import {
  buildOrderInput,
  newOrderPosition,
  type OrderFormValues,
  sameOrderPeriod,
} from "../../lib/order-form-values";
import { requestOrder } from "../../lib/order-request";
import { useOrderQuote } from "../../lib/use-order-quote";
import { RegionPicker } from "../auth/region-field";
import { DetailSection } from "./detail-page";
import { OrderCategoryPicker, useOrderCatalog } from "./order-catalog";
import { type OrderDetail, orderMoney } from "./order-display";
import { OrderTemplateSaveAction } from "./order-template-save-action";

const subscribeHydration = () => () => undefined;
const units = ["HOUR", "SHIFT", "DAY", "TRIP", "FIXED"] as const;

function snapshotKey(values: OrderFormValues) {
  const snapshot = orderDraftSnapshot.safeParse({ ...values, version: 1 });
  return snapshot.success ? JSON.stringify(snapshot.data) : null;
}

function TextField({
  form,
  name,
  label,
  type,
  maxLength,
  inputMode,
  required = false,
}: {
  form: UseFormReturn<OrderFormValues>;
  name: FieldPath<OrderFormValues>;
  label: string;
  type?: "datetime-local";
  maxLength?: number;
  inputMode?: "numeric" | "decimal" | "tel";
  required?: boolean;
}) {
  const id = useId();
  const error = form.getFieldState(name, form.formState).error;
  return (
    <Field data-invalid={Boolean(error)}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        type={type ?? "text"}
        step={type === "datetime-local" ? "0.001" : undefined}
        maxLength={maxLength}
        inputMode={inputMode}
        required={required}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        {...form.register(name)}
      />
      <FieldError id={`${id}-error`}>{error?.message}</FieldError>
    </Field>
  );
}

function PeriodFields({
  form,
  locale,
  name,
  timeZone,
}: {
  form: UseFormReturn<OrderFormValues>;
  locale: Locale;
  name: "period" | `lines.${number}.period`;
  timeZone: string;
}) {
  const t = messages[locale].workspace;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          form={form}
          name={`${name}.start`}
          label={t.orderStart}
          type="datetime-local"
          required
        />
        <TextField
          form={form}
          name={`${name}.end`}
          label={t.orderEnd}
          type="datetime-local"
          required
        />
      </div>
      <p className="text-muted-foreground text-xs">
        {messages[locale].auth.timeZone}: {timeZone}
      </p>
    </>
  );
}

export function OrderForm({
  locale,
  source,
  initial,
  order,
}: {
  locale: Locale;
  source: OrderDetail["source"];
  initial: OrderFormValues;
  order?: OrderDetail;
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
  const abandoned = useRef(false);
  const pendingNavigation = useRef<(() => void) | null>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const registerGuard = useNavigationGuard()?.register;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const requestId = useRef<string | null>(null);
  const attemptedDraftKey = useRef<string | null>(null);
  const identity = useRef(
    order ? { id: order.id, revision: order.revision } : null,
  );
  const [saved, setSaved] = useState(false);
  const [lastSavedKey, setLastSavedKey] = useState(() => snapshotKey(initial));
  const [autoPending, setAutoPending] = useState(false);
  const [autoPaused, setAutoPaused] = useState(false);
  const [error, setError] = useState("");
  const [checkCurrent, setCheckCurrent] = useState(false);
  const [checkingCurrent, setCheckingCurrent] = useState(false);
  const [recoveryOrderId, setRecoveryOrderId] = useState<string | null>(null);
  const [confirmShared, setConfirmShared] = useState(false);
  const form = useForm<OrderFormValues>({ defaultValues: initial });
  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: "lines",
  });
  const values = form.watch();
  const currentKey = snapshotKey(values);
  const unsaved = currentKey === null || currentKey !== lastSavedKey;
  const regionId = values.regionIds[0] ?? "";
  const catalog = useOrderCatalog(regionId);
  const disabled = !ready || form.formState.isSubmitting || saved;
  const { state: quote, retry: retryQuote } = useOrderQuote(
    values,
    ready && !saved,
  );
  const tariffs = {
    HOUR: t.orderHour,
    SHIFT: t.orderShift,
    DAY: t.orderDay,
    TRIP: t.orderTrip,
    FIXED: t.orderFixed,
  };

  function combine() {
    const first = form.getValues("lines")[0]?.period;
    if (first) form.setValue("period", { ...first }, { shouldDirty: true });
    form.setValue("sharedSchedule", true, { shouldDirty: true });
    setConfirmShared(false);
  }

  function toggleShared() {
    const current = form.getValues();
    if (current.sharedSchedule) {
      current.lines.forEach((_, index) => {
        form.setValue(
          `lines.${index}.period`,
          { ...current.period },
          { shouldDirty: true },
        );
      });
      form.setValue("sharedSchedule", false, { shouldDirty: true });
      return;
    }
    const first = current.lines[0]?.period;
    if (
      first &&
      current.lines.some((line) => !sameOrderPeriod(first, line.period))
    ) {
      setConfirmShared(true);
    } else {
      combine();
    }
  }

  async function resolveDraft() {
    requestId.current ??= crypto.randomUUID();
    const response = await requestOrder({
      action: "create-draft",
      requestId: requestId.current,
    });
    if (!response.ok) throw new Error("Unable to resolve draft");
    const result = orderDraftCreatedOutput.parse(await response.json());
    if (result.source !== source) throw new Error("Unexpected draft source");
    if (result.status !== "DRAFT" || result.revision !== 0) {
      setRecoveryOrderId(result.id);
      setCheckCurrent(true);
      setError(t.orderRecoveryFound);
      return null;
    }
    const resolved = { id: result.id, revision: result.revision };
    identity.current = resolved;
    return resolved;
  }

  function acceptDraft(id: string, revision: number, key: string) {
    identity.current = { id, revision };
    attemptedDraftKey.current = null;
    setLastSavedKey(key);
    setAutoPaused(false);
    if (!mounted.current || abandoned.current) return;
    if (
      !order &&
      !pendingNavigation.current &&
      snapshotKey(form.getValues()) === key
    ) {
      setSaved(true);
      router.replace(`/orders/${id}/edit`, { locale });
    }
  }

  async function recoverSave() {
    if (busy.current || !checkCurrent) return;
    busy.current = true;
    setCheckingCurrent(true);
    try {
      const current = identity.current;
      if (!current) {
        if (await resolveDraft()) {
          setCheckCurrent(false);
          setError(t.orderRecoveryRetry);
        }
        return;
      }
      const response = await requestOrder({ action: "read", id: current.id });
      if (!response.ok) {
        setError(
          response.status === 401
            ? auth.cabinetDenied
            : response.status === 403
              ? t.orderDenied
              : response.status === 429
                ? auth.limited
                : t.orderRecoveryFailed,
        );
        return;
      }
      const result = orderReadOutput.parse(await response.json()).order;
      if (result.id !== current.id || result.source !== source) {
        throw new Error("Unexpected recovered order");
      }
      const attemptedKey = attemptedDraftKey.current;
      if (
        attemptedKey !== null &&
        result.status === "DRAFT" &&
        (result.revision === current.revision ||
          result.revision === current.revision + 1)
      ) {
        const draftResponse = await requestOrder({
          action: "read-draft",
          id: current.id,
        });
        if (!draftResponse.ok) {
          setError(t.orderRecoveryFailed);
          return;
        }
        const draft = orderDraftReadOutput.parse(await draftResponse.json());
        if (draft.id !== current.id || draft.source !== source) {
          throw new Error("Unexpected recovered draft");
        }
        if (draft.revision !== result.revision) {
          setRecoveryOrderId(draft.id);
          setError(t.orderRecoveryFound);
          return;
        }
        if (
          draft.snapshot !== null &&
          JSON.stringify(draft.snapshot) === attemptedKey
        ) {
          setCheckCurrent(false);
          setError("");
          acceptDraft(draft.id, draft.revision, attemptedKey);
          return;
        }
      }
      if (result.status === "DRAFT" && result.revision === current.revision) {
        attemptedDraftKey.current = null;
        setCheckCurrent(false);
        setError(t.orderRecoveryRetry);
      } else {
        setRecoveryOrderId(result.id);
        setError(t.orderRecoveryFound);
      }
    } catch {
      setError(t.orderRecoveryFailed);
    } finally {
      busy.current = false;
      setCheckingCurrent(false);
    }
  }

  async function save(
    input: OrderFormValues,
    submit: boolean,
    mode: "manual" | "automatic" | "retry" = "manual",
  ) {
    const automatic = mode !== "manual";
    if (
      busy.current ||
      abandoned.current ||
      saved ||
      !ready ||
      checkCurrent ||
      pendingNavigation.current
    ) {
      return;
    }
    if (
      automatic &&
      (form.formState.isSubmitting || (autoPaused && mode !== "retry"))
    ) {
      return;
    }
    if (!automatic) form.clearErrors();
    setRecoveryOrderId(null);
    setError("");
    const snapshot = orderDraftSnapshot.safeParse({ ...input, version: 1 });
    if (!snapshot.success) {
      setError(t.orderInvalid);
      return;
    }
    const key = JSON.stringify(snapshot.data);
    if (automatic && key === lastSavedKey) {
      if (mode === "retry") setAutoPaused(false);
      return;
    }
    // The creation key is used only for local validation until the server
    // returns the actual order ID. It is never sent as the order ID.
    requestId.current ??= crypto.randomUUID();
    const parsed = buildOrderInput(
      input,
      {
        id: identity.current?.id ?? requestId.current,
        revision: identity.current?.revision ?? 0,
        source,
      },
      true,
    );
    if (submit && !parsed.success) {
      for (const issue of parsed.error.issues) {
        const [key, index, field] = issue.path;
        if (
          key === "address" ||
          key === "contactName" ||
          key === "contactPhone" ||
          key === "contactComment"
        ) {
          form.setError(key, { message: t.orderInvalid });
        } else if (key === "regionId") {
          form.setError("regionIds", { message: "invalidRegions" });
        } else if (key === "lines" && typeof index === "number") {
          if (field === "quantity" || field === "categoryId") {
            form.setError(`lines.${index}.${field}`, {
              message: t.orderInvalid,
            });
          } else if (field === "period") {
            form.setError(
              input.sharedSchedule ? "period.end" : `lines.${index}.period.end`,
              { message: t.calendarInvalidLocalTime },
            );
          } else if (field === "tariff") {
            form.setError(`lines.${index}.rateRub`, {
              message: t.orderInvalid,
            });
          }
        }
      }
      setError(t.orderInvalid);
      return;
    }
    if (
      submit &&
      (!catalog.items ||
        input.lines.some(
          (line) => !catalog.items?.some((item) => item.id === line.categoryId),
        ))
    ) {
      setError(t.orderCategoryRequired);
      return;
    }
    busy.current = true;
    if (automatic) setAutoPending(true);
    // A failure must not silently trigger another write.
    setAutoPaused(true);
    try {
      const current = identity.current ?? (await resolveDraft());
      if (!current || abandoned.current || !mounted.current) return;
      attemptedDraftKey.current = submit ? null : key;
      const response =
        submit && parsed.success
          ? await requestOrder({
              action: "save",
              input: { ...parsed.data, ...current },
            })
          : await requestOrder({
              action: "save-draft",
              ...current,
              snapshot: snapshot.data,
            });
      if (response.status === 401) {
        setError(auth.cabinetDenied);
        return;
      }
      if (!response.ok) {
        const uncertain = response.status === 409 || response.status >= 500;
        setCheckCurrent(uncertain);
        setError(
          response.status === 409
            ? t.orderConflict
            : response.status === 403
              ? t.orderDenied
              : response.status === 404
                ? t.orderMissing
                : response.status === 429
                  ? auth.limited
                  : response.status === 400 || response.status === 413
                    ? t.orderInvalid
                    : t.orderSaveFailed,
        );
        return;
      }
      const raw: unknown = await response.json();
      const result = submit
        ? orderSavedOutput.parse(raw)
        : orderDraftSavedOutput.parse(raw);
      if (
        result.id !== current.id ||
        (result.revision !== current.revision + 1 &&
          (submit || result.revision !== current.revision)) ||
        result.status !== (submit ? "SUBMITTED" : "DRAFT")
      ) {
        throw new Error("Unexpected saved order");
      }
      if (automatic) {
        acceptDraft(result.id, result.revision, key);
        return;
      }
      identity.current = { id: result.id, revision: result.revision };
      attemptedDraftKey.current = null;
      setLastSavedKey(key);
      setAutoPaused(false);
      if (!mounted.current || abandoned.current) return;
      setSaved(true);
      router.replace(`/orders/${result.id}`, { locale });
      router.refresh();
    } catch {
      setCheckCurrent(true);
      setError(t.orderSaveFailed);
    } finally {
      busy.current = false;
      if (automatic) setAutoPending(false);
    }
  }

  const autosave = useEffectEvent(() => {
    void save(form.getValues(), false, "automatic");
  });
  const autoEnabled =
    !disabled &&
    !autoPending &&
    !autoPaused &&
    !checkCurrent &&
    !confirmShared &&
    !confirmLeave;
  useEffect(() => {
    if (!autoEnabled || !currentKey || !unsaved) return;
    const timer = setTimeout(() => {
      autosave();
    }, 4000);
    return () => clearTimeout(timer);
  }, [autoEnabled, currentKey, unsaved]);

  const guardActive =
    ready &&
    !saved &&
    (unsaved || autoPending || checkCurrent || form.formState.isSubmitting);
  useEffect(() => {
    if (!guardActive || !registerGuard) return;
    return registerGuard((navigate) => {
      if (abandoned.current || pendingNavigation.current) return;
      pendingNavigation.current = navigate;
      previousFocus.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      setConfirmLeave(true);
    });
  }, [guardActive, registerGuard]);

  function cancelLeave() {
    pendingNavigation.current = null;
    setConfirmLeave(false);
    const current = identity.current;
    if (
      !order &&
      current &&
      current.revision > 0 &&
      !busy.current &&
      !checkCurrent &&
      !autoPaused &&
      currentKey !== null &&
      currentKey === lastSavedKey
    ) {
      setSaved(true);
      router.replace(`/orders/${current.id}/edit`, { locale });
    }
  }

  function leave() {
    const navigate = pendingNavigation.current;
    if (!navigate) return;
    abandoned.current = true;
    pendingNavigation.current = null;
    setSaved(true);
    setConfirmLeave(false);
    navigate();
  }

  useEffect(() => {
    if (!guardActive) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [guardActive]);

  return (
    <form
      noValidate
      onSubmit={form.handleSubmit((input) => save(input, false))}
      className="flex min-w-0 flex-col gap-6"
    >
      <p
        role="status"
        aria-label={t.orderAutosave}
        className="text-muted-foreground text-sm"
      >
        {autoPending
          ? t.orderAutosavePending
          : autoPaused || checkCurrent
            ? t.orderAutosavePaused
            : unsaved
              ? t.orderAutosaveWaiting
              : order
                ? t.orderAutosaveSaved
                : t.orderAutosaveReady}
      </p>
      <fieldset
        disabled={disabled || checkCurrent}
        className="flex min-w-0 flex-col gap-6"
      >
        <DetailSection title={t.detailInformation}>
          <Controller
            control={form.control}
            name="regionIds"
            render={({ field }) => (
              <RegionPicker
                locale={locale}
                disabled={disabled || checkCurrent}
                access={{ type: "session" }}
                label={t.orderRegion}
                max={1}
                value={field.value}
                selectedItems={order?.region ? [order.region] : []}
                onChange={(next) => {
                  if (next[0] !== field.value[0]) {
                    form.getValues("lines").forEach((_, index) => {
                      form.setValue(`lines.${index}.categoryId`, "", {
                        shouldDirty: true,
                      });
                    });
                  }
                  field.onChange(next);
                  form.clearErrors("regionIds");
                }}
                onBlur={field.onBlur}
                inputRef={field.ref}
                error={form.formState.errors.regionIds?.message}
              />
            )}
          />
          <TextField
            form={form}
            name="address"
            label={t.orderAddress}
            maxLength={500}
            required
          />
        </DetailSection>
        {source === "COMPANY" && (
          <DetailSection title={t.orderContact}>
            <p className="text-muted-foreground text-xs">
              {t.orderContactOptional}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField
                form={form}
                name="contactName"
                label={t.orderContactName}
                maxLength={200}
              />
              <TextField
                form={form}
                name="contactPhone"
                label={t.orderContactPhone}
                maxLength={40}
                inputMode="tel"
              />
            </div>
            <TextField
              form={form}
              name="contactComment"
              label={t.orderContactComment}
              maxLength={1000}
            />
          </DetailSection>
        )}
        <DetailSection title={t.orderSchedule}>
          <Button
            type="button"
            variant={values.sharedSchedule ? "default" : "outline"}
            aria-pressed={values.sharedSchedule}
            onClick={toggleShared}
            className="self-start"
          >
            {values.sharedSchedule
              ? t.orderSharedSchedule
              : t.orderSeparateSchedule}
          </Button>
          {values.sharedSchedule && (
            <PeriodFields
              form={form}
              locale={locale}
              name="period"
              timeZone={values.period.timeZone}
            />
          )}
        </DetailSection>
        <DetailSection title={t.orderPositions}>
          <div className="divide-y divide-border">
            {fields.map((field, index) => {
              const line = values.lines[index];
              if (!line) return null;
              const prefix = `lines.${index}` as const;
              return (
                <div
                  key={field.id}
                  className="flex min-w-0 flex-col gap-3 py-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold">
                      {t.orderPosition} {index + 1}
                    </h3>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={fields.length <= 1}
                      onClick={() => remove(index)}
                    >
                      {t.orderRemovePosition}
                    </Button>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Controller
                      control={form.control}
                      name={`${prefix}.categoryId`}
                      render={({ field: category, fieldState }) => (
                        <OrderCategoryPicker
                          locale={locale}
                          id={`${id}-${index}-category`}
                          regionId={regionId}
                          catalog={catalog}
                          value={category.value}
                          onChange={category.onChange}
                          onBlur={category.onBlur}
                          inputRef={category.ref}
                          disabled={disabled || checkCurrent}
                          error={fieldState.error?.message}
                        />
                      )}
                    />
                    <TextField
                      form={form}
                      name={`${prefix}.quantity`}
                      label={t.orderQuantity}
                      inputMode="numeric"
                      maxLength={4}
                      required
                    />
                  </div>
                  {!values.sharedSchedule && (
                    <PeriodFields
                      form={form}
                      locale={locale}
                      name={`${prefix}.period`}
                      timeZone={line.period.timeZone}
                    />
                  )}
                  <fieldset className="flex min-w-0 flex-col gap-2">
                    <legend className="font-medium">{t.orderTariff}</legend>
                    <div className="flex flex-wrap gap-2">
                      {units.map((unit) => (
                        <Button
                          key={unit}
                          type="button"
                          variant={line.unit === unit ? "default" : "outline"}
                          aria-pressed={line.unit === unit}
                          onClick={() =>
                            form.setValue(`${prefix}.unit`, unit, {
                              shouldDirty: true,
                            })
                          }
                        >
                          {tariffs[unit]}
                        </Button>
                      ))}
                    </div>
                  </fieldset>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <TextField
                      form={form}
                      name={`${prefix}.rateRub`}
                      label={`${t.orderRate}, ${t.orderRub}`}
                      inputMode="decimal"
                      maxLength={13}
                      required
                    />
                    {(line.unit === "HOUR" ||
                      line.unit === "SHIFT" ||
                      line.unit === "DAY") && (
                      <TextField
                        form={form}
                        name={`${prefix}.minimumMinutes`}
                        label={t.orderMinimumMinutes}
                        inputMode="numeric"
                        maxLength={6}
                        required
                      />
                    )}
                    {line.unit === "SHIFT" && (
                      <TextField
                        form={form}
                        name={`${prefix}.shiftMinutes`}
                        label={t.orderShiftMinutes}
                        inputMode="numeric"
                        maxLength={4}
                        required
                      />
                    )}
                    {line.unit === "TRIP" && (
                      <TextField
                        form={form}
                        name={`${prefix}.tripsPerUnit`}
                        label={t.orderTripsPerUnit}
                        inputMode="numeric"
                        maxLength={6}
                        required
                      />
                    )}
                    <TextField
                      form={form}
                      name={`${prefix}.deliveryRub`}
                      label={`${t.orderDelivery}, ${t.orderRub}`}
                      inputMode="decimal"
                      maxLength={13}
                    />
                    <TextField
                      form={form}
                      name={`${prefix}.idleHourlyRub`}
                      label={`${t.orderIdle}, ${t.orderRub}`}
                      inputMode="decimal"
                      maxLength={13}
                    />
                    <TextField
                      form={form}
                      name={`${prefix}.overtimeHourlyRub`}
                      label={`${t.orderOvertime}, ${t.orderRub}`}
                      inputMode="decimal"
                      maxLength={13}
                    />
                  </div>
                  {quote.kind === "calculated" && (
                    <p className="font-medium tabular-nums">
                      {t.orderLineTotal}:{" "}
                      {orderMoney(
                        locale,
                        quote.quote.lineTotalsRub[index] ?? null,
                      )}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
          <Button
            type="button"
            variant="outline"
            className="self-start"
            disabled={fields.length >= 50}
            onClick={() => append(newOrderPosition(form.getValues("period")))}
          >
            {t.orderAddPosition}
          </Button>
        </DetailSection>
      </fieldset>
      <DetailSection title={t.orderPlanTotal}>
        <div role="status" className="flex flex-col gap-2">
          {quote.kind === "calculated" ? (
            <p className="font-semibold text-xl tabular-nums">
              {orderMoney(locale, quote.quote.totalRub)}
            </p>
          ) : (
            <p className="text-muted-foreground">
              {quote.kind === "pending"
                ? t.orderQuotePending
                : quote.kind === "invalid"
                  ? t.orderInvalid
                  : quote.kind === "limited"
                    ? auth.limited
                    : quote.kind === "unavailable"
                      ? t.orderQuoteFailed
                      : t.orderQuoteIncomplete}
            </p>
          )}
          {(quote.kind === "unavailable" || quote.kind === "limited") && (
            <Button
              type="button"
              variant="outline"
              className="self-start"
              disabled={disabled}
              onClick={retryQuote}
            >
              {t.orderQuoteRetry}
            </Button>
          )}
        </div>
        <p className="text-muted-foreground text-xs">{t.orderPlanOnSave}</p>
      </DetailSection>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={disabled || checkCurrent || autoPending}
          onClick={form.handleSubmit((input) => save(input, true))}
        >
          {form.formState.isSubmitting
            ? auth.submitting
            : source === "COMPANY"
              ? t.orderSubmit
              : t.requestSubmit}
        </Button>
        <Button
          type="submit"
          variant="outline"
          disabled={disabled || checkCurrent || autoPending}
        >
          {t.orderSaveDraft}
        </Button>
        {order && (
          <OrderTemplateSaveAction
            locale={locale}
            snapshot={{ ...values, version: 1 }}
            disabled={
              disabled || checkCurrent || autoPending || currentKey === null
            }
          />
        )}
        {autoPaused && !checkCurrent && (
          <Button
            type="button"
            variant="outline"
            disabled={disabled || autoPending || currentKey === null}
            onClick={() => void save(form.getValues(), false, "retry")}
          >
            {t.orderAutosaveRetry}
          </Button>
        )}
        {checkCurrent && !recoveryOrderId && (
          <Button
            type="button"
            variant="outline"
            disabled={checkingCurrent}
            onClick={recoverSave}
          >
            {checkingCurrent ? t.orderRecoveryChecking : t.orderRecoveryCheck}
          </Button>
        )}
        {checkCurrent && recoveryOrderId && (
          <Button asChild variant="outline">
            <GuardedLink href={`/orders/${recoveryOrderId}`} prefetch={false}>
              {t.orderOpenCurrent}
            </GuardedLink>
          </Button>
        )}
      </div>
      <Dialog
        open={confirmLeave}
        onOpenChange={(open) => {
          if (!open) cancelLeave();
        }}
      >
        <DialogContent
          closeLabel={messages[locale].common.close}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!abandoned.current && previousFocus.current?.isConnected) {
              previousFocus.current.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{t.orderLeaveTitle}</DialogTitle>
            <DialogDescription>{t.orderLeaveDescription}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={cancelLeave}>
              {t.orderLeaveStay}
            </Button>
            <Button type="button" variant="destructive" onClick={leave}>
              {t.orderLeaveConfirm}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={confirmShared} onOpenChange={setConfirmShared}>
        <DialogContent closeLabel={messages[locale].common.close}>
          <DialogHeader>
            <DialogTitle>{t.orderSharedTitle}</DialogTitle>
            <DialogDescription>{t.orderSharedWarning}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmShared(false)}
            >
              {auth.cancelAction}
            </Button>
            <Button type="button" onClick={combine}>
              {t.orderUseShared}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  );
}
