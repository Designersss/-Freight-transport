"use client";

import {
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
} from "@freight/ui";
import { Link, useRouter } from "@freight/ui/navigation";
import { useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { requestFleet } from "../../lib/fleet-request";
import { CategoryPicker } from "./category-picker";

type Equipment = z.infer<typeof fleetEquipmentReadOutput>["equipment"];
type Values = {
  categoryId: string;
  brand: string;
  model: string;
  registrationNumber: string;
};
const savedOutput = z.strictObject({ outcome: z.literal("saved") });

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
      registrationNumber: values.registrationNumber.trim(),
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
                aria-describedby={
                  errors.brand ? "equipment-brand-error" : undefined
                }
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
                aria-describedby={
                  errors.model ? "equipment-model-error" : undefined
                }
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
              required
              maxLength={40}
              disabled={isSubmitting || saved}
              aria-invalid={Boolean(errors.registrationNumber)}
              aria-describedby={
                errors.registrationNumber ? "equipment-number-error" : undefined
              }
              {...register("registrationNumber")}
            />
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
