import { expect, type Page, type TestInfo } from "@playwright/test";
import { captureWorkspace } from "./workspace-preview";

async function createCalendarEquipment(page: Page) {
  const response = await page.request.post("/api/auth/fleet", {
    headers: { origin: "http://127.0.0.1:3110" },
    data: {
      action: "equipment-create",
      categoryId: "71e20ac0-0732-4c80-8c00-000000000002",
      brand: "JCB",
      model: "3CX",
      registrationNumber: "А 123 ВС 77",
    },
  });
  expect(response.status()).toBe(200);
  const data: unknown = await response.json();
  if (
    typeof data !== "object" ||
    data === null ||
    !("equipmentId" in data) ||
    typeof data.equipmentId !== "string"
  ) {
    throw new Error("Invalid synthetic equipment response");
  }
  return data.equipmentId;
}

export async function captureCalendarPreviews(page: Page, info: TestInfo) {
  const main = page.getByRole("main");
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Expected viewport");
  await page.setViewportSize({ width: 1280, height: 800 });

  const base = "/calendar?date=2030-01-15&period=month&view=equipment";
  await page.goto(base);
  const grid = main.getByRole("region", { name: "Календарная сетка (UTC)" });
  await expect(grid).toBeVisible();
  await expect(main.getByText("На этот период нет событий.")).toBeVisible();
  await captureWorkspace(page, info, "rd07-calendar-empty");

  const equipmentId = await createCalendarEquipment(page);
  const response = await page.request.post("/api/auth/fleet", {
    headers: { origin: "http://127.0.0.1:3110" },
    data: {
      action: "unavailability-create",
      equipmentId,
      startAt: "2030-01-15T08:00:00.000+03:00",
      endAt: "2030-01-15T16:00:00.000+03:00",
      timeZone: "Europe/Moscow",
      reason: "Плановое ТО",
    },
  });
  expect(response.status(), "Create synthetic unavailability").toBe(200);
  await page.reload();
  await expect(grid.getByText(/Недоступность · JCB 3CX/)).toBeVisible();
  await expect(main.getByText("Плановое ТО", { exact: true })).toBeVisible();
  await expect(main.getByText("Europe/Moscow", { exact: true })).toBeVisible();
  await captureWorkspace(page, info, "rd07-calendar-month");

  for (const [label, period] of [
    ["Неделя", "week"],
    ["День", "day"],
  ] as const) {
    await main.getByRole("link", { name: label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`period=${period}(&|$)`));
    await expect(grid.getByText(/Недоступность · JCB 3CX/)).toBeVisible();
    await captureWorkspace(page, info, `rd07-calendar-${period}`);
  }
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(grid).toBeHidden();
    await expect(main.getByText("Плановое ТО", { exact: true })).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      )
      .toBe(true);
    await captureWorkspace(page, info, "rd07-calendar-mobile");
  } finally {
    await page.setViewportSize({ width: 1280, height: 800 });
  }
  await page.getByRole("button", { name: "Светлая тема" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Calendar");
  await expect(
    main
      .getByRole("region", { name: "Calendar grid (UTC)" })
      .getByText(/Unavailable · JCB 3CX/),
  ).toBeVisible();
  await captureWorkspace(page, info, "rd07-calendar-light-en");
  await page.setViewportSize(viewport);
}
