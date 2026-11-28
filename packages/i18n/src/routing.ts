import { defineRouting } from "next-intl/routing";
import { defaultLocale, locales } from "./index";

export const localeCookieName = "NEXT_LOCALE";
export const localeCookieMaxAge = 31_536_000;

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
