import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, type Page, type Route } from "@playwright/test";
import { expectAccessible, expectNoHorizontalOverflow } from "../tests/helpers";

export async function checkOrderArchive(page: Page) {
  const headers = { origin: "http://127.0.0.1:3110" };
  const command = (data: Record<string, unknown>) =>
    page.request.post("/api/auth/orders", { headers, data });
  const created = await command({
    action: "create-draft",
    requestId: randomUUID(),
  });
  expect(created.status()).toBe(200);
  const identity: unknown = await created.json();
  if (
    typeof identity !== "object" ||
    identity === null ||
    !("id" in identity) ||
    typeof identity.id !== "string"
  ) {
    throw new Error("Missing order ID");
  }
  const id = identity.id;
  const href = `/orders/${id}`;
  const snapshot = {
    version: 1,
    regionIds: [],
    address: "Unfinished archive address",
    contactName: "",
    contactPhone: "",
    contactComment: "",
    sharedSchedule: true,
    period: { start: "2030-01-15T08:00", end: "", timeZone: "Europe/Moscow" },
    lines: [],
  };
  expect(
    (
      await command({
        action: "save-draft",
        id,
        revision: 0,
        snapshot,
      })
    ).status(),
  ).toBe(200);
  const note = "Synthetic archived note";
  expect(
    (
      await command({
        action: "note-create",
        id,
        requestId: randomUUID(),
        body: note,
      })
    ).status(),
  ).toBe(200);
  async function expectSingleStoredNote() {
    const response = await command({ action: "notes", id });
    expect(response.status()).toBe(200);
    expect(await response.json()).toMatchObject({
      items: [expect.objectContaining({ body: note })],
      hasMore: false,
    });
  }
  await expectSingleStoredNote();
  const label = await command({
    action: "label-create",
    name: "Synthetic archive label",
    color: "BLUE",
  });
  expect(label.status()).toBe(200);
  const labeled: unknown = await label.json();
  if (
    typeof labeled !== "object" ||
    labeled === null ||
    !("label" in labeled) ||
    typeof labeled.label !== "object" ||
    labeled.label === null ||
    !("id" in labeled.label) ||
    typeof labeled.label.id !== "string"
  ) {
    throw new Error("Missing label ID");
  }
  expect(
    (
      await command({
        action: "label-set",
        id,
        labelId: labeled.label.id,
        assigned: true,
      })
    ).status(),
  ).toBe(200);
  const fileId = randomUUID();
  const fileName = "Synthetic archive.pdf";
  const bytes = Buffer.from("%PDF-1.7\nSynthetic archived file\n%%EOF");
  const file = await page.request.post("/api/auth/orders/attachments/upload", {
    headers,
    data: {
      orderId: id,
      id: fileId,
      fileName,
      contentType: "application/pdf",
      base64: bytes.toString("base64"),
    },
  });
  expect(file.status()).toBe(200);

  await page.goto(href);
  const main = page.getByRole("main");
  const archive = main.getByRole("button", { name: "В архив", exact: true });
  const edit = main.getByRole("link", { name: "Редактировать", exact: true });
  const dialog = page.getByRole("dialog", { name: "Перенести заказ в архив?" });
  await archive.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Отмена" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(archive).toBeFocused();
  await expect(edit).toBeVisible();

  // An unsuccessful write with unchanged revision must not lock the UI forever.
  async function rejectTransition(route: Route) {
    const body: unknown = route.request().postDataJSON();
    if (
      typeof body === "object" &&
      body !== null &&
      "action" in body &&
      body.action === "archive-set"
    ) {
      await route.fulfill({ status: 409, json: { code: "ORDER_CONFLICT" } });
      return;
    }
    await route.continue();
  }
  await page.route("**/api/auth/orders", rejectTransition);
  try {
    await archive.click();
    await dialog.getByRole("button", { name: "В архив", exact: true }).click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Обновить карточку" }),
    ).toBeVisible();
  } finally {
    await page.unroute("**/api/auth/orders", rejectTransition);
  }
  await dialog.getByRole("button", { name: "Обновить карточку" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(archive).toBeEnabled();
  await archive.click();
  await dialog.getByRole("button", { name: "В архив", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const restore = main.getByRole("button", {
    name: "Восстановить",
    exact: true,
  });
  await expect(restore).toBeVisible();
  await expect(edit).toHaveCount(0);
  await expect(
    main.getByText("Архивный заказ доступен только для просмотра."),
  ).toBeVisible();
  const notes = main.getByRole("region", { name: "Внутренние заметки" });
  await expect(notes).toHaveCount(1);
  await expect(notes.getByText(note, { exact: true })).toHaveCount(1);
  await expect(notes.getByText(note, { exact: true })).toBeVisible();
  await expectSingleStoredNote();
  await expect(notes.getByLabel("Текст заметки")).toHaveCount(0);
  await expect(
    notes.getByRole("button", { name: "Действия заметки" }),
  ).toHaveCount(0);
  const labels = main.getByRole("region", { name: "Метки", exact: true });
  await expect(labels.getByText("Synthetic archive label")).toBeVisible();
  await expect(labels.getByRole("button")).toHaveCount(0);
  const files = main.getByRole("region", { name: "Вложения", exact: true });
  await expect(files).toHaveCount(1);
  await expect(files.getByText(fileName, { exact: true })).toBeVisible();
  await expect(files.getByRole("button", { name: "Удалить файл" })).toHaveCount(
    0,
  );
  await expect(files.getByLabel("Файл", { exact: true })).toHaveCount(0);
  const downloadEvent = page.waitForEvent("download");
  await files.getByRole("button", { name: "Скачать", exact: true }).click();
  const download = await downloadEvent;
  expect(await download.failure()).toBeNull();
  expect(await readFile(await download.path())).toEqual(bytes);
  const history = main.getByRole("region", { name: "История действий" });
  await expect(history.getByRole("listitem").first()).toContainText(
    "Заказ перенесён в архив",
  );
  await expectAccessible(page);
  await page.goto(`${href}/edit`);
  await expect(page).toHaveURL(href);
  await expect(restore).toBeVisible();
  await main.getByRole("link", { name: "Назад", exact: true }).click();
  await expect(page).toHaveURL("/orders?archived=true");
  const row = main.locator(`a[href="${href}"]:visible`);
  await expect(row).toHaveCount(1);
  await main.getByRole("link", { name: "Все", exact: true }).click();
  await expect(row).toHaveCount(0);
  await main.getByRole("link", { name: "Архив", exact: true }).click();
  await expect(row).toHaveCount(1);

  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Missing viewport");
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await expectNoHorizontalOverflow(page);
    await row.click();
    await expect(restore).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await restore.click();
    const confirm = page.getByRole("dialog", {
      name: "Восстановить заказ из архива?",
    });
    await expectAccessible(page);
    await confirm.getByRole("button", { name: "Восстановить" }).click();
    await expect(confirm).toHaveCount(0);
    await expect(edit).toBeVisible();
    await expect(history.getByRole("listitem").first()).toContainText(
      "Заказ восстановлен из архива",
    );
    await expect(notes).toHaveCount(1);
    await expect(notes.getByText(note, { exact: true })).toHaveCount(1);
    await expect(notes.getByText(note, { exact: true })).toBeVisible();
    await expectSingleStoredNote();
    await expect(files).toHaveCount(1);
    await expect(files.getByText(fileName, { exact: true })).toBeVisible();
    const restored = await command({ action: "read-draft", id });
    expect(restored.status()).toBe(200);
    expect(await restored.json()).toMatchObject({ revision: 3, snapshot });
    await main.getByRole("link", { name: "Назад", exact: true }).click();
    await expect(page).toHaveURL("/orders");
    await expect(row).toHaveCount(1);
    await main.getByRole("link", { name: "Архив", exact: true }).click();
    await expect(main.getByText("Архив пока пуст.")).toBeVisible();
  } finally {
    await page.setViewportSize(viewport);
  }
}
