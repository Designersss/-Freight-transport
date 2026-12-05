import { randomUUID } from "node:crypto";
import { expect, type Page, type Route } from "@playwright/test";
import { expectAccessible, expectNoHorizontalOverflow } from "../tests/helpers";

function identity(value: unknown): string {
  if (
    typeof value !== "object" ||
    value === null ||
    !("id" in value) ||
    typeof value.id !== "string"
  ) {
    throw new Error("Missing order identity");
  }
  return value.id;
}

export async function checkOrderDuplicate(page: Page) {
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
    address: "Synthetic duplicate address",
    contactName: "",
    contactPhone: "",
    contactComment: "",
    sharedSchedule: true,
    period: { start: "2030-01-15T08:00", end: "", timeZone: "Europe/Moscow" },
    lines: [],
  };
  const saved = await command({
    action: "save-draft",
    id,
    revision: 0,
    snapshot,
  });
  expect(saved.status()).toBe(200);
  const href = `/orders/${id}`;
  const main = page.getByRole("main");
  const trigger = main.getByRole("button", {
    name: "Дублировать",
    exact: true,
  });
  const dialog = page.getByRole("dialog", { name: "Создать копию заказа?" });
  await page.goto(href);
  await trigger.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Отмена", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  let originalRequest: unknown;
  let copyId: string | undefined;
  const endpoint = "**/api/auth/orders";
  async function loseResponse(route: Route) {
    const body: unknown = route.request().postDataJSON();
    if (
      typeof body === "object" &&
      body !== null &&
      "action" in body &&
      body.action === "duplicate"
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
  await page.route(endpoint, loseResponse);
  try {
    await trigger.click();
    await dialog
      .getByRole("button", { name: "Дублировать", exact: true })
      .click();
    await expect(
      dialog.getByRole("button", { name: "Повторить запрос" }),
    ).toBeVisible();
    expect(copyId).toBeDefined();
    expect(copyId).not.toBe(id);
  } finally {
    await page.unroute(endpoint, loseResponse);
  }
  if (!copyId) throw new Error("Missing committed copy");
  await page.reload();
  await trigger.click();
  await expect(
    dialog.getByRole("button", { name: "Повторить запрос" }),
  ).toBeVisible();
  const replay = page.waitForRequest((request) => {
    if (
      !request.url().endsWith("/api/auth/orders") ||
      request.method() !== "POST"
    )
      return false;
    const body: unknown = request.postDataJSON();
    return (
      typeof body === "object" &&
      body !== null &&
      "action" in body &&
      body.action === "duplicate"
    );
  });
  await dialog.getByRole("button", { name: "Повторить запрос" }).click();
  expect((await replay).postDataJSON()).toEqual(originalRequest);
  await expect(page).toHaveURL(`/orders/${copyId}/edit`);
  const original = await command({ action: "read-draft", id });
  expect(original.status()).toBe(200);
  expect(await original.json()).toMatchObject({ revision: 1, snapshot });
  const copy = await command({ action: "read-draft", id: copyId });
  expect(copy.status()).toBe(200);
  expect(await copy.json()).toMatchObject({ revision: 0, snapshot });
  const list = await command({ action: "list", offset: 0 });
  expect(list.status()).toBe(200);
  const listed: unknown = await list.json();
  expect(listed).toMatchObject({
    items: expect.arrayContaining([
      expect.objectContaining({ id }),
      expect.objectContaining({ id: copyId }),
    ]),
  });
  if (
    typeof listed !== "object" ||
    listed === null ||
    !("items" in listed) ||
    !Array.isArray(listed.items)
  )
    throw new Error("Missing order list");
  expect(listed.items).toHaveLength(2);
  const archived = await command({
    action: "archive-set",
    id,
    revision: 1,
    archived: true,
  });
  expect(archived.status()).toBe(200);
  await page.goto(href);
  await trigger.click();
  await expect(dialog).toBeVisible();
  await expectAccessible(page);
  await dialog
    .getByRole("button", { name: "Дублировать", exact: true })
    .click();
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+\/edit$/);
  expect(page.url()).not.toContain(copyId);
  expect(page.url()).not.toContain(id);
  await expectNoHorizontalOverflow(page);
  const source = await command({ action: "read", id });
  expect(source.status()).toBe(200);
  expect(await source.json()).toMatchObject({
    order: { revision: 2, archivedAt: expect.any(String) },
  });
}
