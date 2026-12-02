"use client";

import { readAccountLocale } from "@freight/auth/browser-locale";
import {
  authBodies,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from "@freight/auth/contracts";
import {
  type AuthFeedback,
  getAuthMessage,
  type Locale,
  messages,
} from "@freight/i18n";
import { writeLocaleCookie } from "@freight/i18n/routing";
import {
  Alert,
  AlertDescription,
  Button,
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  Input,
  PasswordInput,
} from "@freight/ui";
import { Link, useRouter } from "@freight/ui/navigation";
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { PwaLaunch } from "../pwa-launch";
import { AuthPanel } from "./auth-panel";
import { TelegramButton } from "./telegram-button";

export type AuthMode = "login" | "forgot" | "reset";
type Values = {
  email: string;
  password: string;
  newPassword: string;
};
const endpoints = {
  login: "/sign-in/email",
  forgot: "/request-password-reset",
  reset: "/reset-password",
} as const;

export function AuthForm({
  mode,
  locale,
  token = "",
  invalid = false,
  completed = false,
  telegramError = false,
}: {
  mode: AuthMode;
  locale: Locale;
  token?: string;
  invalid?: boolean;
  completed?: false | "registration" | "reset";
  telegramError?: boolean;
}) {
  const t = messages[locale].auth;
  const router = useRouter();
  const [notice, setNotice] = useState<AuthFeedback>("");
  const [resetCode, setResetCode] = useState("");
  const [telegramPending, setTelegramPending] = useState(false);
  const [entering, setEntering] = useState(false);
  const inFlight = useRef(false);
  const [failure, setFailure] = useState<AuthFeedback>("");
  const {
    register,
    handleSubmit,
    setError,
    resetField,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    defaultValues: { email: "", password: "", newPassword: "" },
  });
  const title = {
    login: t.loginTitle,
    forgot: t.forgotTitle,
    reset: t.resetTitle,
  }[mode];
  const description = {
    login: t.loginDescription,
    forgot: t.forgotDescription,
    reset: t.resetDescription,
  }[mode];
  const action = {
    login: t.loginAction,
    forgot: t.send,
    reset: t.resetAction,
  }[mode];
  const unavailable = mode === "reset" && invalid;
  const manualReset = mode === "reset" && !token && !invalid;
  const fields: Array<{
    name: keyof Values;
    label: string;
    type: string;
    autoComplete: string;
  }> = [];
  if (mode !== "reset")
    fields.push({
      name: "email",
      label: t.email,
      type: "email",
      autoComplete: "email",
    });
  if (mode === "login")
    fields.push({
      name: "password",
      label: t.password,
      type: "password",
      autoComplete: "current-password",
    });
  if (mode === "reset")
    fields.push({
      name: "newPassword",
      label: t.newPassword,
      type: "password",
      autoComplete: "new-password",
    });

  async function submit(values: Values) {
    if (inFlight.current || telegramPending || entering) return;
    setFailure("");
    setNotice("");
    if (manualReset && !/^[A-Za-z0-9]{24}$/.test(resetCode.trim())) {
      setFailure("invalidLink");
      return;
    }
    const payload = {
      login: { email: values.email, password: values.password },
      forgot: { email: values.email, locale },
      reset: {
        token: manualReset ? resetCode.trim() : token,
        newPassword: values.newPassword,
      },
    }[mode];
    const parsed = authBodies[endpoints[mode]].safeParse(payload);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === "email" || key === "password" || key === "newPassword") {
          setError(
            key,
            {
              message: key === "email" ? "invalidEmail" : "invalidPassword",
            },
            { shouldFocus: true },
          );
        } else setFailure("invalidLink");
      }
      return;
    }
    inFlight.current = true;
    try {
      const result = await fetch(`/api/auth${endpoints[mode]}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
        credentials: "same-origin",
        redirect: "error",
      });
      const data: unknown = await result.json().catch(() => null);
      const code =
        data && typeof data === "object" && "code" in data
          ? data.code
          : undefined;
      if (!result.ok) {
        setFailure(
          result.status === 429
            ? "limited"
            : code === "INVALID_CREDENTIALS"
              ? "invalidCredentials"
              : result.status >= 500
                ? "unavailable"
                : "error",
        );
        return;
      }
      if (
        !data ||
        typeof data !== "object" ||
        !("success" in data) ||
        data.success !== true
      ) {
        setFailure("error");
        return;
      }
      if (mode === "login") {
        setEntering(true);
        const preferred = await readAccountLocale();
        if (preferred) writeLocaleCookie(preferred);
        window.location.replace("/dashboard");
        return;
      }
      if (mode === "reset") {
        router.replace(
          { pathname: "/login", query: { reset: "done" } },
          { locale },
        );
        return;
      }
      setNotice("resetSent");
    } catch {
      setEntering(false);
      setFailure("unavailable");
    } finally {
      if (mode === "login") resetField("password");
      if (mode === "reset") resetField("newPassword");
      inFlight.current = false;
    }
  }

  return (
    <AuthPanel title={title} description={description}>
      {entering && <PwaLaunch locale={locale} />}
      {telegramError && mode === "login" && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{t.telegramError}</AlertDescription>
        </Alert>
      )}
      {completed && mode === "login" && (
        <p role="status" className="mb-4 text-primary">
          {completed === "reset" ? t.resetDone : t.verifiedDone}
        </p>
      )}
      {unavailable ? (
        <p role="alert" className="text-destructive">
          {t.invalidLink}
        </p>
      ) : (
        <form
          noValidate
          onSubmit={handleSubmit(submit)}
          className="flex flex-col gap-5"
        >
          <FieldGroup className="gap-4">
            {manualReset && (
              <Field>
                <FieldLabel htmlFor="reset-code">{t.proofCode}</FieldLabel>
                <Input
                  id="reset-code"
                  type="password"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={24}
                  value={resetCode}
                  disabled={isSubmitting}
                  onChange={(event) => setResetCode(event.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  {t.emailPasteHint}
                </p>
              </Field>
            )}
            {fields.map((field) => (
              <Field
                key={field.name}
                data-invalid={Boolean(errors[field.name])}
              >
                <div className="flex items-center justify-between gap-2">
                  <FieldLabel htmlFor={field.name}>{field.label}</FieldLabel>
                  {mode === "login" && field.name === "password" && (
                    <Link
                      className="text-sm text-primary hover:underline"
                      href="/forgot-password"
                    >
                      {t.forgot}
                    </Link>
                  )}
                </div>
                {field.type === "password" ? (
                  <PasswordInput
                    id={field.name}
                    autoComplete={field.autoComplete}
                    maxLength={PASSWORD_MAX_LENGTH}
                    minLength={PASSWORD_MIN_LENGTH}
                    aria-invalid={Boolean(errors[field.name])}
                    aria-describedby={
                      errors[field.name] ? `${field.name}-error` : undefined
                    }
                    disabled={isSubmitting || telegramPending || entering}
                    showLabel={t.showPassword}
                    hideLabel={t.hidePassword}
                    {...register(field.name)}
                  />
                ) : (
                  <Input
                    id={field.name}
                    type={field.type}
                    autoComplete={field.autoComplete}
                    maxLength={
                      field.type === "password" ? PASSWORD_MAX_LENGTH : 254
                    }
                    minLength={
                      field.type === "password"
                        ? PASSWORD_MIN_LENGTH
                        : undefined
                    }
                    aria-invalid={Boolean(errors[field.name])}
                    aria-describedby={
                      errors[field.name] ? `${field.name}-error` : undefined
                    }
                    disabled={isSubmitting || telegramPending || entering}
                    {...register(field.name)}
                  />
                )}
                <FieldError id={`${field.name}-error`}>
                  {getAuthMessage(locale, errors[field.name]?.message)}
                </FieldError>
                {mode === "reset" && field.type === "password" && (
                  <p className="text-xs text-muted-foreground">
                    {t.passwordHint}
                  </p>
                )}
              </Field>
            ))}
          </FieldGroup>
          {failure && (
            <Alert variant="destructive">
              <AlertDescription>{t[failure]}</AlertDescription>
            </Alert>
          )}
          {notice && (
            <p
              role="status"
              className="rounded-lg border border-border bg-muted p-3"
            >
              {t[notice]}
            </p>
          )}
          {mode === "forgot" && notice === "resetSent" && (
            <Link
              className="text-center font-semibold text-primary hover:underline"
              href="/reset-password"
            >
              {t.resetEnterCode}
            </Link>
          )}
          <Button
            type="submit"
            size="lg"
            className="w-full"
            disabled={isSubmitting || telegramPending || entering}
          >
            {isSubmitting ? t.submitting : action}
          </Button>
        </form>
      )}
      {mode === "login" && (
        <TelegramButton
          locale={locale}
          intent="login"
          disabled={isSubmitting || entering}
          onPendingChange={setTelegramPending}
        />
      )}
      <div className="mt-5 flex flex-col gap-2 text-center text-muted-foreground">
        {mode === "login" ? (
          <p>
            {t.noAccount}{" "}
            <Link
              className="font-semibold text-primary hover:underline"
              href="/signup"
            >
              {t.signup}
            </Link>
          </p>
        ) : (
          <Link
            className="font-semibold text-primary hover:underline"
            href="/login"
          >
            {t.backLogin}
          </Link>
        )}
        {(unavailable || manualReset) && (
          <Link
            className="text-primary hover:underline"
            href="/forgot-password"
          >
            {t.forgotTitle}
          </Link>
        )}
      </div>
    </AuthPanel>
  );
}
