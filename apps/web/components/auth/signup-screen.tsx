"use client";

import { type Locale, messages } from "@freight/i18n";
import { Spinner } from "@freight/ui";
import { createContext, type ReactNode, useContext } from "react";
import { AuthPanel } from "./auth-panel";
import { type SignupStep, signupTitles } from "./signup-routes";

const ScreenContext = createContext<ReactNode>(null);

export function SignupScreen() {
  return useContext(ScreenContext);
}

export function SignupScreenProvider({
  screen,
  children,
}: {
  screen: ReactNode;
  children: ReactNode;
}) {
  return (
    <ScreenContext.Provider value={screen}>{children}</ScreenContext.Provider>
  );
}

export function SignupPending({
  locale,
  step,
}: {
  locale: Locale;
  step: SignupStep;
}) {
  const title = messages[locale].auth[signupTitles[step]];
  return (
    <AuthPanel title={title}>
      <div role="status" className="flex justify-center">
        <Spinner className="size-7 text-primary" />
        <span className="sr-only">{title}</span>
      </div>
    </AuthPanel>
  );
}
