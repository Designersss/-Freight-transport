import { expect, type Page } from "@playwright/test";

export async function checkWorkspaceMobile(
  page: Page,
  dialogName = "Будущие разделы",
  mode: "app" | "admin" = "app",
) {
  const desktop = page.viewportSize();
  if (!desktop) throw new Error("Expected viewport");
  try {
    await page.setViewportSize({ width: 320, height: 740 });
    await expect(
      page.getByRole("navigation", { name: "Мобильная навигация" }),
    ).toBeVisible();
    await expect(page.locator("#workspace-sidebar")).toBeHidden();
    const dock = page.getByRole("navigation", { name: "Мобильная навигация" });
    if (mode === "admin") {
      await expect(dock).toHaveCSS("position", "sticky");
    } else {
      await expect(dock).toHaveCSS("position", "fixed");
      await expect(dock).toHaveCSS("border-top-left-radius", "999px");
      const dockBounds = await dock.boundingBox();
      if (!dockBounds) throw new Error("Expected dock bounds");
      expect(dockBounds.x).toBeGreaterThan(0);
      expect(dockBounds.x + dockBounds.width).toBeLessThan(320);
      expect(dockBounds.y + dockBounds.height).toBeLessThan(740);
    }
    const banner = page.getByRole("banner");
    if (mode === "admin") {
      const account = dock.getByRole("button", { name: "Меню аккаунта" });
      await expect(account).toBeVisible();
      await expect(
        banner.getByRole("button", { name: "Меню аккаунта" }),
      ).toHaveCount(0);
      await account.click();
      await expect(
        page.getByRole("dialog", { name: "Меню аккаунта" }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(account).toBeFocused();
    } else {
      await expect(banner).toHaveCount(0);
      const content = await page.getByRole("main").boundingBox();
      if (!content) throw new Error("Expected main content");
      expect(content.y).toBeGreaterThanOrEqual(20);
      await expect(
        dock.getByRole("button", { name: "Меню аккаунта" }),
      ).toHaveCount(0);
    }
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      )
      .toBe(true);
    const brand = page.getByRole("link", { name: "Orvano" });
    if (mode === "admin") {
      const bounds = await brand.boundingBox();
      if (!bounds) throw new Error("Expected visible brand");
      expect(Math.abs(bounds.x + bounds.width / 2 - 160)).toBeLessThan(2);
    } else {
      await expect(brand).toHaveCount(0);
    }
    const more = page.getByRole("button", { name: "Ещё", exact: true });
    await more.click();
    const sheet = page.getByRole("dialog", { name: dialogName });
    await expect(sheet).toBeVisible();
    if (mode === "app") {
      await expect(sheet).toHaveCSS("bottom", "0px");
      await expect(
        sheet.getByRole("button", { name: "Выйти", exact: true }),
      ).toBeVisible();
      await expect(
        sheet.getByRole("link", { name: "Настройки", exact: true }),
      ).toBeVisible();
    } else {
      await expect(
        sheet.getByRole("link", { name: "Настройки", exact: true }),
      ).toHaveCount(0);
    }
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: dialogName })).toHaveCount(0);
    await expect(more).toBeFocused();
  } finally {
    await page.setViewportSize(desktop);
  }
}
