"use client";

import { type Locale, messages } from "@freight/i18n";
import { Button } from "@freight/ui";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from "react";
import { PwaLaunch } from "./pwa-launch";

interface InstallPrompt extends Event {
  prompt(): Promise<{ outcome: "accepted" | "dismissed" }>;
}

const PwaContext = createContext<{
  prompt: InstallPrompt | null;
  installed: boolean;
  install: () => Promise<void>;
} | null>(null);

export function PwaRuntime({
  locale,
  children,
}: {
  locale: Locale;
  children: ReactNode;
}) {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [installed, setInstalled] = useState(false);
  const [offline, setOffline] = useState(false);
  const [starting, setStarting] = useState(true);

  useEffect(() => {
    const display = window.matchMedia("(display-mode: standalone)");
    const syncDisplay = () => {
      const standalone =
        display.matches ||
        ("standalone" in navigator && navigator.standalone === true);
      setInstalled(standalone);
      document.documentElement.dataset.pwaStandalone = String(standalone);
    };
    const syncNetwork = () => setOffline(!navigator.onLine);
    const capturePrompt = (event: Event) => {
      if ("prompt" in event && typeof event.prompt === "function") {
        event.preventDefault();
        setPrompt(event as InstallPrompt);
      }
    };
    const installedEvent = () => {
      setPrompt(null);
      setInstalled(true);
    };
    syncDisplay();
    syncNetwork();
    setStarting(false);
    display.addEventListener("change", syncDisplay);
    window.addEventListener("online", syncNetwork);
    window.addEventListener("offline", syncNetwork);
    window.addEventListener("beforeinstallprompt", capturePrompt);
    window.addEventListener("appinstalled", installedEvent);
    if ("serviceWorker" in navigator && window.isSecureContext) {
      void navigator.serviceWorker
        .register("/sw.js", { updateViaCache: "none" })
        .catch(() => {
          // Network errors must not block authentication or use of the website.
        });
    }
    return () => {
      display.removeEventListener("change", syncDisplay);
      window.removeEventListener("online", syncNetwork);
      window.removeEventListener("offline", syncNetwork);
      window.removeEventListener("beforeinstallprompt", capturePrompt);
      window.removeEventListener("appinstalled", installedEvent);
    };
  }, []);

  async function install() {
    if (!prompt) return;
    const event = prompt;
    setPrompt(null);
    try {
      await event.prompt();
    } catch {
      // The manual installation instructions remain available.
    }
  }

  return (
    <PwaContext.Provider value={{ prompt, installed, install }}>
      {starting && <PwaLaunch locale={locale} />}
      {offline && (
        <div role="status" className="orvano-pwa-offline">
          {messages[locale].workspace.pwaOffline}
        </div>
      )}
      {children}
    </PwaContext.Provider>
  );
}

export function PwaInstallSettings({ locale }: { locale: Locale }) {
  const state = useContext(PwaContext);
  const t = messages[locale].workspace;
  if (!state) return null;
  return (
    <section
      aria-label={t.pwaTitle}
      className="flex min-w-0 flex-col gap-2 rounded-xl bg-card p-4"
    >
      <h2 className="font-semibold">{t.pwaTitle}</h2>
      {state.installed ? (
        <p className="text-muted-foreground">{t.pwaInstalled}</p>
      ) : (
        <>
          {state.prompt && (
            <Button onClick={() => void state.install()}>{t.pwaInstall}</Button>
          )}
          <p className="text-muted-foreground text-sm">{t.pwaInstallHint}</p>
        </>
      )}
    </section>
  );
}
