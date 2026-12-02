import { expect, type Page } from "@playwright/test";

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

export async function checkCalendar(page: Page) {
  const main = page.getByRole("main");
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Expected viewport");
  await page.setViewportSize({ width: 1280, height: 800 });

  const base = "/calendar?date=2030-01-15&period=month&view=equipment";
  await page.goto(base);
  await expect(page.getByRole("banner")).toHaveCount(1);
  const grid = main.getByRole("region", { name: "Календарная сетка" });
  await expect(grid).toBeVisible();
  await expect(grid).toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)");
  await expect(main.getByText("На этот период нет событий.")).toBeVisible();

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
  await expect(
    main.getByText("Часовой пояс аккаунта: Europe/Moscow"),
  ).toBeVisible();

  for (const [label, period] of [
    ["Неделя", "week"],
    ["День", "day"],
  ] as const) {
    await main.getByRole("link", { name: label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`period=${period}(&|$)`));
    await expect(grid.getByText(/Недоступность · JCB 3CX/)).toBeVisible();
  }
  const timedEvent = grid.getByRole("button", {
    name: /Недоступность · JCB 3CX/,
  });
  await expect(timedEvent).toHaveClass(/orvano-calendar-event/);
  await expect(timedEvent).toContainText("08:00");
  await expect(timedEvent).toContainText("16:00");
  const filters = main.getByRole("region", { name: "Фильтры" });
  await filters.getByRole("link", { name: /Резерв техники/ }).click();
  await expect(grid.getByText(/Недоступность · JCB 3CX/)).toHaveCount(0);
  await expect(
    main.getByText("Нет событий по выбранным фильтрам."),
  ).toBeVisible();
  await filters.getByRole("link", { name: /Все события/ }).click();
  await expect(grid.getByText(/Недоступность · JCB 3CX/)).toBeVisible();
  await filters
    .getByRole("searchbox", { name: "Поиск по ресурсу" })
    .fill("CAT");
  await filters.getByRole("button", { name: "Найти" }).click();
  await expect(
    main.getByText("Нет событий по выбранным фильтрам."),
  ).toBeVisible();
  await filters.getByRole("link", { name: "Сбросить фильтры событий" }).click();
  await expect(grid.getByText(/Недоступность · JCB 3CX/)).toBeVisible();
  const mini = main.getByRole("region", { name: "Выбор даты календаря" });
  await mini.getByRole("button", { name: /16 января 2030/ }).click();
  await expect(page).toHaveURL(/date=2030-01-16&period=day/);
  await expect(main.getByText("На этот период нет событий.")).toBeVisible();
  await mini.getByRole("button", { name: /15 января 2030/ }).click();
  await expect(page).toHaveURL(/date=2030-01-15&period=day/);
  await expect(grid.getByText(/Недоступность · JCB 3CX/)).toBeVisible();
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByRole("banner")).toHaveCount(1);
    await expect(grid).toBeHidden();
    const panel = main.getByRole("button", { name: "Дата и фильтры" });
    await expect(panel).toHaveAttribute("aria-expanded", "false");
    await expect(mini).toBeHidden();
    await panel.click();
    await expect(mini).toBeVisible();
    await expect(filters).toBeVisible();
    await page.setViewportSize({ width: 320, height: 640 });
    await expect(mini).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      )
      .toBe(true);
    await panel.click();
    await expect(mini).toBeHidden();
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
  } finally {
    await page.setViewportSize({ width: 1280, height: 800 });
  }
  await main.getByRole("button", { name: "Выбрать технику" }).click();
  const picker = page.getByRole("dialog", { name: "Выбрать технику" });
  await expect(picker.getByRole("button", { name: /JCB 3CX/ })).toBeVisible();
  await picker.getByRole("button", { name: /JCB 3CX/ }).click();
  await expect(page).toHaveURL(new RegExp(`resource=${equipmentId}$`));
  await expect(grid.getByText(/Недоступность · JCB 3CX/)).toBeVisible();
  await grid.getByText(/Недоступность · JCB 3CX/).click();
  const existing = main
    .getByRole("listitem")
    .filter({ hasText: "Плановое ТО" });
  await expect(existing).toBeFocused();
  await grid
    .getByRole("button", { name: /Недоступность · JCB 3CX/ })
    .press("Enter");
  await expect(existing).toBeFocused();
  await main
    .getByRole("button", { name: "Запланировать недоступность" })
    .click();
  const form = page.getByRole("dialog", {
    name: "Запланировать недоступность",
  });
  await expect(form.getByLabel("Часовой пояс объекта")).toHaveCount(0);
  await expect(
    form.getByText("Часовой пояс аккаунта: Europe/Moscow"),
  ).toBeVisible();
  await form.getByLabel("Причина (необязательно)").fill("Дополнительное ТО");
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(form).toBeVisible();
    await expect(form.getByLabel("Начало", { exact: true })).toBeVisible();
    await expect
      .poll(() =>
        form.evaluate((element) => element.scrollWidth <= element.clientWidth),
      )
      .toBe(true);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      )
      .toBe(true);
    await page.setViewportSize({ width: 320, height: 640 });
    await expect
      .poll(() =>
        form.evaluate((element) => element.scrollWidth <= element.clientWidth),
      )
      .toBe(true);
  } finally {
    await page.setViewportSize({ width: 1280, height: 800 });
  }
  await form
    .getByRole("button", { name: "Запланировать недоступность" })
    .click();
  await expect(form.getByRole("alert")).toContainText(
    "Период конфликтует с существующей занятостью или состоянием техники.",
  );
  await form.getByLabel("Начало", { exact: true }).fill("2030-01-15T17:00");
  await form.getByLabel("Окончание", { exact: true }).fill("2030-01-15T18:00");
  await form
    .getByRole("button", { name: "Запланировать недоступность" })
    .click();
  await expect(form).toHaveCount(0);
  const added = main
    .getByRole("listitem")
    .filter({ hasText: "Дополнительное ТО" });
  await expect(added).toBeVisible();
  await added.getByRole("button", { name: "Снять недоступность" }).click();
  const release = page.getByRole("dialog", { name: "Снять недоступность" });
  await expect(release).toBeVisible();
  await release.getByRole("button", { name: "Снять недоступность" }).click();
  await expect(added).toHaveCount(0);
  await expect(existing).toBeVisible();
  await page.goto(`/equipment/${equipmentId}`);
  await main.getByRole("link", { name: "Открыть календарь" }).click();
  await expect(page).toHaveURL(
    `/calendar?view=equipment&resource=${equipmentId}`,
  );
  await expect(main.getByRole("button", { name: /JCB 3CX/ })).toBeVisible();
  await page.goto(base);
  await expect(grid.getByText(/Недоступность · JCB 3CX/)).toBeVisible();
  await expect(page.getByRole("banner")).toHaveCount(1);
  await page.getByRole("button", { name: "Светлая тема" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(grid).toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Calendar");
  await expect(
    main
      .getByRole("region", { name: "Calendar grid" })
      .getByText(/Unavailable · JCB 3CX/),
  ).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(
    main.getByRole("region", { name: "Calendar grid" }),
  ).toBeHidden();
  await expect(
    main.getByText("Scheduled maintenance", { exact: true }),
  ).toHaveCount(0);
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
  await page.setViewportSize(viewport);

  const profileResponse = await page.request.get("/api/auth/profile");
  expect(profileResponse.status()).toBe(200);
  const profile: unknown = await profileResponse.json();
  if (
    typeof profile !== "object" ||
    profile === null ||
    !("firstName" in profile) ||
    !("lastName" in profile) ||
    !("birthDate" in profile) ||
    typeof profile.firstName !== "string" ||
    typeof profile.lastName !== "string" ||
    typeof profile.birthDate !== "string"
  ) {
    throw new Error("Invalid synthetic profile response");
  }
  const { firstName, lastName, birthDate } = profile;
  async function changeZone(timeZone: string) {
    const response = await page.request.post("/api/auth/profile/settings", {
      headers: { origin: "http://127.0.0.1:3110" },
      data: {
        firstName,
        lastName,
        birthDate,
        timeZone,
      },
    });
    expect(response.status()).toBe(200);
  }
  await expect(existing.locator("time").first()).toContainText("08:00");
  const originalStart = await existing
    .locator("time")
    .first()
    .getAttribute("datetime");
  await changeZone("Europe/Stockholm");
  try {
    await page.reload();
    await expect(
      main.getByText("Account time zone: Europe/Stockholm"),
    ).toBeVisible();
    await expect(existing.locator("time").first()).toContainText("06:00");
    if (originalStart === null) throw new Error("Expected event instant");
    await expect(existing.locator("time").first()).toHaveAttribute(
      "datetime",
      originalStart,
    );
  } finally {
    await changeZone("Europe/Moscow");
  }
}
