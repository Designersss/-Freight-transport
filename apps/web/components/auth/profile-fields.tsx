"use client";

import { profileInput, type publicProfile } from "@freight/auth/contracts";
import { getAuthMessage, type Locale, messages } from "@freight/i18n";
import {
  DatePicker,
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  Input,
} from "@freight/ui";
import {
  type DateDraft,
  dateDraftFromInput,
  dateDraftIso,
  dateDraftLocale,
  dateDraftText,
} from "@freight/ui/lib/date-input";
import { Controller, type UseFormReturn, useWatch } from "react-hook-form";
import type { z } from "zod";
import { type RegionAccess, RegionField } from "./region-field";

export type Profile = z.infer<typeof publicProfile>;
export type ProfileValues = {
  firstName: string;
  lastName: string;
  role: Profile["role"] | "";
  birthDate: DateDraft;
  timeZone?: string;
  companyName: string;
  regionIds: string[];
};

export const roles = ["COMPANY_OWNER", "DISPATCHER", "DRIVER"] as const;
export const emptyProfile: ProfileValues = {
  firstName: "",
  lastName: "",
  role: "",
  birthDate: "",
  companyName: "",
  regionIds: [],
};

export function validateProfile(
  values: ProfileValues,
  form: UseFormReturn<ProfileValues>,
) {
  const { setError, clearErrors } = form;
  clearErrors();
  const parsed = profileInput.safeParse({
    firstName: values.firstName,
    lastName: values.lastName,
    role: values.role,
    birthDate: dateDraftIso(values.birthDate),
    ...(values.role === "COMPANY_OWNER"
      ? { companyName: values.companyName, regionIds: values.regionIds }
      : {}),
  });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if (key === "firstName" || key === "lastName") {
        setError(key, { message: "invalidName" }, { shouldFocus: true });
      } else if (key === "birthDate") {
        setError(key, { message: "invalidBirthDate" }, { shouldFocus: true });
      } else if (key === "companyName") {
        setError(key, { message: "invalidName" }, { shouldFocus: true });
      } else if (key === "regionIds") {
        setError(key, { message: "invalidRegions" }, { shouldFocus: true });
      } else if (key === "role") {
        setError(key, { message: "invalidRole" });
      } else {
        form.setError("root", { message: "error" });
      }
    }
    return null;
  }
  return parsed.data;
}

type ProfileFieldsProps = {
  form: UseFormReturn<ProfileValues>;
  locale: Locale;
  disabled: boolean;
};

export function ProfileFields(
  props: ProfileFieldsProps & { regionAccess: RegionAccess },
) {
  const { form, locale, disabled } = props;
  const t = messages[locale].auth;
  const role = useWatch({ control: form.control, name: "role" });
  const {
    register,
    formState: { errors },
  } = form;
  return (
    <FieldGroup className="gap-4">
      <PersonalFields {...props} />
      {role === "COMPANY_OWNER" && (
        <FieldGroup className="gap-4">
          <Field data-invalid={Boolean(errors.companyName)}>
            <FieldLabel htmlFor="companyName">{t.companyName}</FieldLabel>
            <Input
              id="companyName"
              autoComplete="organization"
              maxLength={200}
              required
              aria-invalid={Boolean(errors.companyName)}
              aria-describedby={
                errors.companyName ? "company-name-error" : undefined
              }
              disabled={disabled}
              {...register("companyName")}
            />
            <FieldError id="company-name-error">
              {getAuthMessage(locale, errors.companyName?.message)}
            </FieldError>
          </Field>
          <RegionField
            form={form}
            locale={locale}
            disabled={disabled}
            access={props.regionAccess}
          />
        </FieldGroup>
      )}
    </FieldGroup>
  );
}

export function PersonalFields({ form, locale, disabled }: ProfileFieldsProps) {
  const t = messages[locale].auth;
  const {
    control,
    register,
    formState: { errors },
  } = form;
  return (
    <FieldGroup className="gap-4">
      {(["firstName", "lastName"] as const).map((name) => (
        <Field key={name} data-invalid={Boolean(errors[name])}>
          <FieldLabel htmlFor={name}>{t[name]}</FieldLabel>
          <Input
            id={name}
            autoComplete={name === "firstName" ? "given-name" : "family-name"}
            maxLength={200}
            required
            aria-invalid={Boolean(errors[name])}
            aria-describedby={errors[name] ? `${name}-error` : undefined}
            disabled={disabled}
            {...register(name)}
          />
          <FieldError id={`${name}-error`}>
            {getAuthMessage(locale, errors[name]?.message)}
          </FieldError>
        </Field>
      ))}
      <Field data-invalid={Boolean(errors.birthDate)}>
        <FieldLabel htmlFor="birthDate">{t.birthDate}</FieldLabel>
        <Controller
          control={control}
          name="birthDate"
          render={({ field }) => (
            <DatePicker
              {...field}
              id="birthDate"
              locale={locale}
              inputLocale={dateDraftLocale(field.value, locale)}
              value={dateDraftText(field.value, locale)}
              onChange={(value) =>
                field.onChange(
                  dateDraftFromInput(
                    value,
                    dateDraftLocale(field.value, locale),
                  ),
                )
              }
              autoComplete="bday"
              min="0001-01-01"
              max={new Date().toISOString().slice(0, 10)}
              required
              aria-invalid={Boolean(errors.birthDate)}
              aria-describedby={
                errors.birthDate ? "birth-date-error" : undefined
              }
              disabled={disabled}
            />
          )}
        />
        <FieldError id="birth-date-error">
          {getAuthMessage(locale, errors.birthDate?.message)}
        </FieldError>
      </Field>
    </FieldGroup>
  );
}
