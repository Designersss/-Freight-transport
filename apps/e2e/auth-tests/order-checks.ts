import { randomUUID } from "node:crypto";
import { expect, type Page, type Route } from "@playwright/test";
import { expectAccessible, expectNoHorizontalOverflow } from "../tests/helpers";

async function prepareOrderCompany(page: Page) {
  const company = await page.request.get("/api/auth/company");
  expect(company.status()).toBe(200);
  const companyData: unknown = await company.json();
  if (
    typeof companyData !== "object" ||
    companyData === null ||
    !("regions" in companyData) ||
    !Array.isArray(companyData.regions)
  ) {
    throw new Error("Missing synthetic company regions");
  }
  const region: unknown = companyData.regions[0];
  if (
    typeof region !== "object" ||
    region === null ||
    !("id" in region) ||
    typeof region.id !== "string"
  ) {
    throw new Error("Missing synthetic region");
  }
  const regionId = region.id;
  const categoryId = "71e20ac0-0732-4c80-8c00-000000000002";
  const headers = { origin: "http://127.0.0.1:3110" };
  const machine = await page.request.post("/api/auth/fleet", {
    headers,
    data: {
      action: "equipment-create",
      categoryId,
      brand: "JCB",
      model: "3CX",
      registrationNumber: "Order test machine",
    },
  });
  expect(machine.status()).toBe(200);
  return { regionId, categoryId, headers };
}

