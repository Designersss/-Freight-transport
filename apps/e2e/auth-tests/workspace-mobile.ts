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
    const sidebars = page.locator(".movaro-workspace-sidebar");
    await expect
      .poll(() =>
        sidebars.evaluateAll((elements) => {
          const ids = elements.map((element) => element.id);
          return (
            ids.length > 0 &&
            new Set(ids).size === ids.length &&
            elements.every((element) =>
              Boolean(
                element.id &&
                  Array.from(element.querySelectorAll("button")).some(
                    (button) =>
                      button.getAttribute("aria-controls") === element.id,
                  ),
              ),
            )
          );
        }),
      )
      .toBe(true);
    await expect(page.locator(".movaro-workspace-sidebar:visible")).toHaveCount(
      0,
    );
    const dock = page.getByRole("navigation", { name: "Мобильная навигация" });
    await expect(dock).toHaveCount(1);
    if (mode === "admin") {
      await expect(dock).toHaveCSS("position", "sticky");
    } else {
      const guard = page.locator(".orvano-mobile-dock-guard:visible");
      await expect(guard).toHaveCount(1);
      await expect(guard).toHaveCSS("position", "fixed");
      await expect(dock).toHaveCSS("position", "relative");
      await expect(dock).toHaveCSS("border-top-left-radius", "999px");
      const dockBounds = await dock.boundingBox();
      if (!dockBounds) throw new Error("Expected dock bounds");
      expect(dockBounds.x).toBeGreaterThan(0);
      expect(dockBounds.x + dockBounds.width).toBeLessThan(320);
      expect(740 - dockBounds.y - dockBounds.height).toBe(4);
      const guardBounds = await guard.boundingBox();
      if (!guardBounds) throw new Error("Expected dock guard bounds");
      expect(guardBounds.x).toBe(0);
      expect(guardBounds.width).toBe(320);
      expect(guardBounds.y + guardBounds.height).toBe(740);
      const url = page.url();
      for (const [x, y] of [
        [2, 739],
        [318, 739],
        [dockBounds.x + 1, dockBounds.y + 1],
      ] as const) {
        expect(
          await page.evaluate(
            ({ x, y }) =>
              Boolean(
                document
                  .elementFromPoint(x, y)
                  ?.closest(".orvano-mobile-dock-guard"),
              ),
            { x, y },
          ),
        ).toBe(true);
        await page.mouse.click(x, y);
        await expect(page).toHaveURL(url);
      }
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
