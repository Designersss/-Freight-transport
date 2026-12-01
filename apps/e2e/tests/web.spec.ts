import { expect, test } from "@playwright/test";
import { gotoLocalized } from "../locale";
import { expectAccessible, expectNoHorizontalOverflow } from "./helpers";

test("public route preserves the URL and query parameters during language switch", async ({
  page,
}) => {
  await page.goto("/?filter=a&filter=b");
  await expect(page).toHaveURL("/?filter=a&filter=b");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Управление арендой техники",
  );
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page).toHaveURL("/?filter=a&filter=b");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Equipment rental management",
  );
  expect(new URL(page.url()).searchParams.getAll("filter")).toEqual(["a", "b"]);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(
    page.getByRole("button", { name: "EN", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expectNoHorizontalOverflow(page);
});

test("theme persists across reload and language navigation", async ({
  page,
}) => {
  await gotoLocalized(page, "/", "ru");
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-theme", "dark");
  const brand = page.getByRole("link", { name: "Orvano", exact: true });
  const logo = brand.locator('svg[data-slot="brand-logo"]');
  const symbol = logo.locator("path").first();
  await expect(brand).toBeVisible();
  await expect(symbol).toHaveCSS("fill", "rgb(100, 145, 255)");
  await expect(logo.locator("g")).toHaveCSS("fill", "rgb(255, 255, 255)");
  await page.getByRole("button", { name: "Светлая тема" }).click();
  await expect(root).toHaveAttribute("data-theme", "light");
  await expect(symbol).toHaveCSS("fill", "rgb(50, 105, 245)");
  await expect(logo.locator("g")).toHaveCSS("fill", "rgb(16, 19, 26)");
  await page.reload();
  await expect(root).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(root).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Light theme" }).click();
  await expect(root).toHaveAttribute("data-theme", "dark");
});

test("keyboard skip link reaches main content and public page has no detected WCAG violations", async ({
  page,
}) => {
  await gotoLocalized(page, "/", "ru");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Перейти к содержимому" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await expectNoHorizontalOverflow(page);
  const login = page.getByRole("link", { name: "Вход", exact: true });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(login).toHaveCSS(
    "transition-property",
    "background-color, border-color, color, scale",
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(login).toHaveCSS("transition-property", "all");
  await expect(login).toHaveCSS("transition-duration", "0s");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Светлая тема" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expectAccessible(page);
});
