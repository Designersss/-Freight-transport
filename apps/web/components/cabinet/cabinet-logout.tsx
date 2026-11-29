"use client";

import { type Locale, messages } from "@freight/i18n";
import { Button } from "@freight/ui";
import { LogOut } from "lucide-react";
import { useState } from "react";
import { requestSignOut } from "../../lib/sign-out";

export function CabinetLogout({
  locale,
  onEnded,
}: {
  locale: Locale;
  onEnded: () => void;
}) {
  const t = messages[locale].auth;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function logout() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await requestSignOut();
      onEnded();
      window.location.replace("/login");
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        className="w-full justify-start"
        variant="ghost"
        disabled={busy}
        onClick={() => void logout()}
      >
        <LogOut aria-hidden="true" />
        {busy ? t.submitting : t.logout}
      </Button>
      {failed && (
        <p role="alert" className="px-3 text-destructive text-xs">
          {messages[locale].workspace.logoutFailed}
        </p>
      )}
    </>
  );
}
