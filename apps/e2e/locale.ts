import type { Page } from "@playwright/test";

// Browser tests choose a locale without relying on the retired URL prefix.
// Both isolated Web and Admin test servers use this loopback host.
export async function gotoLocalized(page: Page, path: string, locale: string) {
  if (locale !== "ru" && locale !== "en")
    throw new Error("Unsupported test locale");
  await page
    .context()
    .addCookies([
      { name: "NEXT_LOCALE", value: locale, domain: "127.0.0.1", path: "/" },
    ]);
  // A hash-only navigation does not remount the localized page. Force a
  // new document for explicit locale selection and repeated proof links.
  if (page.url().startsWith("http")) {
    const current = new URL(page.url());
    const target = new URL(path, current);
    if (target.pathname === current.pathname) await page.goto("about:blank");
  }
  await page.goto(path);
}
