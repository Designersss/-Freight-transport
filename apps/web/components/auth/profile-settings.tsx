"use client";

import { profileSettingsInput, publicProfile } from "@freight/auth/contracts";
import { type AuthFeedback, type Locale, messages } from "@freight/i18n";
import { Alert, AlertDescription, Button, Separator } from "@freight/ui";
import { dateDraftIso } from "@freight/ui/lib/date-input";
import { useRouter } from "@freight/ui/navigation";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import {
  PersonalFields,
  type Profile,
  type ProfileValues,
} from "./profile-fields";
import { TimeZonePicker } from "./time-zone-picker";

function formValues(profile: Profile): ProfileValues {
  return {
    ...profile,
    companyName: "",
    regionIds: [],
    birthDate: profile.birthDate,
  };
}

export function ProfileSettings({
  locale,
  profile,
  onSaved,
  mode = "personal",
}: {
  locale: Locale;
  profile: Profile;
  onSaved: (profile: Profile) => void;
  mode?: "personal" | "preferences";
}) {
  const t = messages[locale].auth;
  const router = useRouter();
  const operation = useRef<AbortController | null>(null);
  const [failure, setFailure] = useState<AuthFeedback>("");
  const [saved, setSaved] = useState(false);
  const form = useForm<ProfileValues>({
    defaultValues: formValues(profile),
  });
  const {
    handleSubmit,
    setError,
    clearErrors,
    reset,
    formState: { isDirty, isSubmitting },
  } = form;

  useEffect(() => () => operation.current?.abort(), []);

  async function submit(values: ProfileValues) {
    if (operation.current) return;
    clearErrors();
    setFailure("");
    setSaved(false);
    const parsed = profileSettingsInput.safeParse({
      firstName: values.firstName,
      lastName: values.lastName,
      birthDate: dateDraftIso(values.birthDate),
      ...(values.timeZone !== profile.timeZone
        ? { timeZone: values.timeZone }
        : {}),
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === "firstName" || key === "lastName")
          setError(key, { message: "invalidName" }, { shouldFocus: true });
        else if (key === "birthDate")
          setError(key, { message: "invalidBirthDate" }, { shouldFocus: true });
        else if (key === "timeZone")
          setError(key, { message: "invalidTimeZone" }, { shouldFocus: true });
      }
      return;
    }
    const controller = new AbortController();
    operation.current = controller;
    try {
      const response = await fetch("/api/auth/profile/settings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
        body: JSON.stringify(parsed.data),
      });
      if (controller.signal.aborted) return;
      if (response.status === 401) {
        router.replace("/login", { locale });
        return;
      }
      if (!response.ok) {
        setFailure(
          response.status === 403
            ? "profileDenied"
            : response.status === 429
              ? "limited"
              : response.status >= 500
                ? "unavailable"
                : "error",
        );
        return;
      }
      const updated = publicProfile.parse(await response.json());
      if (controller.signal.aborted) return;
      onSaved(updated);
      reset(formValues(updated));
      setSaved(true);
    } catch {
      if (!controller.signal.aborted) setFailure("unavailable");
    } finally {
      if (operation.current === controller) operation.current = null;
    }
  }

  return (
    <section
      aria-labelledby="personal-settings-title"
      className="flex flex-col gap-3"
    >
      <Separator />
      <h2 id="personal-settings-title" className="font-semibold">
        {mode === "preferences" ? t.timeZone : t.personalTitle}
      </h2>
      <form
        noValidate
        onSubmit={handleSubmit(submit)}
        className="flex flex-col gap-3"
      >
        {mode === "personal" ? (
          <PersonalFields form={form} locale={locale} disabled={isSubmitting} />
        ) : (
          <Controller
            control={form.control}
            name="timeZone"
            render={({ field }) => (
              <TimeZonePicker
                locale={locale}
                value={field.value ?? profile.timeZone}
                onChange={(value) => {
                  field.onChange(value);
                  clearErrors("timeZone");
                }}
                onBlur={field.onBlur}
                inputRef={field.ref}
                disabled={isSubmitting}
                error={form.formState.errors.timeZone?.message}
              />
            )}
          />
        )}
        {failure && (
          <Alert variant="destructive">
            <AlertDescription>{t[failure]}</AlertDescription>
          </Alert>
        )}
        {saved && <p role="status">{t.personalSaved}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!isDirty || isSubmitting}>
            {isSubmitting ? t.submitting : t.personalSave}
          </Button>
          <Button
            variant="outline"
            disabled={!isDirty || isSubmitting}
            onClick={() => {
              reset(formValues(profile));
              setFailure("");
              setSaved(false);
            }}
          >
            {t.cancelAction}
          </Button>
        </div>
      </form>
    </section>
  );
}
