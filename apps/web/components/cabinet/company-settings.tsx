"use client";

import { companySettingsInput, ownedCompany } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Field,
  FieldError,
  FieldLabel,
  Input,
} from "@freight/ui";
import { useRouter } from "@freight/ui/navigation";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { RegionPicker } from "../auth/region-field";

type Company = z.infer<typeof ownedCompany>;
type Values = z.input<typeof companySettingsInput>;
const errorResponse = z.object({ code: z.string() });

function values(company: Company): Values {
  return {
    name: company.name,
    regionIds: company.regions.map((region) => region.id),
  };
}

export function CompanySettings({
  locale,
  company,
}: {
  locale: Locale;
  company: Company;
}) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const router = useRouter();
  const [current, setCurrent] = useState(company);
  const [blockedOnSave, setBlockedOnSave] = useState(false);
  const blocked = blockedOnSave || company.status === "BLOCKED";
  const [failure, setFailure] = useState<
    "failed" | "denied" | "limited" | "missing" | ""
  >("");
  const [saved, setSaved] = useState(false);
  const [regionRevision, setRegionRevision] = useState(0);
  const operation = useRef<AbortController | null>(null);
  const form = useForm<Values>({ defaultValues: values(company) });
  const {
    register,
    handleSubmit,
    reset,
    clearErrors,
    setError,
    formState: { isDirty, isSubmitting, errors },
  } = form;
  const disabled = blocked || isSubmitting;
  useEffect(() => () => operation.current?.abort(), []);

  async function submit(input: Values) {
    if (operation.current || blocked) return;
    clearErrors();
    setFailure("");
    setSaved(false);
    const parsed = companySettingsInput.safeParse(input);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === "name")
          setError("name", { message: "invalid" }, { shouldFocus: true });
        if (issue.path[0] === "regionIds")
          setError(
            "regionIds",
            { message: "invalidRegions" },
            { shouldFocus: true },
          );
      }
      return;
    }
    const controller = new AbortController();
    operation.current = controller;
    try {
      const response = await fetch("/api/auth/company", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(25000),
        ]),
        body: JSON.stringify(parsed.data),
      });
      if (controller.signal.aborted) return;
      if (response.status === 401) {
        router.replace("/login", { locale });
        return;
      }
      const raw: unknown = await response.json().catch(() => null);
      if (controller.signal.aborted) return;
      if (!response.ok) {
        const error = errorResponse.safeParse(raw);
        if (error.success && error.data.code === "COMPANY_BLOCKED") {
          setBlockedOnSave(true);
          router.refresh();
        } else if (error.success && error.data.code === "INVALID_REGIONS") {
          setRegionRevision((value) => value + 1);
          setError(
            "regionIds",
            { message: "invalidRegions" },
            { shouldFocus: true },
          );
        } else {
          if (response.status === 403 || response.status === 404)
            router.refresh();
          setFailure(
            response.status === 403
              ? "denied"
              : response.status === 404
                ? "missing"
                : response.status === 429
                  ? "limited"
                  : "failed",
          );
        }
        return;
      }
      const updated = ownedCompany.parse(raw);
      setCurrent(updated);
      setBlockedOnSave(updated.status === "BLOCKED");
      reset(values(updated));
      setSaved(true);
      router.refresh();
    } catch {
      if (!controller.signal.aborted) setFailure("failed");
    } finally {
      if (operation.current === controller) operation.current = null;
    }
  }

  return (
    <Card className="max-w-2xl">
      <CardHeader className="border-border border-b pb-4">
        <h2 className="font-semibold text-lg">{t.companyDetails}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground text-xs">
            {t.companyStatus}
          </span>
          <Badge variant={blocked ? "destructive" : "secondary"}>
            {blocked ? t.companyBlocked : t.companyActive}
          </Badge>
        </div>
      </CardHeader>
      <CardContent>
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={handleSubmit(submit)}
        >
          {blocked && (
            <Alert variant="destructive">
              <AlertDescription>{t.companyBlockedHint}</AlertDescription>
            </Alert>
          )}
          <Field data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="companyName">{auth.companyName}</FieldLabel>
            <Input
              id="companyName"
              autoComplete="organization"
              maxLength={200}
              required
              disabled={disabled}
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? "company-name-error" : undefined}
              {...register("name")}
            />
            <FieldError id="company-name-error">
              {errors.name ? t.companyInvalidName : undefined}
            </FieldError>
          </Field>
          {blocked ? (
            <div className="flex flex-col gap-2">
              <p className="font-medium">{auth.companyRegions}</p>
              <ul className="flex flex-wrap gap-2">
                {current.regions.map((region) => (
                  <li key={region.id}>
                    <Badge variant="outline" className="whitespace-normal">
                      {region.name}
                      {!region.active && ` — ${t.companyInactiveRegion}`}
                    </Badge>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <Controller
              control={form.control}
              name="regionIds"
              render={({ field }) => (
                <RegionPicker
                  key={regionRevision}
                  locale={locale}
                  disabled={disabled}
                  access={{ type: "session" }}
                  value={field.value}
                  selectedItems={current.regions}
                  onChange={(value) => {
                    field.onChange(value);
                    clearErrors("regionIds");
                    setSaved(false);
                  }}
                  onBlur={field.onBlur}
                  inputRef={field.ref}
                  error={errors.regionIds?.message}
                />
              )}
            />
          )}
          {failure && (
            <Alert variant="destructive">
              <AlertDescription>
                {failure === "denied"
                  ? t.companyDenied
                  : failure === "missing"
                    ? t.companyMissing
                    : failure === "limited"
                      ? auth.limited
                      : t.companySaveFailed}
              </AlertDescription>
            </Alert>
          )}
          {saved && !isDirty && <p role="status">{t.companySaved}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={disabled || !isDirty}>
              {isSubmitting ? auth.submitting : t.companySave}
            </Button>
            <Button
              variant="outline"
              disabled={disabled || !isDirty}
              onClick={() => {
                reset(values(current));
                setFailure("");
                setSaved(false);
              }}
            >
              {auth.cancelAction}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
