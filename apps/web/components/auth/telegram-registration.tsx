"use client";

import {
  telegramRegistrationCompletionResponse,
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
  RoleOption,
} from "@freight/ui";
import { Link, useRouter } from "@freight/ui/navigation";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import {
  readTelegramDraftId,
  rememberTelegramDraftId,
  telegramBrowserRequest,
  telegramDraftResponse,
  type telegramDraftSchema,
  telegramDraftStateResponse,
} from "../../lib/telegram-browser";
import { AuthPanel } from "./auth-panel";
import {
  ProfileFields,
  type ProfileValues,
  roles,
  validateProfile,
} from "./profile-fields";
import {
  isProfileStep,
  type ProfileStep,
  profileSteps,
  type SignupStep,
  signupPaths,
  signupTitles,
} from "./signup-routes";
import { SignupPending, SignupScreenProvider } from "./signup-screen";
import { useUsernameAvailability } from "./use-username-availability";
import { UsernameAvailability } from "./username-availability";
import { UsernameInput } from "./username-input";

type Draft = z.infer<typeof telegramDraftSchema>;

function initialStep(draft: Draft): ProfileStep {
  if (!draft.role) return "role";
  if (
    !draft.firstName ||
    !draft.lastName ||
    !draft.birthDate ||
    (draft.role === "COMPANY_OWNER" &&
      (!draft.companyName || draft.regionIds.length === 0))
  )
    return "profile";
  return "username";
}

export function TelegramRegistration({
  locale,
  step,
  children,
}: {
  locale: Locale;
  step: SignupStep;
  children: ReactNode;
}) {
  const t = messages[locale].auth;
  const router = useRouter();
  const mayFindDraft = useRef(step === "telegram");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftFailure, setDraftFailure] = useState<AuthFeedback>("");
  const [state, setState] = useState<"loading" | "ready" | "error" | "created">(
    "loading",
  );

  const knownDraftId = useRef<string | null>(null);
  const mutating = useRef(false);
  const [busy, setBusy] = useState(false);
  const [direction, setDirection] = useState<"forward" | "backward">("forward");

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      if (mutating.current) return;
      const id = knownDraftId.current ?? readTelegramDraftId();
      if (!id && !mayFindDraft.current) {
        setState("ready");
        return;
      }
      const previous = id
        ? await telegramBrowserRequest(
            { action: "draft-state", draftId: id },
            telegramDraftStateResponse,
            signal,
          )
        : null;
      const result =
        previous?.draft || previous?.completed
          ? previous
          : {
              ...(await telegramBrowserRequest(
                { action: "draft-find" },
                telegramDraftResponse,
                signal,
              )),
              completed: false,
            };
      if (signal?.aborted || mutating.current) return;
      if (result.completed) {
        setDraft(null);
        setState("created");
        return;
      }
      const next = result.draft;
      if (next) {
        knownDraftId.current = next.id;
        rememberTelegramDraftId(next.id);
        setDraft((current) =>
          current?.id === next.id && current.revision === next.revision
            ? current
            : next,
        );
      } else {
        knownDraftId.current = null;
        rememberTelegramDraftId(null);
        setDraft(null);
      }
      setState("ready");
    } catch {
      if (!signal?.aborted && !mutating.current && !knownDraftId.current)
        setState("error");
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    if (state !== "ready" || !draft || busy) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      if (controller.signal.aborted) return;
      if (document.visibilityState === "visible") await load(controller.signal);
      if (!controller.signal.aborted)
        timer = setTimeout(() => void check(), 5000);
    }
    timer = setTimeout(() => void check(), 5000);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [state, draft, busy, load]);

  const requested = isProfileStep(step) ? step : null;
  const available = draft ? initialStep(draft) : null;
  const target: SignupStep | null =
    state === "loading" || state === "error"
      ? null
      : state === "created"
        ? step === "telegram"
          ? null
          : "telegram"
        : !draft
          ? requested
            ? "email"
            : null
          : draft.channel === "bot"
            ? step === "telegram"
              ? null
              : "telegram"
            : available &&
                (!requested ||
                  profileSteps.indexOf(requested) >
                    profileSteps.indexOf(available))
              ? available
              : null;
  useEffect(() => {
    if (target) router.replace(signupPaths[target], { locale });
  }, [target, locale, router]);

  const screen =
    target || state === "loading" ? (
      <SignupPending locale={locale} step={step} />
    ) : state === "ready" && draft ? (
      <TelegramDraftForm
        key={`${draft.id}:${draft.revision}`}
        locale={locale}
        step={requested ?? initialStep(draft)}
        direction={direction}
        onDirectionChange={setDirection}
        draft={draft}
        initialFailure={draftFailure}
        onBusyChange={(value) => {
          mutating.current = value;
          setBusy(value);
        }}
        onChanged={(next, failure = "") => {
          setDraft(next);
          setDraftFailure(failure);
          knownDraftId.current = next?.id ?? null;
          rememberTelegramDraftId(knownDraftId.current);
        }}
        onRefresh={() => void load()}
        onCreated={(signedIn) => {
          setDraft(null);
          if (signedIn) {
            setState("loading");
            rememberTelegramDraftId(null);
            window.location.replace("/dashboard");
            return;
          }
          setState("created");
        }}
      />
    ) : (
      <AuthPanel
        title={t[signupTitles[step]]}
        description={t.signupProfileDescription}
      >
        <div className="flex flex-col gap-3">
          <Alert variant={state === "created" ? "default" : "destructive"}>
            <AlertDescription>
              {state === "created"
                ? t.telegramBotRegistered
                : t.telegramBotReturnError}
            </AlertDescription>
          </Alert>
          {state === "error" && (
            <Button
              variant="outline"
              onClick={() => {
                setState("loading");
                void load();
              }}
            >
              {t.retry}
            </Button>
          )}
          <Button asChild size="lg">
            <Link href="/login">{t.telegramLogin}</Link>
          </Button>
        </div>
      </AuthPanel>
    );
  return (
    <SignupScreenProvider screen={screen}>{children}</SignupScreenProvider>
  );
}

