import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { expectAccessible, expectNoHorizontalOverflow } from "../tests/helpers";

export async function checkOrderSeries(page: Page) {
  const headers = { origin: "http://127.0.0.1:3110" };
  const command = (data: Record<string, unknown>) =>
    page.request.post("/api/auth/orders", { headers, data });
  const templateId = randomUUID();
  const date = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
  const period = {
    start: `${date}T08:00`,
    end: `${date}T16:00`,
    timeZone: "UTC",
  };
  const snapshot = {
    version: 1,
    regionIds: [],
    address: "Synthetic recurring site",
    contactName: "Synthetic private contact",
    contactPhone: "",
    contactComment: "",
    sharedSchedule: true,
    period,
    lines: [
      {
        categoryId: "",
        quantity: "1",
        period,
        unit: "HOUR",
        rateRub: "1000",
        deliveryRub: "",
        idleHourlyRub: "",
        overtimeHourlyRub: "",
        minimumMinutes: "0",
        shiftMinutes: "480",
        tripsPerUnit: "1",
      },
    ],
  };
  expect(
    (
      await command({
        action: "template-create",
        requestId: templateId,
        name: "Recurring source",
        snapshot,
      })
    ).status(),
  ).toBe(200);
  const main = page.getByRole("main");
  await page.goto("/orders");
  await main
    .getByRole("link", { name: "Регулярные заказы", exact: true })
    .click();
  await expect(page).toHaveURL("/orders/series");
  await expect(main.getByText("Регулярных заказов пока нет.")).toBeVisible();
  await main.getByRole("link", { name: "Выбрать шаблон" }).click();
  await expect(page).toHaveURL("/orders/templates");
  await main.getByRole("link", { name: "Создать регулярный заказ" }).click();
  await expect(page).toHaveURL(`/orders/series/new?templateId=${templateId}`);
  await expect(main.getByLabel("Дата начала", { exact: true })).toHaveValue(
    date,
  );
  await expect(main.getByLabel("Создавать за сколько дней")).toHaveValue("1");
  await main.getByLabel("Название серии").fill("Synthetic weekly series");
  await main.getByRole("button", { name: "Еженедельно", exact: true }).click();
  await expect(main.getByRole("group", { name: "Дни недели" })).toBeVisible();
  const weekday = new Intl.DateTimeFormat("ru", {
    weekday: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(2024, 0, 3)));
  await main.getByRole("button", { name: weekday, exact: true }).click();
  await expectAccessible(page);
  await main
    .getByRole("button", { name: "Создать регулярный заказ", exact: true })
    .click();
  await expect(page).toHaveURL(/\/orders\/series\/[0-9a-f-]{36}$/);
  const seriesId = page.url().split("/").at(-1);
  if (!seriesId) throw new Error("Missing series identity");
  await expect(
    main.getByRole("heading", { name: "Synthetic weekly series" }),
  ).toBeVisible();
  await expect(main.getByText("Активна", { exact: true })).toBeVisible();
  await expect(main.getByText("Экземпляров пока нет.")).toBeVisible();
  await expect(main.getByText(snapshot.contactName)).toHaveCount(0);
  const read = await command({
    action: "series-occurrences",
    id: seriesId,
    offset: 0,
  });
  expect(read.status()).toBe(200);
  expect(await read.json()).toMatchObject({
    series: {
      id: seriesId,
      frequency: "WEEKLY",
      weekdays: [1, 3],
      state: "ACTIVE",
      revision: 0,
    },
    items: [],
    hasMore: false,
  });
  async function change(label: string, result: string) {
    await main.getByRole("button", { name: label, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: label });
    await dialog.getByRole("button", { name: label, exact: true }).click();
    await expect(main.getByText(result, { exact: true })).toBeVisible();
  }
  await change("Приостановить", "На паузе");
  await main.getByRole("link", { name: "Изменить расписание" }).click();
  await expect(page).toHaveURL(`/orders/series/${seriesId}/edit`);
  await main.getByRole("button", { name: "Ежемесячно", exact: true }).click();
  await main.getByLabel("Число месяца").fill("31");
  await main.getByLabel("Название серии").fill("Synthetic monthly series");
  await main.getByRole("button", { name: "Сохранить расписание" }).click();
  await expect(page).toHaveURL(`/orders/series/${seriesId}`);
  await expect(
    main.getByRole("heading", { name: "Synthetic monthly series" }),
  ).toBeVisible();
  await expect(main.getByText("Ежемесячно: 31")).toBeVisible();
  await change("Возобновить", "Активна");
  await page.setViewportSize({ width: 375, height: 812 });
  await expectNoHorizontalOverflow(page);
  await expectAccessible(page);
  await change("Прекратить", "Прекращена");
  await expect(
    main.getByRole("button", { name: "Возобновить", exact: true }),
  ).toHaveCount(0);
  const final = await command({
    action: "series-occurrences",
    id: seriesId,
    offset: 0,
  });
  expect(final.status()).toBe(200);
  expect(await final.json()).toMatchObject({
    series: {
      state: "STOPPED",
      revision: 4,
      frequency: "MONTHLY",
      monthDay: 31,
      nextDate: null,
    },
    items: [],
    hasMore: false,
  });
}
