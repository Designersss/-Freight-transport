"use client";

import {
  authBodies,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  registrationEmailAddress,
  registrationEmailComplete,
  registrationEmailCompletionResponse,
  registrationEmailRead,
  registrationEmailStart,
  usernameInput,
} from "@freight/auth/contracts";
import {
  type AuthFeedback,
  getAuthMessage,
  type Locale,
  messages,
} from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Button,
  Field,
  FieldError,
  FieldLabel,
  Input,
  PasswordInput,
  RoleOption,
} from "@freight/ui";
import { Link, useRouter } from "@freight/ui/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { rememberTelegramDraftId } from "../../lib/telegram-browser";
import { AuthPanel } from "./auth-panel";
import {
  emptyProfile,
  ProfileFields,
  type ProfileValues,
  roles,
  validateProfile,
} from "./profile-fields";
import { ProofCodeForm } from "./proof-code-form";

import {
  type EmailStep,
  isProfileStep,
  profileSteps,
  signupPaths,
} from "./signup-routes";
import { SignupPending, SignupScreenProvider } from "./signup-screen";
import { TelegramButton } from "./telegram-button";
import { useProofFragment } from "./use-proof-fragment";
import { useUsernameAvailability } from "./use-username-availability";
import { UsernameAvailability } from "./username-availability";
import { UsernameInput } from "./username-input";

type Credentials = { email: string; password: string };
type UsernameValues = { username: string };
const registrationOrder: EmailStep[] = [
  "email",
  "waiting",
  "confirmation",
  ...profileSteps,
];
const suggestionResponse = z.object({ username: usernameInput });
const successResponse = z.object({ success: z.literal(true) });
const errorResponse = z.object({ code: z.string() });

