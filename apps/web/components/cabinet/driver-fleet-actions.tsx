"use client";

import {
  type FleetCommand,
  fleetCommandInput,
  fleetDriverListOutput,
  fleetEquipmentListOutput,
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
  WorkspaceIcon,
} from "@freight/ui";
import { useRouter } from "@freight/ui/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { requestFleet } from "../../lib/fleet-request";
import { CategoryPicker } from "./category-picker";
import { DetailActionMenu } from "./detail-action-menu";

const savedOutput = z.strictObject({ outcome: z.literal("saved") });
const rateOutput = savedOutput.extend({ hourlyRate: z.string() });

function ActionDialog({
  locale,
  label,
  description,
  command,
  children,
  open,
  setOpen,
  compact = false,
}: {
  locale: Locale;
  label: string;
  description: string;
  command: FleetCommand | null;
  children?: ReactNode;
  open: boolean;
  setOpen: (open: boolean) => void;
  compact?: boolean;
}) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const router = useRouter();
  const busy = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    if (!command || busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const response = await requestFleet(command);
      if (response.status === 401) {
        router.replace("/login", { locale });
        return;
      }
      if (!response.ok) {
        setError(response.status === 429 ? auth.limited : t.driverFleetFailed);
        return;
      }
      const raw: unknown = await response.json();
      if (command.action === "driver-rate") {
        rateOutput.parse(raw);
      } else {
        savedOutput.parse(raw);
      }
      setOpen(false);
      router.refresh();
    } catch {
      setError(t.driverFleetFailed);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (busy.current) return;
        setError("");
        setOpen(value);
      }}
    >
      {compact ? (
        <DetailActionMenu
          locale={locale}
          triggerRef={trigger}
          items={[
            {
              label,
              onSelect: () => {
                setError("");
                setOpen(true);
              },
            },
          ]}
        />
      ) : (
        <DialogTrigger asChild>
          <Button variant="outline">{label}</Button>
        </DialogTrigger>
      )}
      <DialogContent
        closeLabel={messages[locale].common.close}
        closeDisabled={pending}
        onCloseAutoFocus={(event) => {
          if (compact && trigger.current?.isConnected) {
            event.preventDefault();
            trigger.current.focus();
          }
        }}
        onEscapeKeyDown={(event) => {
          if (busy.current) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (busy.current) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <fieldset disabled={pending} className="flex min-w-0 flex-col gap-4">
          {children}
        </fieldset>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => setOpen(false)}
          >
            {auth.cancelAction}
          </Button>
          <Button disabled={pending || !command} onClick={() => void save()}>
            {pending ? auth.submitting : label}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type EquipmentPage = z.infer<typeof fleetEquipmentListOutput>;

export function EquipmentPicker({
  locale,
  assignedIds,
  selected,
  onSelect,
  calendar = false,
}: {
  locale: Locale;
  assignedIds: string[];
  selected: string;
  onSelect: (id: string) => void;
  calendar?: boolean;
}) {
  const t = messages[locale].workspace;
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    offset: number;
    attempt: number;
    page: EquipmentPage | null;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void requestFleet({ action: "equipment-list", archived: false, offset })
      .then(async (response) => {
        if (!response.ok) throw new Error("Equipment read failed");
        return fleetEquipmentListOutput.parse(await response.json());
      })
      .then((page) => {
        if (!cancelled) setResult({ offset, attempt, page });
      })
      .catch(() => {
        if (!cancelled) setResult({ offset, attempt, page: null });
      });
    return () => {
      cancelled = true;
    };
  }, [offset, attempt]);

  const current =
    result?.offset === offset && result.attempt === attempt ? result : null;
  const items = current?.page?.items.filter(
    (item) =>
      (calendar || (item.status === "ACTIVE" && item.category.active)) &&
      !assignedIds.includes(item.id),
  );
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {!current ? (
        <p role="status">{messages[locale].auth.submitting}</p>
      ) : !current.page ? (
        <>
          <Alert variant="destructive">
            <AlertDescription>{t.driverAssignFailed}</AlertDescription>
          </Alert>
          <Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>
            {messages[locale].auth.retry}
          </Button>
        </>
      ) : (
        <>
          <div className="max-h-56 overflow-y-auto">
            {items?.length === 0 && (
              <p className="text-muted-foreground">
                {calendar ? t.calendarResourcesEmpty : t.driverAssignEmpty}
              </p>
            )}
            {items?.map((item) => (
              <Button
                key={item.id}
                variant="ghost"
                className="h-auto min-h-9 w-full justify-between whitespace-normal text-left"
                aria-pressed={selected === item.id}
                onClick={() => onSelect(item.id)}
              >
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {item.brand} {item.model} · {item.registrationNumber}
                </span>
                {selected === item.id && <WorkspaceIcon name="check" />}
              </Button>
            ))}
          </div>
          {(offset > 0 || current.page.hasMore) && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={offset === 0}
                onClick={() => {
                  onSelect("");
                  setOffset(offset - 50);
                }}
              >
                {t.driverPrevious}
              </Button>
              <Button
                variant="outline"
                disabled={!current.page.hasMore || offset >= 10000}
                onClick={() => {
                  onSelect("");
                  setOffset(offset + 50);
                }}
              >
                {t.driverNext}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

type DriverPage = z.infer<typeof fleetDriverListOutput>;

export function DriverPicker({
  locale,
  assignedIds,
  selected,
  onSelect,
}: {
  locale: Locale;
  assignedIds: string[];
  selected: string;
  onSelect: (id: string) => void;
}) {
  const t = messages[locale].workspace;
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    offset: number;
    attempt: number;
    page: DriverPage | null;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void requestFleet({ action: "driver-list", ended: false, offset })
      .then(async (response) => {
        if (!response.ok) throw new Error("Driver read failed");
        return fleetDriverListOutput.parse(await response.json());
      })
      .then((page) => {
        if (!cancelled) setResult({ offset, attempt, page });
      })
      .catch(() => {
        if (!cancelled) setResult({ offset, attempt, page: null });
      });
    return () => {
      cancelled = true;
    };
  }, [offset, attempt]);

  const current =
    result?.offset === offset && result.attempt === attempt ? result : null;
  const items = current?.page?.items.filter(
    (item) =>
      item.driver.status === "ACTIVE" &&
      !assignedIds.includes(item.driverUserId),
  );
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {!current ? (
        <p role="status">{messages[locale].auth.submitting}</p>
      ) : !current.page ? (
        <>
          <Alert variant="destructive">
            <AlertDescription>{t.equipmentDriverLoadFailed}</AlertDescription>
          </Alert>
          <Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>
            {messages[locale].auth.retry}
          </Button>
        </>
      ) : (
        <>
          <div className="max-h-56 overflow-y-auto">
            {items?.length === 0 && (
              <p className="text-muted-foreground">{t.equipmentDriverEmpty}</p>
            )}
            {items?.map((item) => (
              <Button
                key={item.driverUserId}
                variant="ghost"
                className="h-auto min-h-9 w-full justify-between whitespace-normal text-left"
                aria-pressed={selected === item.driverUserId}
                onClick={() => onSelect(item.driverUserId)}
              >
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {item.driver.firstName} {item.driver.lastName}
                  {item.driver.user.username &&
                    ` · @${item.driver.user.username}`}
                </span>
                {selected === item.driverUserId && (
                  <WorkspaceIcon name="check" />
                )}
              </Button>
            ))}
          </div>
          {(offset > 0 || current.page.hasMore) && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={offset === 0}
                onClick={() => {
                  onSelect("");
                  setOffset(offset - 50);
                }}
              >
                {t.driverPrevious}
              </Button>
              <Button
                variant="outline"
                disabled={!current.page.hasMore || offset >= 10000}
                onClick={() => {
                  onSelect("");
                  setOffset(offset + 50);
                }}
              >
                {t.driverNext}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function DriverAssignmentAction({
  locale,
  driverUserId,
  assignedIds,
  equipmentId,
}: {
  locale: Locale;
  driverUserId: string;
  assignedIds: string[];
  equipmentId?: string;
}) {
  const t = messages[locale].workspace;
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState("");
  const id = equipmentId ?? selected;
  return (
    <ActionDialog
      locale={locale}
      compact={Boolean(equipmentId)}
      label={equipmentId ? t.driverUnassign : t.driverAssign}
      description={equipmentId ? t.driverUnassignHint : t.driverAssignHint}
      command={
        id
          ? {
              action: equipmentId ? "driver-unassign" : "driver-assign",
              driverUserId,
              equipmentId: id,
            }
          : null
      }
      open={open}
      setOpen={(value) => {
        setSelected("");
        setOpen(value);
      }}
    >
      {open && !equipmentId && (
        <EquipmentPicker
          locale={locale}
          assignedIds={assignedIds}
          selected={selected}
          onSelect={setSelected}
        />
      )}
    </ActionDialog>
  );
}

export function DriverRateAction({
  locale,
  driverUserId,
  rates,
}: {
  locale: Locale;
  driverUserId: string;
  rates: { categoryId: string; hourlyRate: string }[];
}) {
  const t = messages[locale].workspace;
  const [open, setOpen] = useState(false);
  const [categoryId, setCategoryId] = useState("");
  const [amount, setAmount] = useState("");
  const parsed = fleetCommandInput.safeParse({
    action: "driver-rate",
    driverUserId,
    categoryId,
    hourlyRate: amount.trim().replace(",", "."),
  });
  const invalid =
    amount.length > 0 &&
    (!/^(?:0|[1-9][0-9]{0,9})(?:[.,][0-9]{1,2})?$/.test(amount.trim()) ||
      !/[1-9]/.test(amount));
  return (
    <ActionDialog
      locale={locale}
      label={t.driverRateEdit}
      description={t.driverRateHint}
      command={parsed.success ? parsed.data : null}
      open={open}
      setOpen={(value) => {
        setCategoryId("");
        setAmount("");
        setOpen(value);
      }}
    >
      {open && (
        <>
          <Field>
            <FieldLabel htmlFor="equipment-category">
              {t.driverCategory}
            </FieldLabel>
            <CategoryPicker
              locale={locale}
              value={categoryId}
              onChange={(id) => {
                setCategoryId(id);
                const rate = rates.find((item) => item.categoryId === id);
                setAmount(rate?.hourlyRate ?? "");
              }}
              disabled={false}
              invalid={false}
            />
          </Field>
          <Field data-invalid={invalid}>
            <FieldLabel htmlFor="driver-rate">
              {t.driverRate}, {t.driverRateUnit}
            </FieldLabel>
            <Input
              id="driver-rate"
              inputMode="decimal"
              maxLength={13}
              value={amount}
              aria-invalid={invalid}
              aria-describedby={invalid ? "driver-rate-error" : undefined}
              onChange={(event) => setAmount(event.target.value)}
            />
            <FieldError id="driver-rate-error">
              {invalid ? t.driverRateInvalid : undefined}
            </FieldError>
          </Field>
        </>
      )}
    </ActionDialog>
  );
}

export function EquipmentAssignmentAction({
  locale,
  equipmentId,
  assignedIds,
}: {
  locale: Locale;
  equipmentId: string;
  assignedIds: string[];
}) {
  const t = messages[locale].workspace;
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState("");
  return (
    <ActionDialog
      locale={locale}
      label={t.equipmentAssignDriver}
      description={t.equipmentAssignDriverHint}
      command={
        selected
          ? { action: "driver-assign", driverUserId: selected, equipmentId }
          : null
      }
      open={open}
      setOpen={(value) => {
        setSelected("");
        setOpen(value);
      }}
    >
      {open && (
        <DriverPicker
          locale={locale}
          assignedIds={assignedIds}
          selected={selected}
          onSelect={setSelected}
        />
      )}
    </ActionDialog>
  );
}