function TelegramDraftForm({
  locale,
  step,
  direction,
  onDirectionChange,
  draft,
  initialFailure,
  onBusyChange,
  onChanged,
  onRefresh,
  onCreated,
}: {
  locale: Locale;
  step: ProfileStep;
  direction: "forward" | "backward";
  onDirectionChange: (direction: "forward" | "backward") => void;
  draft: Draft;
  initialFailure: AuthFeedback;
  onBusyChange: (busy: boolean) => void;
  onChanged: (draft: Draft | null, failure?: AuthFeedback) => void;
  onRefresh: () => void;
  onCreated: (signedIn: boolean) => void;
}) {
  const t = messages[locale].auth;
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(initialFailure);
  const heading = useRef<HTMLHeadingElement>(null);
  const inFlight = useRef(false);
  const profile = useForm<ProfileValues>({
    defaultValues: {
      role: draft.role ?? "",
      firstName: draft.firstName ?? "",
      lastName: draft.lastName ?? "",
      birthDate: draft.birthDate ?? "",
      companyName: draft.companyName ?? "",
      regionIds: draft.regionIds,
    },
  });
  const names = useForm<{ username: string }>({
    defaultValues: { username: draft.username ?? "" },
  });
  const manuallyEdited = useRef(false);
  const username = useWatch({ control: names.control, name: "username" });
  const usernameError = getAuthMessage(
    locale,
    names.formState.errors.username?.message,
  );
  const { status } = useUsernameAvailability(
    username,
    step === "username" && draft.channel === "web" && !busy && !usernameError,
  );

  const title =
    step === "role"
      ? t.roleTitle
      : step === "profile"
        ? t.signupProfileTitle
        : t.usernameTitle;
  const description =
    step === "role"
      ? t.roleDescription
      : step === "profile"
        ? t.signupProfileDescription
        : t.usernameDescription;
  const stepIndex = step === "role" ? 1 : step === "profile" ? 2 : 3;

  useEffect(() => {
    const element = heading.current;
    if (element?.textContent === title) element.focus();
  }, [title]);

  useEffect(() => {
    if (step !== "username" || draft.channel !== "web" || draft.username)
      return;
    const controller = new AbortController();
    void telegramBrowserRequest(
      { action: "draft-suggest-username", draftId: draft.id },
      z.strictObject({ username: usernameInput.nullable() }),
      controller.signal,
    )
      .then(({ username }) => {
        if (!controller.signal.aborted && username && !manuallyEdited.current)
          names.setValue("username", username);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [step, draft.channel, draft.id, draft.username, names]);

  async function act(run: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    onBusyChange(true);
    setBusy(true);
    setFailure("");
    try {
      await run();
    } catch {
      setFailure("error");
    } finally {
      inFlight.current = false;
      onBusyChange(false);
      setBusy(false);
    }
  }

  async function update(
    mutation: Extract<
      Parameters<typeof telegramBrowserRequest>[0],
      { action: "draft-update" }
    >["mutation"],
  ) {
    const result = await telegramBrowserRequest(
      { action: "draft-update", draftId: draft.id, mutation },
      telegramDraftResponse,
    );
    if (!result.draft) {
      setFailure("telegramBotReturnError");
      return null;
    }
    return result.draft;
  }

  async function saveRole(role: (typeof roles)[number]) {
    const next = await update({
      action: "edit",
      revision: draft.revision,
      role,
    });
    if (next) {
      onDirectionChange("forward");
      onChanged(next);
      router.push(signupPaths.profile, { locale });
    }
  }

  async function saveProfile(values: ProfileValues) {
    const valid = validateProfile(values, profile);
    if (!valid) return;
    const next = await update({
      action: "edit",
      revision: draft.revision,
      ...valid,
    });
    if (next) {
      onDirectionChange("forward");
      onChanged(next);
      router.push(signupPaths.username, { locale });
    }
  }

  async function complete(values: { username: string }) {
    const parsed = usernameInput.safeParse(values.username);
    if (!parsed.success) {
      names.setError(
        "username",
        { message: "usernameInvalid" },
        { shouldFocus: true },
      );
      return;
    }
    const next = await update({
      action: "edit",
      revision: draft.revision,
      username: parsed.data,
    });
    if (!next) return;
    const result = await telegramBrowserRequest(
      {
        action: "draft-complete",
        draftId: draft.id,
        revision: next.revision,
        locale,
      },
      telegramRegistrationCompletionResponse,
    );
    if (result.outcome === "created") {
      onCreated(result.signedIn);
    } else {
      if (result.outcome === "invalid" && next.role === "COMPANY_OWNER") {
        onDirectionChange("backward");
        onChanged(next, "invalidRegions");
        router.replace(signupPaths.profile, { locale });
        return;
      }
      onChanged(
        next,
        result.outcome === "username-taken"
          ? "usernameTaken"
          : result.outcome === "identity-taken"
            ? "telegramError"
            : "error",
      );
    }
  }

  async function switchChannel(channel: "web" | "bot") {
    const next = await update({
      action: "switch",
      revision: draft.revision,
      channel,
    });
    if (next) onChanged(next);
  }

  async function cancel() {
    const result = await telegramBrowserRequest(
      { action: "draft-cancel", draftId: draft.id, revision: draft.revision },
      z.strictObject({ success: z.boolean() }),
    );
    if (result.success) onChanged(null);
    else setFailure("telegramBotReturnError");
  }

  if (draft.channel === "bot")
    return (
      <AuthPanel
        title={t.telegramBotDraft}
        description={t.telegramBotChatActive}
      >
        <div className="flex flex-col gap-3">
          <Button
            size="lg"
            disabled={busy}
            onClick={() => void act(() => switchChannel("web"))}
          >
            {t.telegramBotSwitchWeb}
          </Button>
          <Button variant="outline" disabled={busy} onClick={onRefresh}>
            {t.telegramRefresh}
          </Button>
          {failure && (
            <Alert variant="destructive">
              <AlertDescription>{t[failure]}</AlertDescription>
            </Alert>
          )}
        </div>
      </AuthPanel>
    );

  return (
    <AuthPanel title={title} description={description} headingRef={heading}>
      <div className="mb-5 flex flex-col gap-2">
        <p className="text-xs text-muted-foreground" role="status">
          {t.signupStep} {stepIndex} {t.signupOf} 3
        </p>
        <div
          className="h-1 overflow-hidden rounded-full bg-muted"
          aria-hidden="true"
        >
          <div
            className="movaro-signup-progress h-full rounded-full bg-primary"
            style={{ width: `${(stepIndex / 3) * 100}%` }}
          />
        </div>
      </div>
      <div key={step} className="movaro-signup-step" data-direction={direction}>
        {step === "role" && (
          <div className="flex flex-col gap-3">
            {roles.map((role) => (
              <RoleOption
                key={role}
                role={role}
                title={t.roles[role]}
                description={t.roleDescriptions[role]}
                disabled={busy}
                onSelect={() => void act(() => saveRole(role))}
              />
            ))}
          </div>
        )}
        {step === "profile" && (
          <form
            noValidate
            className="flex flex-col gap-5"
            onSubmit={profile.handleSubmit((values) =>
              act(() => saveProfile(values)),
            )}
          >
            <ProfileFields
              form={profile}
              locale={locale}
              disabled={busy}
              regionAccess={{ type: "telegram", draftId: draft.id }}
            />
            <Button type="submit" size="lg" disabled={busy}>
              {t.continue}
            </Button>
          </form>
        )}
        {step === "username" && (
          <form
            noValidate
            className="flex flex-col gap-5"
            onSubmit={names.handleSubmit((values) =>
              act(() => complete(values)),
            )}
          >
            <Field data-invalid={Boolean(names.formState.errors.username)}>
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
      <div className="mt-4 flex flex-col gap-2">
        {step !== "role" && (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              onDirectionChange("backward");
              router.push(
                step === "username" ? signupPaths.profile : signupPaths.role,
                { locale },
              );
            }}
          >
            {t.back}
          </Button>
        )}
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => void act(() => switchChannel("bot"))}
        >
          {t.telegramBotSwitchChat}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={onRefresh}>
          {t.telegramRefresh}
        </Button>
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => void act(cancel)}
        >
          {t.telegramBotCancel}
        </Button>
      </div>
    </AuthPanel>
  );
}
