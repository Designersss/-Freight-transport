"use client";

import type { Locale } from "@freight/i18n";
import { Header, type Theme } from "@freight/ui";
import { usePathname } from "@freight/ui/navigation";

export async function saveProfileLocale(language: Locale) {
  const response = await fetch("/api/auth/profile/locale", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ locale: language }),
  });
  if (response.status === 401) return true;
  if (!response.ok) return false;
  const value: unknown = await response.json();
  return (
    typeof value === "object" &&
    value !== null &&
    "locale" in value &&
    value.locale === language
  );
}

export function WebHeader({
  locale,
  initialTheme,
  hasSessionCookie,
  hideOnWorkspace = false,
  centeredBrand = false,
}: {
  locale: Locale;
  initialTheme: Theme;
  hasSessionCookie: boolean;
  hideOnWorkspace?: boolean;
  centeredBrand?: boolean;
}) {
  const pathname = usePathname();
  if (
    hideOnWorkspace &&
    (pathname === "/dashboard" ||
      pathname === "/account" ||
      pathname.startsWith("/account/") ||
      pathname === "/calendar" ||
      pathname === "/company" ||
      pathname === "/companies" ||
      pathname.startsWith("/companies/") ||
      pathname === "/equipment" ||
      pathname.startsWith("/equipment/") ||
      pathname === "/drivers" ||
      pathname.startsWith("/drivers/") ||
      pathname === "/join-company")
  )
    return null;

  return (
    <Header
      locale={locale}
      initialTheme={initialTheme}
      centeredBrand={centeredBrand}
      {...(hasSessionCookie ? { saveLocale: saveProfileLocale } : {})}
    />
  );
}
