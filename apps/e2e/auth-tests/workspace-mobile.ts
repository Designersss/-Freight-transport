import { expect, type Page } from "@playwright/test";

export async function checkWorkspaceMobile(
  page: Page,
  dialogName = "Будущие разделы",
) {
  const desktop = page.viewportSize();
  if (!desktop) throw new Error("Expected viewport");
  try {
    await page.setViewportSize({ width: 320, height: 740 });
    await expect(
      page.getByRole("navigation", { name: "Мобильная навигация" }),
    ).toBeVisible();
    await expect(page.locator("#workspace-sidebar")).toBeHidden();
    const account = page
      .getByRole("navigation", { name: "Мобильная навигация" })
      .getByRole("button", { name: "Меню аккаунта" });
    await expect(account).toBeVisible();
    await expect(
      page.getByRole("banner").getByRole("button", { name: "Меню аккаунта" }),
    ).toHaveCount(0);
    await account.click();
    await expect(
      page.getByRole("dialog", { name: "Меню аккаунта" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(account).toBeFocused();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      )
      .toBe(true);
    const brand = page.getByRole("link", { name: "MOVARO" });
    const bounds = await brand.boundingBox();
    if (!bounds) throw new Error("Expected visible brand");
    expect(Math.abs(bounds.x + bounds.width / 2 - 160)).toBeLessThan(2);
    const more = page.getByRole("button", { name: "Ещё", exact: true });
    await more.click();
    await expect(page.getByRole("dialog", { name: dialogName })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: dialogName })).toHaveCount(0);
    await expect(more).toBeFocused();
  } finally {
    await page.setViewportSize(desktop);
  }
}
