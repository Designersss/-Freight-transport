"use client";

import type { Locale } from "@freight/i18n";
import { type Theme, type WorkspaceSection, WorkspaceShell } from "@freight/ui";
import { NavigationGuardProvider } from "@freight/ui/components/navigation-guard";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { useCabinetAvatar } from "./cabinet-avatar";
import { CabinetLogout } from "./cabinet-logout";

interface CabinetActions {
  endSession: () => void;
  refreshPhoto: () => void;
}

const CabinetContext = createContext<CabinetActions | null>(null);

export function useCabinetActions() {
  return useContext(CabinetContext);
}

export function CabinetAccessDenied() {
  const endSession = useCabinetActions()?.endSession;
  useEffect(() => {
    endSession?.();
  }, [endSession]);
  return null;
}

export function CabinetShell({
  locale,
  initialTheme,
  initialCollapsed,
  userName,
  initials,
  roleLabel,
  sections,
  children,
}: {
  locale: Locale;
  initialTheme: Theme;
  initialCollapsed: boolean;
  userName: string;
  initials: string;
  roleLabel: string;
  sections: readonly WorkspaceSection[];
  children: ReactNode;
}) {
  const [sessionEnded, setSessionEnded] = useState(false);
  const [photoRevision, setPhotoRevision] = useState(0);
  const [redirecting, setRedirecting] = useState(false);
  const endSession = useCallback(() => setSessionEnded(true), []);
  const refreshPhoto = useCallback(() => {
    setPhotoRevision((value) => value + 1);
  }, []);
  const avatar = useCabinetAvatar(
    initials,
    photoRevision,
    !sessionEnded && !redirecting,
  );
  if (redirecting) return null;
  return (
    <CabinetContext.Provider value={{ endSession, refreshPhoto }}>
      <NavigationGuardProvider>
        <WorkspaceShell
          locale={locale}
          initialTheme={initialTheme}
          initialCollapsed={initialCollapsed}
          userName={userName}
          initials={initials}
          roleLabel={roleLabel}
          avatar={avatar}
          accountAction={
            <CabinetLogout
              locale={locale}
              onEnded={() => setRedirecting(true)}
            />
          }
          mobileApp
          sections={sections}
          sessionEnded={sessionEnded}
        >
          {children}
        </WorkspaceShell>
      </NavigationGuardProvider>
    </CabinetContext.Provider>
  );
}
