import { defineRouting } from "next-intl/routing";
import { defaultLocale, type Locale, locales } from "./index";

export const localeCookieName = "NEXT_LOCALE";
export const localeCookieMaxAge = 31_536_000;

export function writeLocaleCookie(locale: Locale) {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  // biome-ignore lint/suspicious/noDocumentCookie: non-sensitive locale preference.
  document.cookie = `${localeCookieName}=${locale}; Path=/; Max-Age=${localeCookieMaxAge}; SameSite=Lax${secure}`;
}

export const routing = defineRouting({
  locales,
  defaultLocale,
  localePrefix: "never",
  localeDetection: true,
  localeCookie: {
    name: localeCookieName,
    maxAge: localeCookieMaxAge,
    sameSite: "lax",
    path: "/",
  },
});
