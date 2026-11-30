"use client";

import {
  equipmentCategoryPage,
  fleetCommandInput,
  fleetEquipmentCreatedOutput,
  type fleetEquipmentReadOutput,
} from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  Field,
  FieldError,
  FieldLabel,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  WorkspaceIcon,
} from "@freight/ui";
import { Link, useRouter } from "@freight/ui/navigation";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { requestFleet } from "../../lib/fleet-request";

type Equipment = z.infer<typeof fleetEquipmentReadOutput>["equipment"];
type Category = z.infer<typeof equipmentCategoryPage>["items"][number];
type Values = {
  categoryId: string;
  brand: string;
  model: string;
  registrationNumber: string;
};
const savedOutput = z.strictObject({ outcome: z.literal("saved") });

async function readCategories(signal: AbortSignal) {
  const items: Category[] = [];
  let offset = 0;
  for (;;) {
    const response = await fetch("/api/auth/equipment-categories/search", {
      method: "POST",
      headers: { "content-type": "application/json" },
      cache: "no-store",
      redirect: "error",
      signal,
      body: JSON.stringify({ query: "", offset }),
    });
    if (!response.ok) throw new Error("Category request failed");
    const page = equipmentCategoryPage.parse(await response.json());
    items.push(...page.items.filter((item) => item.active));
    if (!page.hasMore) return items;
    offset += page.items.length;
    if (!page.items.length || offset > 10000)
      throw new Error("Invalid category page");
  }
}