function post(path: string, data: unknown, signal?: AbortSignal) {
  return fetch(`/api/auth/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    body: JSON.stringify(data),
    ...(signal ? { signal } : {}),
  });
}

type EmailVerification =
  | { email: string }
  | {
      failure:
        | "invalidLink"
        | "registrationExisting"
        | "limited"
        | "unavailable";
    };

async function verifyEmailProof(token: string): Promise<EmailVerification> {
  try {
    const response = await post("registration/email/read", { token });
    if (response.status === 400) return { failure: "invalidLink" };
    if (response.status === 409) return { failure: "registrationExisting" };
    if (!response.ok)
      return { failure: response.status === 429 ? "limited" : "unavailable" };
    return registrationEmailAddress.parse(await response.json());
  } catch {
    return { failure: "unavailable" };
  }
}

export function SignupWizard({
  locale,
  step,
  children,
}: {
  locale: Locale;
  step: EmailStep;
  children: ReactNode;
}) {
  const t = messages[locale].auth;
  const router = useRouter();
  const confirmEntry = step === "confirmation";
  const captureFragment = useProofFragment(confirmEntry);
  const [direction, setDirection] = useState<"forward" | "backward">("forward");
  const [telegramPending, setTelegramPending] = useState(false);
  const [verificationFinished, setVerificationFinished] = useState(false);
  const confirmationBusy = confirmEntry && !verificationFinished;
  const [verificationAttempt, setVerificationAttempt] = useState(0);
  const [manualChecking, setManualChecking] = useState(false);
  const verificationWork = useRef<{
    attempt: number;
    result: Promise<EmailVerification>;
  } | null>(null);
  const proof = useRef("");
  const confirmed = useRef(false);
  const profileValidated = useRef(false);
  const steps = profileSteps;
  const [failure, setFailure] = useState<AuthFeedback>("");
  const heading = useRef<HTMLHeadingElement>(null);
  const inFlight = useRef(false);
  const manuallyEdited = useRef(false);
  const credentials = useForm<Credentials>({
    defaultValues: { email: "", password: "" },
    shouldUnregister: false,
  });
  const profile = useForm<ProfileValues>({
    defaultValues: emptyProfile,
    shouldUnregister: false,
  });
  const names = useForm<UsernameValues>({
    defaultValues: { username: "" },
    shouldUnregister: false,
  });
  const username = useWatch({ control: names.control, name: "username" });
  const usernameError = getAuthMessage(
    locale,
    names.formState.errors.username?.message,
  );
  const busy =
    credentials.formState.isSubmitting ||
    profile.formState.isSubmitting ||
    names.formState.isSubmitting ||
    telegramPending ||
    confirmationBusy ||
    manualChecking;
  const { status, setAvailability } = useUsernameAvailability(
    username,
    step === "username" && !busy && !usernameError,
  );
  const stepIndex = isProfileStep(step) ? steps.indexOf(step) + 1 : 0;
  const title = {
    email: t.signupTitle,
    waiting: t.verificationTitle,
    confirmation: confirmationBusy
      ? t.registrationChecking
      : t.verificationTitle,
    role: t.roleTitle,
    profile: t.signupProfileTitle,
    username: t.usernameTitle,
  }[step];
  const description = {
    email: t.signupDescription,
    waiting: t.registrationEmailSent,
    confirmation: undefined,
    role: t.roleDescription,
    profile: t.signupProfileDescription,
    username: t.usernameDescription,
  }[step];

  useEffect(() => {
    if (!confirmEntry) {
      verificationWork.current = null;
      setVerificationFinished(false);
      return;
    }
    if (!confirmationBusy) return;
    let active = true;
    if (verificationWork.current?.attempt !== verificationAttempt) {
      const hash = captureFragment();
      if (hash !== null) {
        const parsed = registrationEmailRead.safeParse({
          token: /^#token=[A-Za-z0-9_-]{43}$/.test(hash) ? hash.slice(7) : null,
        });
        // Each entry verifies its own link, never the previous account proof.
        proof.current = parsed.success ? parsed.data.token : "";
        confirmed.current = false;
        profileValidated.current = false;
        profile.reset(emptyProfile);
        names.reset({ username: "" });
        manuallyEdited.current = false;
        setAvailability(null);
        credentials.resetField("password");
        setFailure("");
      }
      verificationWork.current = {
        attempt: verificationAttempt,
        result: proof.current
          ? verifyEmailProof(proof.current)
          : Promise.resolve({ failure: "invalidLink" }),
      };
    }
    void verificationWork.current.result.then((result) => {
      if (!active) return;
      setVerificationFinished(true);
      if ("email" in result) {
        credentials.setValue("email", result.email);
        confirmed.current = true;
        rememberTelegramDraftId(null);
        setDirection("forward");
        router.replace(signupPaths.role, { locale });
      } else {
        if (
          result.failure === "invalidLink" ||
          result.failure === "registrationExisting"
        )
          proof.current = "";
        setFailure(result.failure);
      }
    });
    return () => {
      active = false;
    };
  }, [
    captureFragment,
    confirmationBusy,
    confirmEntry,
    credentials,
    locale,
    names,
    profile,
    router,
    setAvailability,
    verificationAttempt,
  ]);

  useEffect(() => {
    if (!confirmEntry) return;
    // A second mail link in the same tab must start an independent flow.
    function reopenProof() {
      if (window.location.hash.startsWith("#token=")) window.location.reload();
    }
    window.addEventListener("hashchange", reopenProof);
    return () => window.removeEventListener("hashchange", reopenProof);
  }, [confirmEntry]);

  useEffect(() => {
    const element = heading.current;
    if (element?.textContent === title) element.focus();
  }, [title]);

  const missingStep: EmailStep | null =
    step === "waiting" && !credentials.getValues("email")
      ? "email"
      : isProfileStep(step) && !confirmed.current
        ? "email"
        : (step === "profile" || step === "username") &&
            !profile.getValues("role")
          ? "role"
          : step === "username" && !profileValidated.current
            ? "profile"
            : null;
  useEffect(() => {
    if (missingStep) router.replace(signupPaths[missingStep], { locale });
  }, [missingStep, locale, router]);

  function go(next: EmailStep) {
    setFailure("");
    setDirection(
      registrationOrder.indexOf(next) < registrationOrder.indexOf(step)
        ? "backward"
        : "forward",
    );
    router.push(signupPaths[next], { locale });
  }

  function validateCredentials(values: Credentials) {
    credentials.clearErrors();
    const parsed = authBodies["/sign-in/email"].safeParse(values);
    if (parsed.success) return parsed.data;
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if (field === "email" || field === "password")
        credentials.setError(
          field,
          { message: field === "email" ? "invalidEmail" : "invalidPassword" },
          { shouldFocus: true },
        );
    }
    return null;
  }

  async function advanceEmail(values: Credentials) {
    if (inFlight.current || telegramPending) return;
    setFailure("");
    if (step === "email" && !validateCredentials(values)) return;
    credentials.clearErrors();
    const parsed = registrationEmailStart.safeParse(
      step === "email"
        ? { email: values.email, password: values.password }
        : { email: values.email, resend: true },
    );
    if (!parsed.success) {
      credentials.setError(
        "email",
        { message: "invalidEmail" },
        { shouldFocus: true },
      );
      return;
    }
    inFlight.current = true;
    try {
      const response = await post("registration/email/start", parsed.data);
      const data: unknown = await response.json().catch(() => null);
      if (!response.ok || !successResponse.safeParse(data).success) {
        if (response.status === 400 && step === "waiting") {
          restartEmail();
          setFailure("invalidLink");
          return;
        }
        setFailure(response.status === 429 ? "limited" : "unavailable");
        return;
      }
      proof.current = "";
      confirmed.current = false;
      profileValidated.current = false;
      verificationWork.current = null;
      setVerificationFinished(false);
      credentials.setValue("email", parsed.data.email);
      if (step === "email") {
        profile.reset(emptyProfile);
        names.reset({ username: "" });
        manuallyEdited.current = false;
        setAvailability(null);
      }
      // Do not carry a password across a new email proof or browser reload.
      credentials.resetField("password");
      go("waiting");
    } catch {
      setFailure("unavailable");
    } finally {
      inFlight.current = false;
    }
  }

  async function submitCode(code: string) {
    if (inFlight.current) return;
    const parsed = registrationEmailRead.safeParse({ token: code });
    if (!parsed.success) {
      setFailure("invalidLink");
      return;
    }
    inFlight.current = true;
    setManualChecking(true);
    setFailure("");
    try {
      const result = await verifyEmailProof(parsed.data.token);
      if ("failure" in result) {
        setFailure(result.failure);
        return;
      }
      proof.current = parsed.data.token;
      confirmed.current = true;
      profileValidated.current = false;
      profile.reset(emptyProfile);
      names.reset({ username: "" });
      manuallyEdited.current = false;
      setAvailability(null);
      credentials.setValue("email", result.email);
      credentials.resetField("password");
      rememberTelegramDraftId(null);
      setDirection("forward");
      router.replace(signupPaths.role, { locale });
    } finally {
      inFlight.current = false;
      setManualChecking(false);
    }
  }

  function retryVerification() {
    if (!proof.current || confirmationBusy) return;
    setFailure("");
    setVerificationFinished(false);
    setVerificationAttempt((attempt) => attempt + 1);
  }

  function restartEmail() {
    proof.current = "";
    confirmed.current = false;
    profileValidated.current = false;
    verificationWork.current = null;
    setVerificationFinished(false);
    credentials.reset({ email: credentials.getValues("email"), password: "" });
    profile.reset(emptyProfile);
    names.reset({ username: "" });
    manuallyEdited.current = false;
    setAvailability(null);
    go("email");
  }

  async function advanceProfile(values: ProfileValues) {
    if (inFlight.current) return;
    setFailure("");
    const parsed = validateProfile(values, profile);
    if (!parsed) return;
    profileValidated.current = true;
    if (manuallyEdited.current) {
      go("username");
      return;
    }
    inFlight.current = true;
    try {
      const response = await post("username", {
        action: "suggest",
        firstName: parsed.firstName,
        lastName: parsed.lastName,
      });
      if (!response.ok) {
        setFailure(response.status === 429 ? "limited" : "usernameUnavailable");
        return;
      }
      const result = suggestionResponse.parse(await response.json());
      names.setValue("username", result.username);
      names.clearErrors();
      setAvailability({ username: result.username, status: "available" });
      go("username");
    } catch {
      setFailure("usernameUnavailable");
    } finally {
      inFlight.current = false;
    }
  }

  async function submit(values: UsernameValues) {
    if (inFlight.current) return;
    setFailure("");
    names.clearErrors();
    const name = usernameInput.safeParse(values.username);
    if (!name.success) {
      names.setError(
        "username",
        { message: "usernameInvalid" },
        { shouldFocus: true },
      );
      return;
    }
    const details = validateProfile(profile.getValues(), profile);
    if (!details) {
      go("profile");
      return;
    }
    const registration = { profile: details, username: name.data };
    const payload = registrationEmailComplete.safeParse({
      token: confirmed.current ? proof.current : "",
      registration,
      locale,
    });
    if (!payload.success) {
      setFailure("error");
      return;
    }
    inFlight.current = true;
    try {
      const response = await post("registration/email/complete", payload.data);
      const data: unknown = await response.json().catch(() => null);
      const error = errorResponse.safeParse(data);
      if (
        response.status === 409 &&
        error.success &&
        error.data.code === "USERNAME_TAKEN"
      ) {
        setAvailability({ username: name.data, status: "taken" });
        names.setError(
          "username",
          { message: "usernameTaken" },
          { shouldFocus: true },
        );
        return;
      }
      if (
        response.status === 400 &&
        error.success &&
        error.data.code === "INVALID_REGIONS"
      ) {
        profileValidated.current = false;
        profile.setError("regionIds", { message: "invalidRegions" });
        go("profile");
        return;
      }
      const completion = registrationEmailCompletionResponse.safeParse(data);
      if (!response.ok || !completion.success) {
        if (response.status === 400 || response.status === 409) {
          restartEmail();
          setFailure(
            response.status === 409 ? "registrationExisting" : "invalidLink",
          );
          return;
        }
        setFailure(
          response.status === 429
            ? "limited"
            : response.status >= 500
              ? "unavailable"
              : "error",
        );
        return;
      }
      credentials.resetField("password");
      proof.current = "";
      confirmed.current = false;
      if (completion.data.signedIn) {
        window.location.replace("/dashboard");
        return;
      }
      router.replace(
        { pathname: "/login", query: { verified: "done" } },
        { locale },
      );
    } catch {
      setFailure("unavailable");
    } finally {
      inFlight.current = false;
    }
  }

  function back() {
    if (step === "username") go("profile");
    else if (step === "profile") go("role");
    else restartEmail();
  }

  const screen = missingStep ? (
    <SignupPending locale={locale} step={step} />
  ) : (
    <AuthPanel
      title={title}
      {...(description ? { description } : {})}
      headingRef={heading}
    >
      {stepIndex > 0 && (
        <div className="mb-5 flex flex-col gap-2">
          <p className="text-xs text-muted-foreground" role="status">
            {t.signupStep} {stepIndex} {t.signupOf} {steps.length}
          </p>
          <div
            className="h-1 overflow-hidden rounded-full bg-muted"
            aria-hidden="true"
          >
            <div
              className="movaro-signup-progress h-full rounded-full bg-primary"
              style={{ width: `${(stepIndex / steps.length) * 100}%` }}
            />
          </div>
        </div>
      )}
      <div key={step} className="movaro-signup-step" data-direction={direction}>
        {step === "email" && (
          <form
            noValidate
            className="flex flex-col gap-5"
            onSubmit={credentials.handleSubmit(advanceEmail)}
          >
            <Field data-invalid={Boolean(credentials.formState.errors.email)}>
              <FieldLabel htmlFor="email">{t.email}</FieldLabel>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                maxLength={254}
                required
                disabled={busy}
                aria-invalid={Boolean(credentials.formState.errors.email)}
                aria-describedby="email-error"
                {...credentials.register("email")}
              />
              <FieldError id="email-error">
                {getAuthMessage(
                  locale,
                  credentials.formState.errors.email?.message,
                )}
              </FieldError>
            </Field>
            <Field
              data-invalid={Boolean(credentials.formState.errors.password)}
            >
              <FieldLabel htmlFor="password">{t.password}</FieldLabel>
              <PasswordInput
                id="password"
                autoComplete="new-password"
                maxLength={PASSWORD_MAX_LENGTH}
                minLength={PASSWORD_MIN_LENGTH}
                required
                disabled={busy}
                aria-invalid={Boolean(credentials.formState.errors.password)}
                aria-describedby="password-error"
                showLabel={t.showPassword}
                hideLabel={t.hidePassword}
                {...credentials.register("password")}
              />
              <FieldError id="password-error">
                {getAuthMessage(
                  locale,
                  credentials.formState.errors.password?.message,
                )}
              </FieldError>
            </Field>
            <Button type="submit" size="lg" disabled={busy}>
              {busy ? t.submitting : t.continue}
            </Button>
          </form>
        )}
        {step === "email" && (
          <TelegramButton
            locale={locale}
            intent="register"
            disabled={credentials.formState.isSubmitting}
            onPendingChange={setTelegramPending}
          />
        )}
        {(step === "confirmation" || step === "waiting") && (
          <div className="flex flex-col gap-4">
            {confirmEntry ? (
              confirmationBusy ? (
                <p role="status" className="sr-only">
                  {t.registrationChecking}
                </p>
              ) : (
                proof.current && (
                  <Button size="lg" onClick={retryVerification}>
                    {t.registrationRetry}
                  </Button>
                )
              )
            ) : (
              <>
                <p role="status" className="break-all text-sm">
                  {credentials.getValues("email")}
                </p>
                <Button
                  size="lg"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void credentials.handleSubmit(advanceEmail)()}
                >
                  {busy ? t.submitting : t.resend}
                </Button>
                <ProofCodeForm
                  locale={locale}
                  hint={t.emailPasteHint}
                  disabled={busy}
                  onSubmit={submitCode}
                />
              </>
            )}
            {confirmEntry && !confirmationBusy && (
              <ProofCodeForm
                locale={locale}
                hint={t.emailPasteHint}
                disabled={busy}
                onSubmit={submitCode}
              />
            )}
          </div>
        )}
        {step === "role" && (
          <div className="flex flex-col gap-3">
            {roles.map((role) => (
              <RoleOption
                key={role}
                role={role}
                title={t.roles[role]}
                description={t.roleDescriptions[role]}
                disabled={busy}
                onSelect={() => {
                  profile.setValue("role", role);
                  profileValidated.current = false;
                  profile.clearErrors("role");
                  go("profile");
                }}
              />
            ))}
          </div>
        )}
        {step === "profile" && (
          <form
            noValidate
            className="flex flex-col gap-5"
            onSubmit={profile.handleSubmit(advanceProfile)}
          >
            <ProfileFields
              form={profile}
              locale={locale}
              disabled={busy}
              regionAccess={{ type: "email", token: proof.current }}
            />
            <Button type="submit" size="lg" disabled={busy}>
              {busy ? t.submitting : t.continue}
            </Button>
          </form>
        )}
        {step === "username" && (
          <form
            noValidate
            className="flex flex-col gap-5"
            onSubmit={names.handleSubmit(submit)}
          >
            <Field data-invalid={Boolean(usernameError)}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <FieldLabel htmlFor="username">{t.username}</FieldLabel>
                <UsernameAvailability
                  locale={locale}
                  status={status}
                  error={usernameError}
                />
              </div>
              <UsernameInput
                id="username"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={32}
                required
                disabled={busy}
                invalid={Boolean(usernameError)}
                {...names.register("username", {
                  onChange: () => {
                    manuallyEdited.current = true;
                    names.clearErrors("username");
                  },
                })}
              />
              <p id="username-hint" className="text-xs text-muted-foreground">
                {t.usernameHint}
              </p>
              <FieldError id="username-error">{usernameError}</FieldError>
            </Field>
            <Button type="submit" size="lg" disabled={busy}>
              {busy ? t.submitting : t.signupAction}
            </Button>
          </form>
        )}
      </div>
      {failure && (
        <Alert variant="destructive" className="mt-4">
          <AlertDescription>{t[failure]}</AlertDescription>
        </Alert>
      )}
      {step !== "email" && !confirmationBusy && (
        <Button
          className="mt-3 w-full"
          variant="ghost"
          disabled={busy}
          onClick={back}
        >
          {t.back}
        </Button>
      )}
      <div className="mt-5 text-center">
        <Link
          className="font-semibold text-primary hover:underline"
          href="/login"
        >
          {t.backLogin}
        </Link>
      </div>
    </AuthPanel>
  );
  return (
    <SignupScreenProvider screen={screen}>{children}</SignupScreenProvider>
  );
}
