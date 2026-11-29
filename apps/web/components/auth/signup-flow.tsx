"use client";

import type { Locale } from "@freight/i18n";
import { usePathname } from "@freight/ui/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { isProfileStep, signupStep } from "./signup-routes";
import { SignupWizard } from "./signup-wizard";
import { TelegramRegistration } from "./telegram-registration";

// Keep the verified email proof and form state in a shared layout, not in
// browser storage. Telegram resumes only through the server-owned draft.
export function SignupFlow({
  locale,
  children,
}: {
  locale: Locale;
  children: ReactNode;
}) {
  const step = signupStep(usePathname());
  const entryChannel = isProfileStep(step)
    ? null
    : step === "telegram"
      ? "telegram"
      : "email";
  const [channel, setChannel] = useState<"email" | "telegram">(
    entryChannel ?? "telegram",
  );
  useEffect(() => {
    if (entryChannel) setChannel(entryChannel);
  }, [entryChannel]);
  if ((entryChannel ?? channel) === "email" && step !== "telegram")
    return (
      <SignupWizard locale={locale} step={step}>
        {children}
      </SignupWizard>
    );
  return (
    <TelegramRegistration locale={locale} step={step}>
      {children}
    </TelegramRegistration>
  );
}