export async function checkOrderReads(page: Page) {
  const main = page.getByRole("main");
  await page.goto("/orders");
  await expect(
    main.getByRole("heading", { name: "Заказы", exact: true }),
  ).toBeVisible();
  await expect(main.getByText("Заказов пока нет.")).toBeVisible();

  const { regionId, categoryId, headers } = await prepareOrderCompany(page);
  async function save(submit: boolean, address: string) {
    const created = await page.request.post("/api/auth/orders", {
      headers,
      data: { action: "create-draft", requestId: randomUUID() },
    });
    expect(created.status()).toBe(200);
    const identity: unknown = await created.json();
    if (
      typeof identity !== "object" ||
      identity === null ||
      !("id" in identity) ||
      typeof identity.id !== "string"
    ) {
      throw new Error("Missing server order ID");
    }
    const response = await page.request.post("/api/auth/orders", {
      headers,
      data: {
        action: "save",
        input: {
          id: identity.id,
          source: "COMPANY",
          revision: 0,
          submit,
          regionId,
          address,
          contactPhone: "Synthetic private contact",
          sharedSchedule: true,
          lines: [
            {
              categoryId,
              quantity: 2,
              period: {
                startAt: "2030-01-15T08:00:00.000+03:00",
                endAt: "2030-01-15T16:00:00.000+03:00",
                timeZone: "Europe/Moscow",
              },
              tariff: { unit: "HOUR", rateRub: "1000.50" },
            },
          ],
        },
      },
    });
    expect(response.status()).toBe(200);
    return identity.id;
  }
  const id = await save(true, "Synthetic order address");
  await save(false, "Synthetic draft address");

  await page.reload();
  await expect(
    main.getByRole("link", { name: "Synthetic order address" }),
  ).toBeVisible();
  await expect(main.getByText("Synthetic private contact")).toHaveCount(0);
  await main.getByRole("link", { name: "Черновики", exact: true }).click();
  await expect(page).toHaveURL("/orders?status=DRAFT");
  await expect(
    main.getByRole("link", { name: "Synthetic draft address" }),
  ).toBeVisible();
  await expect(
    main.getByRole("link", { name: "Synthetic order address" }),
  ).toHaveCount(0);
  await main.getByRole("link", { name: "Поданные", exact: true }).click();
  await expect(page).toHaveURL("/orders?status=SUBMITTED");
  const row = main
    .getByRole("row")
    .filter({ hasText: "Synthetic order address" });
  await expect(row).toBeVisible();
  const amount = row.getByRole("cell").filter({ hasText: /16\s*008,00/ });
  await amount.scrollIntoViewIfNeeded();
  const box = await amount.boundingBox();
  if (!box) throw new Error("Missing order amount cell");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page).toHaveURL(`/orders/${id}`);
  await expect(
    main.getByRole("heading", { name: "Synthetic order address" }),
  ).toBeVisible();
  await expect(main.getByText("Synthetic private contact")).toBeVisible();
  await expect(main.getByText("Europe/Moscow", { exact: true })).toBeVisible();
  const history = main.getByRole("region", { name: "История действий" });
  await expect(history.getByRole("listitem")).toHaveCount(2);
  await expect(history.getByRole("listitem").nth(0)).toContainText(
    "Заказ подан",
  );
  await expect(history.getByRole("listitem").nth(1)).toContainText(
    "Черновик создан",
  );
  await expect(
    history.getByRole("button", { name: "Показать ещё" }),
  ).toHaveCount(0);
  const notes = main.getByRole("region", { name: "Внутренние заметки" });
  await expect(notes.getByText("Заметок пока нет.")).toBeVisible();
  const noteBody = notes.getByLabel("Текст заметки", { exact: true });
  const noteText = "Synthetic internal note";
  let noteStatus: number | undefined;
  async function loseNoteResponse(route: Route) {
    const body: unknown = route.request().postDataJSON();
    if (
      noteStatus === undefined &&
      typeof body === "object" &&
      body !== null &&
      "action" in body &&
      body.action === "note-create"
    ) {
      const response = await route.fetch();
      noteStatus = response.status();
      await route.abort("failed");
      return;
    }
    await route.continue();
  }
  await page.route("**/api/auth/orders", loseNoteResponse);
  try {
    await noteBody.fill(noteText);
    await notes.getByRole("button", { name: "Добавить заметку" }).click();
    await expect(
      notes.getByRole("button", { name: "Повторить отправку" }),
    ).toBeVisible();
    expect(noteStatus).toBe(200);
    await expect(noteBody).toHaveValue(noteText);
  } finally {
    await page.unroute("**/api/auth/orders", loseNoteResponse);
  }
  await notes.getByRole("button", { name: "Повторить отправку" }).click();
  await expect(noteBody).toHaveValue("");
  await expect(notes.getByRole("listitem")).toHaveCount(1);
  await expect(notes.getByRole("listitem")).toContainText(noteText);
  await expect(history.getByRole("listitem")).toHaveCount(2);
  await expectNoHorizontalOverflow(page);
  await expect(page).toHaveTitle("Orvano");
  await expect(
    page.getByRole("button", { name: /Меню аккаунта/ }),
  ).toHaveAccessibleName(/Test\s+Owner.*Меню аккаунта/);
  await expectAccessible(page);

  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Missing test viewport");
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.reload();
    await expect(
      main.getByRole("heading", { name: "Synthetic order address" }),
    ).toBeVisible();
    await expect(history.getByRole("listitem")).toHaveCount(2);
    await expect(notes.getByRole("listitem")).toHaveCount(1);
    await expect(notes.getByRole("listitem")).toContainText(noteText);
    const actions = notes.getByRole("button", { name: "Действия заметки" });
    await actions.click();
    await page.getByRole("button", { name: "Редактировать заметку" }).click();
    const edit = page.getByRole("dialog", { name: "Редактировать заметку" });
    const text = edit.getByLabel("Текст заметки");
    await expect(text).toHaveValue(noteText);
    await text.fill("Edited internal note");
    await edit.getByRole("button", { name: "Сохранить", exact: true }).click();
    await expect(edit).toHaveCount(0);
    await expect(notes.getByRole("listitem")).toContainText(
      "Edited internal note",
    );
    await expect(notes.getByRole("listitem")).toContainText("Изменено");
    await actions.click();
    await page.getByRole("button", { name: "Удалить заметку" }).click();
    const remove = page.getByRole("dialog", { name: "Удалить заметку" });
    await remove.getByRole("button", { name: "Отмена", exact: true }).click();
    await expect(remove).toHaveCount(0);
    await expect(notes.getByRole("listitem")).toHaveCount(1);
    await actions.click();
    await page.getByRole("button", { name: "Удалить заметку" }).click();
    await remove.getByRole("button", { name: "Удалить", exact: true }).click();
    await expect(remove).toHaveCount(0);
    await expect(notes.getByText("Заметок пока нет.")).toBeVisible();
    await page.reload();
    await expect(notes.getByText("Заметок пока нет.")).toBeVisible();
    await expect(history.getByRole("listitem")).toHaveCount(2);
    await expectNoHorizontalOverflow(page);
    await main.getByRole("link", { name: "Назад", exact: true }).click();
    await expect(page).toHaveURL("/orders");
    await expect(
      main.getByRole("link", { name: "Synthetic order address" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
  } finally {
    await page.setViewportSize(viewport);
  }
  await page.goto(`/orders/${randomUUID()}`);
  await expect(main.getByText("Заказ не найден или недоступен.")).toBeVisible();
  await expect(main.getByText("Synthetic private contact")).toHaveCount(0);
}

export async function checkOrderDraftRecovery(page: Page) {
  const main = page.getByRole("main");
  const headers = { origin: "http://127.0.0.1:3110" };
  await page.goto("/orders");
  await main.getByRole("link", { name: "Создать заказ", exact: true }).click();
  await expect(page).toHaveURL("/orders/new");
  await expect(main.getByLabel("Адрес объекта", { exact: true })).toBeEnabled();
  await main.getByLabel("Адрес объекта", { exact: true }).fill("Partial draft");
  await main.getByLabel("Ставка, ₽", { exact: true }).fill("1000,");
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}\/edit$/);
  const autosaveStatus = main.getByRole("status", {
    name: "Автосохранение",
  });
  await expect(autosaveStatus).toHaveText("Все изменения сохранены");
  await expect(main.getByLabel("Ставка, ₽", { exact: true })).toHaveValue(
    "1000,",
  );
  async function limitDraftSave(route: Route) {
    const body: unknown = route.request().postDataJSON();
    if (
      typeof body === "object" &&
      body !== null &&
      "action" in body &&
      body.action === "save-draft"
    ) {
      await route.fulfill({
        status: 429,
        contentType: "application/json",
        body: JSON.stringify({ code: "RATE_LIMITED" }),
      });
      return;
    }
    await route.continue();
  }
  await page.route("**/api/auth/orders", limitDraftSave);
  try {
    await main.getByLabel("Ставка, ₽", { exact: true }).fill("1001,");
    await expect(autosaveStatus).toHaveText("Автосохранение приостановлено");
    await expect(
      main.getByRole("button", { name: "Повторить сохранение" }),
    ).toBeEnabled();
  } finally {
    await page.unroute("**/api/auth/orders", limitDraftSave);
  }
  await main.getByRole("button", { name: "Повторить сохранение" }).click();
  await expect(autosaveStatus).toHaveText("Все изменения сохранены");
  await page.reload();
  await expect(main.getByLabel("Ставка, ₽", { exact: true })).toHaveValue(
    "1001,",
  );
  await expect(main.getByLabel("Адрес объекта", { exact: true })).toHaveValue(
    "Partial draft",
  );

  const partialEditUrl = page.url();
  await main.getByLabel("Ставка, ₽", { exact: true }).fill("1002,");
  await main.getByRole("link", { name: "Назад", exact: true }).click();
  const leaveDialog = page.getByRole("dialog", {
    name: "Несохранённые изменения",
  });
  await expect(leaveDialog).toBeVisible();
  await leaveDialog.getByRole("button", { name: "Остаться" }).click();
  await expect(page).toHaveURL(partialEditUrl);
  await expect(main.getByLabel("Ставка, ₽", { exact: true })).toHaveValue(
    "1002,",
  );
  await expect(autosaveStatus).toHaveText("Все изменения сохранены");
  await main.getByRole("link", { name: "Назад", exact: true }).click();
  await expect(page).toHaveURL(partialEditUrl.replace(/\/edit$/, ""));
  await expect(leaveDialog).toHaveCount(0);
  await main.getByRole("link", { name: "Редактировать", exact: true }).click();
  await expect(page).toHaveURL(partialEditUrl);
  const partialId = new URL(partialEditUrl).pathname.split("/").at(-2);
  if (!partialId) throw new Error("Missing partial draft ID");
  const readDraft = { action: "read-draft", id: partialId };
  const draftResponse = await page.request.post("/api/auth/orders", {
    headers,
    data: readDraft,
  });
  expect(draftResponse.status()).toBe(200);
  const draftData: unknown = await draftResponse.json();
  if (
    typeof draftData !== "object" ||
    draftData === null ||
    !("revision" in draftData) ||
    typeof draftData.revision !== "number" ||
    !("snapshot" in draftData) ||
    typeof draftData.snapshot !== "object" ||
    draftData.snapshot === null
  ) {
    throw new Error("Missing saved draft snapshot");
  }
  const competingSnapshot = {
    ...draftData.snapshot,
    address: "Competing draft edit",
  };
  const competing = await page.request.post("/api/auth/orders", {
    headers,
    data: {
      action: "save-draft",
      id: partialId,
      revision: draftData.revision,
      snapshot: competingSnapshot,
    },
  });
  expect(competing.status()).toBe(200);
  await main
    .getByLabel("Адрес объекта", { exact: true })
    .fill("Stale local edit");
  await expect(
    main.getByRole("button", { name: "Проверить сохранение" }),
  ).toBeVisible();
  await main.getByRole("button", { name: "Проверить сохранение" }).click();
  await expect(main.getByLabel("Адрес объекта", { exact: true })).toHaveValue(
    "Stale local edit",
  );
  await main.getByRole("link", { name: "Открыть актуальную карточку" }).click();
  await expect(leaveDialog).toBeVisible();
  await leaveDialog.getByRole("button", { name: "Выйти", exact: true }).click();
  await expect(
    main.getByRole("heading", { name: "Competing draft edit" }),
  ).toBeVisible();
  const actualDraft = await page.request.post("/api/auth/orders", {
    headers,
    data: readDraft,
  });
  expect(actualDraft.status()).toBe(200);
  expect(await actualDraft.json()).toMatchObject({
    revision: draftData.revision + 1,
    snapshot: competingSnapshot,
  });
  await main.getByRole("link", { name: "Назад", exact: true }).click();
  await expect(page).toHaveURL("/orders");

  await main.getByRole("link", { name: "Создать заказ", exact: true }).click();
  await expect(page).toHaveURL("/orders/new");
  await expect(main.getByLabel("Адрес объекта", { exact: true })).toBeEnabled();
  await main.getByLabel("Адрес объекта", { exact: true }).fill("Leave draft");
  await main.getByRole("link", { name: "Назад", exact: true }).click();
  await expect(leaveDialog).toBeVisible();
  await leaveDialog.getByRole("button", { name: "Выйти", exact: true }).click();
  await expect(page).toHaveURL("/orders");
  await main.getByRole("link", { name: "Создать заказ", exact: true }).click();
  await expect(page).toHaveURL("/orders/new");
  await expect(
    main.getByRole("heading", { name: "Создать заказ", exact: true }),
  ).toBeVisible();
  await expect(main.getByLabel("Адрес объекта", { exact: true })).toBeEnabled();
  await expect(main.getByLabel("Адрес объекта", { exact: true })).toHaveValue(
    "",
  );
}

