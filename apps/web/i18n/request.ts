import { defaultLocale, isLocale, messages } from "@freight/i18n";
import { localeCookieName } from "@freight/i18n/routing";
import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";

export default getRequestConfig(async () => {
  const preferred = (await cookies()).get(localeCookieName)?.value;
  const locale = preferred && isLocale(preferred) ? preferred : defaultLocale;

  return { locale, messages: messages[locale], timeZone: "UTC" };
});
