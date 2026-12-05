import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, type Page, type Route } from "@playwright/test";
import { expectAccessible, expectNoHorizontalOverflow } from "../tests/helpers";

export async function checkOrderAttachments(page: Page) {
  const response = await page.request.post("/api/auth/orders", {
    headers: { origin: "http://127.0.0.1:3110" },
    data: { action: "create-draft", requestId: randomUUID() },
  });
  expect(response.status()).toBe(200);
  const identity: unknown = await response.json();
  if (
    typeof identity !== "object" ||
    identity === null ||
    !("id" in identity) ||
    typeof identity.id !== "string"
  ) {
    throw new Error("Missing order ID");
  }
  await page.goto(`/orders/${identity.id}`);
  const section = page.getByRole("region", { name: "Вложения", exact: true });
  const input = section.getByLabel("Файл", { exact: true });
  const add = section.getByRole("button", { name: "Добавить файл" });
  await expect(section.getByText("Вложений пока нет.")).toBeVisible();
  await expect(add).toBeDisabled();
  await input.setInputFiles({
    name: "invalid.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Synthetic invalid file"),
  });
  await expect(section.getByRole("alert")).toBeVisible();
  await expect(add).toBeDisabled();

  const bytes = Buffer.from("%PDF-1.7\nSynthetic order attachment\n%%EOF");
  const fileName = "Synthetic attachment.pdf";
  await input.setInputFiles({
    name: fileName,
    mimeType: "application/pdf",
    buffer: bytes,
  });
  let upstream: number | undefined;
  async function loseResponse(route: Route) {
    const saved = await route.fetch();
    upstream = saved.status();
    await route.abort("failed");
  }
  const uploadPath = "**/api/auth/orders/attachments/upload";
  await page.route(uploadPath, loseResponse);
  try {
    await add.click();
    await expect.poll(() => upstream).toBe(200);
    await expect(section.getByRole("alert")).toContainText(
      "Результат операции не подтверждён.",
    );
    await expect(add).toBeDisabled();
  } finally {
    await page.unroute(uploadPath, loseResponse);
  }
  await section.getByRole("button", { name: "Обновить список" }).click();
  await expect(section.getByText(fileName, { exact: true })).toHaveCount(1);
  await expect(add).toBeDisabled();

  const downloadEvent = page.waitForEvent("download");
  await section.getByRole("button", { name: "Скачать", exact: true }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe("attachment.pdf");
  expect(await download.failure()).toBeNull();
  expect(await readFile(await download.path())).toEqual(bytes);

  const remove = section.getByRole("button", { name: "Удалить файл" });
  await remove.click();
  const dialog = page.getByRole("dialog", { name: "Удалить файл" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Отмена" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(section.getByText(fileName, { exact: true })).toBeVisible();

  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Missing viewport");
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await expectNoHorizontalOverflow(page);
    await expectAccessible(page);
    await remove.click();
    await dialog.getByRole("button", { name: "Удалить файл" }).click();
    await expect(section.getByText("Вложений пока нет.")).toBeVisible();
    await page.reload();
    await expect(section.getByText("Вложений пока нет.")).toBeVisible();
  } finally {
    await page.setViewportSize(viewport);
  }
}
