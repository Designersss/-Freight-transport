import { randomUUID } from "node:crypto";
import { expect, type Page, type Route } from "@playwright/test";
import { expectAccessible, expectNoHorizontalOverflow } from "../tests/helpers";

function identity(value: unknown): string {
  if (
    typeof value !== "object" ||
    value === null ||
    !("id" in value) ||
    typeof value.id !== "string"
  )
    throw new Error("Missing order identity");
  return value.id;
}

export async function checkOrderTemplates(page: Page) {
  const headers = { origin: "http://127.0.0.1:3110" };
  const command = (data: Record<string, unknown>) =>
    page.request.post("/api/auth/orders", { headers, data });
  const created = await command({
    action: "create-draft",
    requestId: randomUUID(),
  });
  expect(created.status()).toBe(200);
  const id = identity(await created.json());
  const snapshot = {
    version: 1,
    regionIds: [],
    address: "Synthetic template site",
    contactName: "Synthetic private template contact",
    contactPhone: "",
    contactComment: "",
    sharedSchedule: true,
    period: { start: "2030-01-15T08:00", end: "", timeZone: "Europe/Moscow" },
    lines: [],
  };
  expect(
    (
      await command({ action: "save-draft", id, revision: 0, snapshot })
    ).status(),
  ).toBe(200);
  await page.goto(`/orders/${id}/edit`);
  const main = page.getByRole("main");
  const save = main.getByRole("button", {
    name: "Сохранить как шаблон",
    exact: true,
  });
  await save.click();
  const saveDialog = page.getByRole("dialog", { name: "Сохранить как шаблон" });
  await saveDialog.getByLabel("Название шаблона").fill("Synthetic template");
  await saveDialog
    .getByRole("button", { name: "Сохранить как шаблон", exact: true })
    .click();
  await expect(saveDialog.getByRole("status")).toHaveText("Шаблон сохранён.");
  await saveDialog
    .getByRole("button", { name: "Закрыть", exact: true })
    .last()
    .click();
  await expect(saveDialog).toHaveCount(0);
  await page.goto("/orders/templates");
  await expect(
    main.getByRole("heading", { name: "Шаблоны заказов" }),
  ).toBeVisible();
  await expect(
    main.getByRole("heading", { name: "Synthetic template" }),
  ).toBeVisible();
  await expect(main.getByText(snapshot.contactName)).toHaveCount(0);
  await expectAccessible(page);
  await main
    .getByRole("button", { name: "Переименовать", exact: true })
    .click();
  const rename = page.getByRole("dialog", { name: "Переименовать" });
  await rename.getByLabel("Название шаблона").fill("Renamed template");
  await rename
    .getByRole("button", { name: "Переименовать", exact: true })
    .click();
  await expect(
    main.getByRole("heading", { name: "Renamed template" }),
  ).toBeVisible();
  let copyId: string | undefined;
  let originalRequest: unknown;
  const endpoint = "**/api/auth/orders";
  async function loseResponse(route: Route) {
    const body: unknown = route.request().postDataJSON();
    if (
      typeof body === "object" &&
      body !== null &&
      "action" in body &&
      body.action === "template-use"
    ) {
      originalRequest = body;
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      copyId = identity(await response.json());
      await route.abort("failed");
      return;
    }
    await route.continue();
  }
  const use = main.getByRole("button", {
    name: "Создать из шаблона",
    exact: true,
  });
  const useDialog = page.getByRole("dialog", { name: "Создать из шаблона" });
  await page.route(endpoint, loseResponse);
  try {
    await use.click();
    await useDialog
      .getByRole("button", { name: "Создать из шаблона", exact: true })
      .click();
    await expect(useDialog.getByRole("alert")).toBeVisible();
    expect(copyId).toBeDefined();
  } finally {
    await page.unroute(endpoint, loseResponse);
  }
  if (!copyId) throw new Error("Missing committed template order");
  expect(copyId).not.toBe(id);
  await page.reload();
  await use.click();
  const replay = page.waitForRequest(
    (request) =>
      request.url().endsWith("/api/auth/orders") && request.method() === "POST",
  );
  await useDialog
    .getByRole("button", { name: "Создать из шаблона", exact: true })
    .click();
  expect((await replay).postDataJSON()).toEqual(originalRequest);
  await expect(page).toHaveURL(`/orders/${copyId}/edit`);
  await expect(main.getByLabel("Адрес объекта", { exact: true })).toHaveValue(
    snapshot.address,
  );
  const read = await command({ action: "read-draft", id: copyId });
  expect(read.status()).toBe(200);
  expect(await read.json()).toMatchObject({ revision: 0, snapshot });
  await page.goto("/orders/templates");
  await page.setViewportSize({ width: 375, height: 812 });
  await expectNoHorizontalOverflow(page);
  await expectAccessible(page);
  await main
    .getByRole("button", { name: "Удалить шаблон", exact: true })
    .click();
  const remove = page.getByRole("dialog", { name: "Удалить шаблон" });
  await remove
    .getByRole("button", { name: "Удалить шаблон", exact: true })
    .click();
  await expect(
    main.getByText("Шаблонов пока нет.", { exact: false }),
  ).toBeVisible();
  const retained = await command({ action: "read-draft", id: copyId });
  expect(retained.status()).toBe(200);
  expect(await retained.json()).toMatchObject({ snapshot });
}