function CategoryPicker({
  locale,
  value,
  onChange,
  disabled,
  invalid,
}: {
  locale: Locale;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  invalid: boolean;
}) {
  const t = messages[locale].workspace;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    attempt: number;
    items: Category[] | null;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void readCategories(
      AbortSignal.any([controller.signal, AbortSignal.timeout(25000)]),
    )
      .then((items) => {
        if (!controller.signal.aborted) setResult({ attempt, items });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ attempt, items: null });
      });
    return () => controller.abort();
  }, [attempt]);
  const current = result?.attempt === attempt ? result : null;
  const name = (item: Category) =>
    locale === "ru" ? item.nameRu : item.nameEn;
  const selected = current?.items?.find((item) => item.id === value);
  const filtered = current?.items?.filter((item) =>
    name(item).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id="equipment-category"
          variant="outline"
          className="w-full justify-between"
          aria-invalid={invalid}
          aria-describedby={invalid ? "equipment-category-error" : undefined}
          disabled={disabled}
        >
          <span className="truncate">
            {selected ? name(selected) : t.equipmentCategoryChoose}
          </span>
          <WorkspaceIcon name="chevronDown" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[var(--radix-popover-trigger-width)]"
        aria-label={t.equipmentCategory}
      >
        <div className="flex flex-col gap-2">
          <Input
            aria-label={t.equipmentCategorySearch}
            placeholder={t.equipmentCategorySearch}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            maxLength={100}
          />
          {!current ? (
            <p role="status">{messages[locale].auth.submitting}</p>
          ) : !current.items ? (
            <>
              <p role="alert">{t.equipmentCategoryFailed}</p>
              <Button
                variant="outline"
                onClick={() => setAttempt((n) => n + 1)}
              >
                {messages[locale].auth.retry}
              </Button>
            </>
          ) : (
            <div className="max-h-56 overflow-y-auto">
              {filtered?.length === 0 && (
                <p role="status">{t.equipmentCategoryEmpty}</p>
              )}
              {filtered?.map((item) => (
                <Button
                  key={item.id}
                  variant="ghost"
                  className="h-auto min-h-9 w-full justify-between whitespace-normal text-left"
                  aria-pressed={item.id === value}
                  onClick={() => {
                    onChange(item.id);
                    setOpen(false);
                    setQuery("");
                  }}
                >
                  {name(item)}
                  {item.id === value && <WorkspaceIcon name="check" />}
                </Button>
              ))}
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function EquipmentForm({
  locale,
  equipment,
}: {
  locale: Locale;
  equipment?: Equipment;
}) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const router = useRouter();
  const busy = useRef(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const form = useForm<Values>({
    defaultValues: {
      categoryId: equipment?.category.id ?? "",
      brand: equipment?.brand ?? "",
      model: equipment?.model ?? "",
      registrationNumber: equipment?.registrationNumber ?? "",
    },
  });
  const {
    register,
    control,
    handleSubmit,
    clearErrors,
    setError: setFieldError,
    formState: { errors, isSubmitting },
  } = form;
  async function submit(values: Values) {
    if (busy.current || saved) return;
    setError("");
    clearErrors();
    const details = {
      brand: values.brand.trim(),
      model: values.model.trim(),
      registrationNumber: values.registrationNumber.trim() || null,
    };
    const parsed = fleetCommandInput.safeParse(
      equipment
        ? { action: "equipment-update", equipmentId: equipment.id, ...details }
        : {
            action: "equipment-create",
            categoryId: values.categoryId,
            ...details,
          },
    );
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (
          field === "brand" ||
          field === "model" ||
          field === "categoryId" ||
          field === "registrationNumber"
        ) {
          setFieldError(field, { message: t.equipmentInvalid });
        }
      }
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
          response.status === 429 ? auth.limited : t.equipmentSaveFailed,
        );
        return;
      }
      const raw: unknown = await response.json();
      let id: string;
      if (equipment) {
        savedOutput.parse(raw);
        id = equipment.id;
      } else {
        id = fleetEquipmentCreatedOutput.parse(raw).equipmentId;
      }
      setSaved(true);
      router.replace(`/equipment/${id}`, { locale });
      router.refresh();
    } catch {
      setError(t.equipmentSaveFailed);
    } finally {
      busy.current = false;
    }
  }

  return (
    <Card className="max-w-2xl border-0">
      <CardContent>
        <form
          noValidate
          onSubmit={handleSubmit(submit)}
          className="flex flex-col gap-4"
        >
          {equipment ? (
            <Field>
              <FieldLabel htmlFor="equipment-category">
                {t.equipmentCategory}
              </FieldLabel>
              <Input
                id="equipment-category"
                readOnly
                value={
                  locale === "ru"
                    ? equipment.category.nameRu
                    : equipment.category.nameEn
                }
              />
              <p className="text-muted-foreground text-xs">
                {t.equipmentCategoryFixed}
              </p>
            </Field>
          ) : (
            <Controller
              control={control}
              name="categoryId"
              render={({ field }) => (
                <Field data-invalid={Boolean(errors.categoryId)}>
                  <FieldLabel htmlFor="equipment-category">
                    {t.equipmentCategory}
                  </FieldLabel>
                  <CategoryPicker
                    locale={locale}
                    value={field.value}
                    onChange={field.onChange}
                    disabled={isSubmitting || saved}
                    invalid={Boolean(errors.categoryId)}
                  />
                  <FieldError id="equipment-category-error">
                    {errors.categoryId?.message}
                  </FieldError>
                </Field>
              )}
            />
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={Boolean(errors.brand)}>
              <FieldLabel htmlFor="equipment-brand">
                {t.equipmentBrand}
              </FieldLabel>
              <Input
                id="equipment-brand"
                required
                maxLength={120}
                disabled={isSubmitting || saved}
                aria-invalid={Boolean(errors.brand)}
                aria-describedby={errors.brand ? "equipment-brand-error" : undefined}
                {...register("brand")}
              />
              <FieldError id="equipment-brand-error">
                {errors.brand?.message}
              </FieldError>
            </Field>
            <Field data-invalid={Boolean(errors.model)}>
              <FieldLabel htmlFor="equipment-model">
                {t.equipmentModel}
              </FieldLabel>
              <Input
                id="equipment-model"
                required
                maxLength={120}
                disabled={isSubmitting || saved}
                aria-invalid={Boolean(errors.model)}
                aria-describedby={errors.model ? "equipment-model-error" : undefined}
                {...register("model")}
              />
              <FieldError id="equipment-model-error">
                {errors.model?.message}
              </FieldError>
            </Field>
          </div>
          <Field data-invalid={Boolean(errors.registrationNumber)}>
            <FieldLabel htmlFor="equipment-number">
              {t.equipmentNumber}
            </FieldLabel>
            <Input
              id="equipment-number"
              maxLength={40}
              disabled={isSubmitting || saved}
              aria-invalid={Boolean(errors.registrationNumber)}
              aria-describedby={
                errors.registrationNumber
                  ? "equipment-number-hint equipment-number-error"
                  : "equipment-number-hint"
              }
              {...register("registrationNumber")}
            />
            <p
              id="equipment-number-hint"
              className="text-muted-foreground text-xs"
            >
              {t.equipmentNumberHint}
            </p>
            <FieldError id="equipment-number-error">
              {errors.registrationNumber?.message}
            </FieldError>
          </Field>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={isSubmitting || saved}>
              {isSubmitting ? auth.submitting : t.equipmentSave}
            </Button>
            <Button asChild variant="outline">
              <Link
                href={equipment ? `/equipment/${equipment.id}` : "/equipment"}
                prefetch={false}
              >
                {auth.cancelAction}
              </Link>
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
