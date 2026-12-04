import { randomUUID } from "node:crypto";
import { expect, type Page, type Route } from "@playwright/test";
import { expectAccessible, expectNoHorizontalOverflow } from "../tests/helpers";

export async function checkOrderLabels(page: Page) {
  const headers = { origin: "http://127.0.0.1:3110" };
  async function draft() {
    const response = await page.request.post("/api/auth/orders", {
      headers,
      data: { action: "create-draft", requestId: randomUUID() },
    });
    expect(response.status()).toBe(200);
    const value: unknown = await response.json();
    if (
      typeof value !== "object" ||
      value === null ||
      !("id" in value) ||
      typeof value.id !== "string"
    ) {
      throw new Error("Missing order ID");
    }
    return value.id;
  }
  const first = await draft();
  const second = await draft();
  await page.goto(`/orders/${first}`);
  const section = page.getByRole("region", { name: "Метки", exact: true });
  const manage = section.getByRole("button", { name: "Управление метками" });
  await expect(section.getByText("Метки не назначены.")).toBeVisible();
  await manage.click();
  const catalog = page.getByRole("dialog", { name: "Управление метками" });
  await expect(catalog.getByText("Метки пока не созданы.")).toBeVisible();
  await catalog.getByRole("button", { name: "Создать метку" }).click();
  const create = page.getByRole("dialog", { name: "Создать метку" });
  await expect(create.getByLabel("Название метки")).toBeFocused();
  await expect(
    create.getByRole("button", { name: "Создать метку" }),
  ).toBeDisabled();
  await create.getByLabel("Название метки").fill("Срочно");
  await create.getByRole("radio", { name: "Красный" }).check();

  let upstream: number | undefined;
  async function loseResponse(route: Route) {
    const body: unknown = route.request().postDataJSON();
    if (
      upstream === undefined &&
      typeof body === "object" &&
      body !== null &&
      "action" in body &&
      body.action === "label-create"
    ) {
      const response = await route.fetch();
      upstream = response.status();
      await route.abort("failed");
      return;
    }
    await route.continue();
  }
  await page.route("**/api/auth/orders", loseResponse);
  try {
    await create.getByRole("button", { name: "Создать метку" }).click();
    await expect(
      create.getByRole("button", { name: "Обновить метки" }),
    ).toBeVisible();
    expect(upstream).toBe(200);
    await expect(create.getByLabel("Название метки")).toHaveValue("Срочно");
    await expect(
      create.getByRole("button", { name: "Создать метку" }),
    ).toBeDisabled();
  } finally {
    await page.unroute("**/api/auth/orders", loseResponse);
  }
  await create.getByRole("button", { name: "Обновить метки" }).click();
  const label = catalog.getByRole("button", { name: "Срочно", exact: true });
  await expect(label).toHaveCount(1);
  await expect(label).toHaveAttribute("aria-pressed", "false");
  await label.click();
  await expect(label).toHaveAttribute("aria-pressed", "true");
  await expectAccessible(page);
  await page.keyboard.press("Escape");
  await expect(catalog).toHaveCount(0);
  await expect(section.getByText("Срочно", { exact: true })).toBeVisible();
  await expect(manage).toBeFocused();

  await page.goto("/orders");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: /Фильтр по метке/ }).click();
  const search = page.getByRole("textbox", { name: "Поиск меток" });
  await search.fill("несуществующая");
  await expect(
    page.getByText("Метки не найдены.", { exact: true }),
  ).toBeVisible();
  await search.fill("срочно");
  await page.getByRole("link", { name: "Срочно", exact: true }).click();
  await expect(page).toHaveURL(/\/orders\?labelId=[0-9a-f-]{36}$/);
  const filteredUrl = page.url();
  await expect(main.locator(`a[href="/orders/${first}"]:visible`)).toHaveCount(
    1,
  );
  await expect(main.locator(`a[href="/orders/${second}"]:visible`)).toHaveCount(
    0,
  );
  await main.getByRole("link", { name: "Черновики", exact: true }).click();
  await expect(page).toHaveURL(/status=DRAFT&labelId=[0-9a-f-]{36}$/);
  await page.reload();
  await expect(main.locator(`a[href="/orders/${first}"]:visible`)).toHaveCount(
    1,
  );
  await main.getByRole("link", { name: "Сбросить фильтр по метке" }).click();
  await expect(page).toHaveURL("/orders?status=DRAFT");
  await expect(main.locator(`a[href="/orders/${second}"]:visible`)).toHaveCount(
    1,
  );

  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Missing test viewport");
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/orders/${first}`);
    await manage.click();
    await catalog
      .getByRole("button", { name: "Редактировать метку: Срочно" })
      .click();
    const edit = page.getByRole("dialog", { name: "Редактировать метку" });
    await edit.getByLabel("Название метки").fill("Приоритет");
    await edit.getByRole("radio", { name: "Синий" }).check();
    await edit.getByRole("button", { name: "Сохранить", exact: true }).click();
    const renamed = catalog.getByRole("button", {
      name: "Приоритет",
      exact: true,
    });
    await expect(renamed).toHaveAttribute("aria-pressed", "true");
    await renamed.click();
    await expect(renamed).toHaveAttribute("aria-pressed", "false");
    await renamed.click();
    await expect(renamed).toHaveAttribute("aria-pressed", "true");
    await catalog
      .getByRole("button", { name: "Удалить метку: Приоритет" })
      .click();
    const remove = page.getByRole("dialog", { name: "Удалить метку" });
    await expect(remove.getByRole("button", { name: "Отмена" })).toBeFocused();
    await remove.getByRole("button", { name: "Отмена" }).click();
    await expect(renamed).toHaveAttribute("aria-pressed", "true");
    await catalog
      .getByRole("button", { name: "Удалить метку: Приоритет" })
      .click();
    await remove.getByRole("button", { name: "Удалить", exact: true }).click();
    await expect(catalog.getByText("Метки пока не созданы.")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectAccessible(page);
    await page.keyboard.press("Escape");
    await expect(section.getByText("Метки не назначены.")).toBeVisible();
    await page.goto(filteredUrl);
    await expect(
      main.getByText("Метка не найдена или недоступна."),
    ).toBeVisible();
    await main.getByRole("link", { name: "Сбросить фильтр по метке" }).click();
    await expect(page).toHaveURL("/orders");
    await expectNoHorizontalOverflow(page);
  } finally {
    await page.setViewportSize(viewport);
  }
}
