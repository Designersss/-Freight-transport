"use client";

import { type Locale, messages } from "@freight/i18n";
import { type Theme, type WorkspaceSection, WorkspaceShell } from "@freight/ui";
import { createContext, type ReactNode, useContext, useState } from "react";
import { saveProfileLocale } from "../web-header";

const SessionEndContext = createContext<(() => void) | null>(null);

export function useCabinetSessionEnd() {
  return useContext(SessionEndContext);
}

export function CabinetShell({
  locale,
  initialTheme,
  initialCollapsed,
  workspaceName,
  userName,
  initials,
  roleLabel,
  sections,
  children,
}: {
  locale: Locale;
  initialTheme: Theme;
  initialCollapsed: boolean;
  workspaceName: string;
  userName: string;
  initials: string;
  roleLabel: string;
  sections: readonly WorkspaceSection[];
  children: ReactNode;
}) {
  const [sessionEnded, setSessionEnded] = useState(false);
  return (
    <SessionEndContext.Provider value={() => setSessionEnded(true)}>
      <WorkspaceShell
        locale={locale}
        initialTheme={initialTheme}
        initialCollapsed={initialCollapsed}
        workspaceName={workspaceName || messages[locale].workspace.workspace}
        userName={userName}
        initials={initials}
        roleLabel={roleLabel}
        sections={sections}
        saveLocale={saveProfileLocale}
        sessionEnded={sessionEnded}
      >
        {children}
      </WorkspaceShell>
    </SessionEndContext.Provider>
  );
}
