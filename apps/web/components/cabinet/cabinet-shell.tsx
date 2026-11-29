"use client";

import { type Locale, messages } from "@freight/i18n";
import { type Theme, type WorkspaceSection, WorkspaceShell } from "@freight/ui";
import { createContext, type ReactNode, useContext, useState } from "react";
import { saveProfileLocale } from "../web-header";
import { CabinetAvatar } from "./cabinet-avatar";
import { CabinetLogout } from "./cabinet-logout";

interface CabinetActions {
  endSession: () => void;
  refreshPhoto: () => void;
}

const CabinetContext = createContext<CabinetActions | null>(null);

export function useCabinetActions() {
  return useContext(CabinetContext);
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
  const [photoRevision, setPhotoRevision] = useState(0);
  const [redirecting, setRedirecting] = useState(false);
  if (redirecting) return null;
  return (
    <CabinetContext.Provider
      value={{
        endSession: () => setSessionEnded(true),
        refreshPhoto: () => setPhotoRevision((value) => value + 1),
      }}
    >
      <WorkspaceShell
        locale={locale}
        initialTheme={initialTheme}
        initialCollapsed={initialCollapsed}
        workspaceName={workspaceName || messages[locale].workspace.workspace}
        userName={userName}
        initials={initials}
        roleLabel={roleLabel}
        avatar={<CabinetAvatar key={photoRevision} initials={initials} />}
        accountAction={
          <CabinetLogout
            locale={locale}
            onEnded={() => setRedirecting(true)}
          />
        }
        sections={sections}
        saveLocale={saveProfileLocale}
        sessionEnded={sessionEnded}
      >
        {children}
      </WorkspaceShell>
    </CabinetContext.Provider>
  );
}
