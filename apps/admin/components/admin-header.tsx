"use client";

import { profileLocaleInput } from "@freight/auth/contracts";
import type { Locale } from "@freight/i18n";
import { Header, type Theme } from "@freight/ui";

export function AdminHeader({
  locale,
  initialTheme,
}: {
  locale: Locale;
  initialTheme: Theme;
}) {
  async function saveLocale(language: Locale) {
    const response = await fetch("/api/auth/profile/locale", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ locale: language }),
    });
    if (!response.ok) return false;
    const value = profileLocaleInput.safeParse(await response.json());
    return value.success && value.data.locale === language;
  }

  return (
    <Header
      locale={locale}
      initialTheme={initialTheme}
      showBrand={false}
      saveLocale={saveLocale}
    />
  );
}
