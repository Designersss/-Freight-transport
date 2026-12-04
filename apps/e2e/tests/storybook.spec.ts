import { expect, test } from "@playwright/test";
import { expectAccessible, expectNoHorizontalOverflow } from "./helpers";

const storybook = "http://127.0.0.1:6106";
// Playwright owns the axe run in these previews, not Storybook’s addon.
const manualA11y = "a11y.manual:!true";

for (const variant of [
  {
    locale: "ru",
    theme: "dark",
    name: "Имя",
    save: "Сохранить",
    error: "Укажите имя",
    success: "Проверка пройдена",
  },
  {
    locale: "en",
    theme: "light",
    name: "Name",
    save: "Save",
    error: "Enter a name",
    success: "Validation passed",
  },
] as const) {
  test(`Storybook form validation and accessibility: ${variant.locale}/${variant.theme}`, async ({
    page,
  }) => {
    await page.goto(
      `${storybook}/iframe.html?id=orvano-forms-validation--interactive&viewMode=story&globals=locale:${variant.locale};theme:${variant.theme};${manualA11y}`,
    );
    await expect(page.locator("html")).toHaveAttribute(
      "data-theme",
      variant.theme,
    );
    await expect(page.locator("html")).toHaveAttribute("lang", variant.locale);
    const input = page.getByRole("textbox", {
      name: variant.name,
      exact: true,
    });
    const save = page.getByRole("button", { name: variant.save, exact: true });
    await expect(input).toBeVisible();
    await expectAccessible(page);
    await save.click();
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("alert")).toHaveText(variant.error);
    await expectAccessible(page);
    await input.fill("Test");
    await save.click();
    await expect(input).toHaveAttribute("aria-invalid", "false");
    await expect(page.getByRole("status")).toHaveText(variant.success);
    await expectNoHorizontalOverflow(page);
  });
}

test("Storybook table renders semantic header and rows", async ({ page }) => {
  await page.goto(
    `${storybook}/iframe.html?id=orvano-data-table--basic&viewMode=story&globals=${manualA11y}`,
  );
  const table = page.getByRole("table", { name: "Тестовые данные Storybook" });
  await expect(table).toBeVisible();
  await expect(table.getByRole("columnheader")).toHaveCount(3);
  await expect(table.getByRole("row")).toHaveCount(3);
  await expectNoHorizontalOverflow(page);
  await expectAccessible(page);
});

for (const locale of ["ru", "en"] as const) {
  for (const theme of ["dark", "light"] as const) {
    test(`Workspace metrics: ${locale}/${theme}`, async ({ page }) => {
      await page.goto(
        `${storybook}/iframe.html?id=orvano-workspace-overview--metrics&viewMode=story&globals=locale:${locale};theme:${theme};${manualA11y}`,
      );
      await expect(page.getByRole("heading", { level: 2 })).toHaveCount(4);
      for (const card of await page.locator('[data-slot="card"]').all()) {
        await expect(card).toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)");
      }
      await expectNoHorizontalOverflow(page);
      await expectAccessible(page);
    });
  }
}

for (const locale of ["ru", "en"] as const) {
  for (const theme of ["dark", "light"] as const) {
    test(`Order attachment list: ${locale}/${theme}`, async ({ page }) => {
      const base = `${storybook}/iframe.html?id=orvano-workspace-order-attachments`;
      const globals = `viewMode=story&globals=locale:${locale};theme:${theme};${manualA11y}`;
      const download = locale === "ru" ? "Скачать" : "Download";
      const remove = locale === "ru" ? "Удалить файл" : "Delete file";
      await page.goto(`${base}--empty&${globals}`);
      await expect(
        page.getByText(
          locale === "ru" ? "Вложений пока нет." : "No attachments yet.",
        ),
      ).toBeVisible();
      await expectAccessible(page);

      await page.goto(`${base}--files&${globals}`);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(page.getByRole("listitem")).toHaveCount(2);
      const downloads = page.getByRole("button", {
        name: download,
        exact: true,
      });
      const removals = page.getByRole("button", { name: remove, exact: true });
      await expect(downloads).toHaveCount(2);
      await expect(removals).toHaveCount(2);
      await expect(downloads.first()).toBeEnabled();
      await expectNoHorizontalOverflow(page);
      await expectAccessible(page);

      await page.goto(`${base}--read-only&${globals}`);
      await expect(downloads).toHaveCount(2);
      await expect(removals).toHaveCount(0);
      await expect(downloads.first()).toBeEnabled();
      await expectNoHorizontalOverflow(page);
      await expectAccessible(page);

      await page.goto(`${base}--pending&${globals}`);
      await expect(downloads).toHaveCount(2);
      await expect(removals).toHaveCount(2);
      for (const button of [
        ...(await downloads.all()),
        ...(await removals.all()),
      ]) {
        await expect(button).toBeDisabled();
      }
      await expectNoHorizontalOverflow(page);
      await expectAccessible(page);
    });
  }
}
