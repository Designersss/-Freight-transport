import type { Page } from "@playwright/test";

// Browser tests choose a locale without relying on the retired URL prefix.
// Both isolated Web and Admin test servers use this loopback host.
export async function gotoLocalized(page: Page, path: string, locale: string) {
  if (locale !== "ru" && locale !== "en")
    throw new Error("Unsupported test locale");
  await page.context().addCookies([
    { name: "NEXT_LOCALE", value: locale, domain: "127.0.0.1", path: "/" },
  ]);
  await page.goto(path);
}