export async function checkOrderSubmission(page: Page) {
  const main = page.getByRole("main");
  const { regionId, headers } = await prepareOrderCompany(page);
  const autosaveStatus = main.getByRole("status", { name: "Автосохранение" });
  await page.goto("/orders");
  await main.getByRole("link", { name: "Создать заказ", exact: true }).click();
  await expect(page).toHaveURL("/orders/new");
  await expect(
    main.getByRole("heading", { name: "Создать заказ", exact: true }),
  ).toBeVisible();
  await main
    .getByLabel("Адрес объекта", { exact: true })
    .fill("Order form initial draft");
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}\/edit$/);
  await expect(autosaveStatus).toHaveText("Все изменения сохранены");
  await main.getByRole("button", { name: "Регион", exact: true }).click();
  await page.getByRole("textbox", { name: "Поиск региона" }).fill("Москва");
  await page.getByRole("button", { name: "Москва", exact: true }).click();
  const catalog = await page.request.post("/api/auth/orders", {
    headers,
    data: { action: "categories", regionId, offset: 0 },
  });
  expect(catalog.status()).toBe(200);
  const catalogData: unknown = await catalog.json();
  if (
    typeof catalogData !== "object" ||
    catalogData === null ||
    !("items" in catalogData) ||
    !Array.isArray(catalogData.items)
  ) {
    throw new Error("Missing order category fixture");
  }
  const category: unknown = catalogData.items[0];
  if (
    typeof category !== "object" ||
    category === null ||
    !("nameRu" in category) ||
    typeof category.nameRu !== "string"
  ) {
    throw new Error("Missing order category label");
  }
  await main.getByRole("button", { name: "Категория", exact: true }).click();
  await page
    .getByRole("button", { name: category.nameRu, exact: true })
    .click();
  await main.getByLabel("Начало", { exact: true }).fill("2030-01-15T08:00");
  await main.getByLabel("Окончание", { exact: true }).fill("2030-01-15T16:00");
  await main.getByLabel("Ставка, ₽", { exact: true }).fill("1000,50");
  await main.getByLabel("Количество техники", { exact: true }).fill("2");
  const plan = main.getByRole("status");
  await expect(plan.filter({ hasText: /16\s*008,00/ })).toBeVisible();
  await main.getByLabel("Ставка, ₽", { exact: true }).fill("0");
  await expect(plan.filter({ hasText: /0,00/ })).toBeVisible();
  await main.getByLabel("Ставка, ₽", { exact: true }).fill("1000,50");
  await expect(plan.filter({ hasText: /16\s*008,00/ })).toBeVisible();

  await expect(autosaveStatus).toHaveText("Все изменения сохранены");
  const formOrderUrl = page.url().replace(/\/edit$/, "");
  let upstreamStatus: number | undefined;
  let releaseResponse: () => void = () => undefined;
  const responseGate = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  async function loseSaveResponse(route: Route) {
    const body: unknown = route.request().postDataJSON();
    if (
      upstreamStatus === undefined &&
      typeof body === "object" &&
      body !== null &&
      "action" in body &&
      body.action === "save-draft"
    ) {
      const response = await route.fetch();
      upstreamStatus = response.status();
      await responseGate;
      await route.abort("failed");
      return;
    }
    await route.continue();
  }
  await page.route("**/api/auth/orders", loseSaveResponse);
  try {
    await main
      .getByLabel("Адрес объекта", { exact: true })
      .fill("Order form intermediate");
    await expect.poll(() => upstreamStatus, { timeout: 15000 }).toBe(200);
    await main
      .getByLabel("Адрес объекта", { exact: true })
      .fill("Order form draft");
    releaseResponse();
    const check = main.getByRole("button", {
      name: "Проверить сохранение",
      exact: true,
    });
    await expect(check).toBeVisible();
    expect(upstreamStatus).toBe(200);
    await expect(main.getByLabel("Ставка, ₽", { exact: true })).toHaveValue(
      "1000,50",
    );
    await check.click();
    await expect(check).toHaveCount(0);
    await expect(page).toHaveURL(`${formOrderUrl}/edit`);
    await expect(main.getByLabel("Адрес объекта", { exact: true })).toHaveValue(
      "Order form draft",
    );
    await expect(autosaveStatus).toHaveText("Все изменения сохранены", {
      timeout: 15000,
    });
  } finally {
    releaseResponse();
    await page.unroute("**/api/auth/orders", loseSaveResponse);
  }
  await page.reload();
  await expect(main.getByLabel("Адрес объекта", { exact: true })).toHaveValue(
    "Order form draft",
  );
  await expect(main.getByLabel("Ставка, ₽", { exact: true })).toHaveValue(
    "1000,50",
  );
  await main
    .getByRole("button", { name: "Добавить позицию", exact: true })
    .click();
  const second = main
    .getByRole("button", { name: "Категория", exact: true })
    .nth(1);
  await second.click();
  await page
    .getByRole("button", { name: category.nameRu, exact: true })
    .click();
  await main.getByLabel("Ставка, ₽", { exact: true }).nth(1).fill("8000");
  await main
    .getByRole("button", { name: "Посменный", exact: true })
    .nth(1)
    .click();
  await main.getByRole("button", { name: "Общий график", exact: true }).click();
  const ends = main.getByLabel("Окончание", { exact: true });
  await expect(ends).toHaveCount(2);
  // Preserve the copied schedule, then deliberately diverge.
  expect(await ends.nth(0).inputValue()).toBe(await ends.nth(1).inputValue());
  await ends.nth(1).fill("2030-01-15T17:00");
  await main
    .getByRole("button", { name: "Раздельный график", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Объединить графики" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Заменить графики", exact: true })
    .click();
  await expect(ends).toHaveCount(1);
  await expect(plan.filter({ hasText: /24\s*008,00/ })).toBeVisible();
  await main.getByRole("button", { name: "Подать заказ", exact: true }).click();
  await expect(page).toHaveURL(formOrderUrl);
  await expect(
    main.getByRole("heading", { name: "Order form draft" }),
  ).toBeVisible();
  await expect(main.getByText(/24\s*008,00/)).toBeVisible();
  await expect(
    main.getByRole("link", { name: "Редактировать", exact: true }),
  ).toHaveCount(0);
}
