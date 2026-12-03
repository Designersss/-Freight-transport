import { expect, type Locator, type Page } from "@playwright/test";

// The real auth browser suite owns a disposable PostgreSQL database.
// Create synthetic records through the authenticated Web API, never mocks.
async function fleet(page: Page, data: Record<string, unknown>) {
  const response = await page.request.post("/api/auth/fleet", {
    headers: { origin: "http://127.0.0.1:3110" },
    data,
  });
  expect(response.status(), `Fleet ${String(data.action)} HTTP status`).toBe(
    200,
  );
  const body: unknown = await response.json();
  return body;
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error("Invalid fleet fixture response");
  return Object.fromEntries(Object.entries(value));
}

function field(value: unknown, key: string) {
  const result = record(value)[key];
  if (typeof result !== "string" || !result)
    throw new Error("Invalid fleet fixture field");
  return result;
}

// Click a non-link cell by coordinates: the stretched native link receives the hit.
async function clickRowCell(page: Page, cell: Locator) {
  await cell.scrollIntoViewIfNeeded();
  const bounds = await cell.boundingBox();
  if (!bounds) throw new Error("Expected visible row cell");
  await page.mouse.click(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  );
}

async function verifyAcceptedInvitation(owner: Page) {
  const response = await owner.goto("/drivers/invitations");
  expect(response?.status()).toBe(200);
  await expect(owner).toHaveURL("/drivers/invitations");
  const main = owner.getByRole("main");
  try {
    await expect(main.getByText("Принято", { exact: true })).toBeVisible();
  } catch (error) {
    // Report only known synthetic UI states; never dump the DOM or cookies.
    const state = {
      table: await main.getByRole("table").count(),
      alert: await main.getByRole("alert").count(),
      pending: await main
        .getByText("Ожидает принятия", { exact: true })
        .count(),
      empty: await main
        .getByText("Приглашений пока нет", { exact: true })
        .count(),
      limited: await main
        .getByText("Слишком много попыток. Попробуйте позже.", { exact: true })
        .count(),
    };
    throw new Error(
      `Accepted invitation UI missing: ${JSON.stringify(state)}`,
      {
        cause: error,
      },
    );
  }
}

export async function checkFleet(owner: Page, driver: Page) {
  const categoryId = "71e20ac0-0732-4c80-8c00-000000000002";
  const main = owner.getByRole("main");
  const driverMain = driver.getByRole("main");
  const make = async (
    brand: string,
    model: string,
    registrationNumber: string,
  ) =>
    field(
      await fleet(owner, {
        action: "equipment-create",
        categoryId,
        brand,
        model,
        registrationNumber,
      }),
      "equipmentId",
    );
  await owner.goto("/equipment/new");
  await main.getByLabel("Категория", { exact: true }).click();
  await owner
    .getByRole("textbox", { name: "Поиск категории" })
    .fill("Экскаватор-погрузчик");
  await owner
    .getByRole("button", { name: "Экскаватор-погрузчик", exact: true })
    .click();
  await main.getByLabel("Марка").fill("JCB");
  await main.getByLabel("Модель").fill("3CX");
  await main.getByLabel("Госномер").fill("А 123 ВС 77");
  const equipmentId = await make("JCB", "3CX", "А 123 ВС 77");
  const spareId = await make("CAT", "432", "В 456 АВ 77");
  const archiveId = await make("CASE", "580", "С 789 АВ 77");
  await fleet(owner, {
    action: "equipment-status",
    equipmentId: archiveId,
    status: "ARCHIVED",
  });

  await owner.goto(`/equipment/${equipmentId}`);
  await main.getByRole("link", { name: "Документы", exact: true }).click();
  await expect(owner).toHaveURL(`/documents/equipment/${equipmentId}`);
  await expect(main.getByText("Документов пока нет.")).toBeVisible();
  await main.getByRole("button", { name: "Добавить документ" }).click();
  const documentForm = owner.getByRole("dialog", { name: "Добавить документ" });
  await documentForm
    .getByLabel("Название", { exact: true })
    .fill("Тестовый ПСМ");
  await documentForm.getByLabel("Номер документа").fill("TEST-PSM");
  await documentForm.getByLabel("Дата выдачи").fill("2020-01-01");
  await documentForm.getByLabel("Действует до").fill("2021-01-01");
  const documentFile = {
    name: "test.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.7\nSynthetic document\n%%EOF"),
  };
  await documentForm
    .getByLabel("Файл", { exact: true })
    .setInputFiles(documentFile);
  // Deliver the real upload to the server, then lose only its response.
  // Recovery must not create another request or reset the uncertain state.
  let uploadStatus = 0;
  let uploadCount = 0;
  await owner.route("**/api/auth/documents/upload", async (route) => {
    uploadCount += 1;
    const response = await route.fetch();
    uploadStatus = response.status();
    await route.abort("connectionreset");
  });
  await documentForm.getByRole("button", { name: "Сохранить" }).click();
  await expect(documentForm.getByRole("alert")).toBeVisible();
  expect(uploadStatus).toBe(200);
  expect(uploadCount).toBe(1);
  await owner.unroute("**/api/auth/documents/upload");
  await owner.keyboard.press("Escape");
  await expect(documentForm).toHaveCount(0);
  await main.getByRole("button", { name: "Добавить документ" }).click();
  await expect(documentForm.getByRole("alert")).toBeVisible();
  await expect(
    documentForm.getByRole("button", { name: "Сохранить" }),
  ).toHaveCount(0);
  await documentForm.getByRole("button", { name: "Обновить список" }).click();
  await expect(documentForm).toHaveCount(0);
  const documentRow = main
    .getByRole("listitem")
    .filter({ hasText: "Тестовый ПСМ" });
  await expect(
    documentRow.getByText("Срок истёк", { exact: true }),
  ).toBeVisible();
  await main.getByRole("link", { name: "Назад" }).click();
  await expect(owner).toHaveURL(`/equipment/${equipmentId}`);
  await driver.goto("/companies");
  await expect(
    driverMain.getByText("Вы пока не состоите ни в одной компании."),
  ).toBeVisible();
  const invitation = await fleet(owner, { action: "invitation-create" });
  const token = field(invitation, "token");
  const invitationId = field(record(invitation).invitation, "id");
  if (!/^[A-Za-z0-9_-]{43}$/.test(token))
    throw new Error("Invalid synthetic invitation");
  await driver.goto(`/join-company#${token}`);
  await driverMain.getByRole("button", { name: "Принять приглашение" }).click();
  await expect(driverMain.getByText("Вы вступили в компанию.")).toBeVisible();
  await expect(driver).toHaveURL("/join-company");
  const invitations = record(
    await fleet(owner, { action: "invitation-list", offset: 0 }),
  ).items;
  expect(invitations).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: invitationId,
        acceptedAt: expect.any(String),
        revokedAt: null,
      }),
    ]),
  );
  await verifyAcceptedInvitation(owner);

  const listed = record(
    await fleet(owner, { action: "driver-list", offset: 0, ended: false }),
  ).items;
  if (!Array.isArray(listed) || listed.length !== 1)
    throw new Error("Expected one synthetic driver");
  const driverUserId = field(listed[0], "driverUserId");
  await fleet(owner, {
    action: "driver-assign",
    driverUserId,
    equipmentId,
  });
  await fleet(owner, {
    action: "driver-rate",
    driverUserId,
    categoryId,
    hourlyRate: "850.50",
  });
  await owner.goto("/drivers");
  await expect(main.getByRole("link", { name: "Иван Петров" })).toBeVisible();
  const driverRow = main.getByRole("row").filter({ hasText: "Иван Петров" });
  await clickRowCell(owner, driverRow.getByRole("cell").nth(2));
  await expect(owner).toHaveURL(`/drivers/${encodeURIComponent(driverUserId)}`);
  await expect(main.getByRole("heading", { level: 1 })).toHaveText(
    "Иван Петров",
  );
  await expect(main.getByText("JCB 3CX", { exact: true })).toBeVisible();
  await expect(main.getByText("850,50 ₽/ч", { exact: true })).toBeVisible();
  await owner.goto("/account/preferences");
  const appearance = owner.getByRole("region", { name: "Оформление" });
  await appearance
    .getByRole("button", { name: "Светлая", exact: true })
    .click();
  await expect(owner.locator("html")).toHaveAttribute("data-theme", "light");
  await appearance.getByRole("button", { name: "Тёмная", exact: true }).click();
  await expect(owner.locator("html")).toHaveAttribute("data-theme", "dark");
  await owner.goto(`/drivers/${encodeURIComponent(driverUserId)}`);
  const desktop = owner.viewportSize();
  if (!desktop) throw new Error("Expected viewport");
  try {
    for (const width of [375, 320]) {
      await owner.setViewportSize({ width, height: 812 });
      await expect(
        owner.getByRole("navigation", { name: "Мобильная навигация" }),
      ).toBeVisible();
      await expect
        .poll(() =>
          owner.evaluate(
            () =>
              document.documentElement.scrollWidth <=
              document.documentElement.clientWidth,
          ),
        )
        .toBe(true);
      await expect(
        main.getByRole("link", { name: "JCB 3CX", exact: true }),
      ).toBeVisible();
    }
    const dock = owner.getByRole("navigation", {
      name: "Мобильная навигация",
    });
    await dock.getByRole("link", { name: "Спецтехника", exact: true }).click();
    await expect(owner).toHaveURL("/equipment");
    await expect(main.getByRole("table")).toHaveCount(0);
    const mobileEquipment = main
      .getByRole("listitem")
      .filter({ hasText: "JCB 3CX" });
    await clickRowCell(owner, mobileEquipment.getByText(/А 123 ВС 77/));
    await expect(owner).toHaveURL(`/equipment/${equipmentId}`);
    const statusMenu = main.getByRole("button", { name: "Действия" }).first();
    await statusMenu.click();
    const sheet = owner.getByRole("dialog", { name: "Действия" });
    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveCSS("bottom", "0px");
    await owner.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await dock.getByRole("link", { name: "Водители", exact: true }).click();
    await expect(main.getByRole("table")).toHaveCount(0);
    await main.getByRole("link", { name: "Иван Петров" }).click();
    await expect(owner).toHaveURL(
      `/drivers/${encodeURIComponent(driverUserId)}`,
    );
  } finally {
    await owner.setViewportSize(desktop);
  }

  await main.getByRole("button", { name: "Закрепить технику" }).click();
  const assignment = owner.getByRole("dialog", { name: "Закрепить технику" });
  await expect(
    assignment.getByRole("button", { name: /CAT 432/ }),
  ).toBeVisible();
  await owner.keyboard.press("Escape");
  await expect(assignment).toHaveCount(0);
  await main.getByRole("button", { name: "Установить ставку" }).click();
  const rate = owner.getByRole("dialog", { name: "Установить ставку" });
  await expect(rate).toBeVisible();
  await owner.keyboard.press("Escape");
  await expect(rate).toHaveCount(0);

  await owner.goto("/equipment");
  await expect(main.getByRole("link", { name: "JCB 3CX" })).toBeVisible();
  await expect(main.getByRole("link", { name: "CAT 432" })).toBeVisible();
  const equipmentRow = main.getByRole("row").filter({ hasText: "JCB 3CX" });
  await clickRowCell(owner, equipmentRow.getByRole("cell").nth(2));
  await expect(owner).toHaveURL(`/equipment/${equipmentId}`);
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("JCB 3CX");
  await expect(main.getByRole("link", { name: "Иван Петров" })).toBeVisible();
  const relation = main
    .getByRole("listitem")
    .filter({ hasText: "Иван Петров" });
  const actions = relation.getByRole("button", { name: "Действия" });
  await actions.click();
  await owner
    .getByRole("dialog", { name: "Действия" })
    .getByRole("button", { name: "Открепить", exact: true })
    .click();
  const unassign = owner.getByRole("dialog", { name: "Открепить" });
  await expect(unassign).toBeVisible();
  await owner.keyboard.press("Escape");
  await expect(unassign).toHaveCount(0);
  await expect(actions).toBeFocused();
  await expect(owner).toHaveURL(`/equipment/${equipmentId}`);
  await main.getByRole("link", { name: "Иван Петров" }).press("Enter");
  await expect(owner).toHaveURL(`/drivers/${encodeURIComponent(driverUserId)}`);
  const relatedEquipment = main
    .getByRole("listitem")
    .filter({ hasText: "JCB 3CX" });
  await clickRowCell(
    owner,
    relatedEquipment.getByText("А 123 ВС 77", { exact: true }),
  );
  await expect(owner).toHaveURL(`/equipment/${equipmentId}`);
  const equipmentActions = main
    .getByRole("button", { name: "Действия", exact: true })
    .first();
  await equipmentActions.click();
  const menu = owner.getByRole("dialog", { name: "Действия", exact: true });
  await menu.getByRole("button", { name: "Архивировать", exact: true }).click();
  const archive = owner.getByRole("dialog", {
    name: "Архивировать технику?",
    exact: true,
  });
  await expect(archive).toBeVisible();
  await expect(menu).toHaveCount(0);
  await owner.keyboard.press("Escape");
  await expect(archive).toHaveCount(0);
  await expect(equipmentActions).toBeFocused();
  await main.getByRole("link", { name: "Редактировать технику" }).click();
  await expect(main.getByLabel("Госномер")).toHaveValue("А 123 ВС 77");
  await owner.goto(`/equipment/${spareId}`);
  const [driverResponse] = await Promise.all([
    owner.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/auth/fleet" &&
        response.request().method() === "POST" &&
        response.request().postData()?.includes('"action":"driver-list"') ===
          true,
    ),
    main.getByRole("button", { name: "Закрепить водителя" }).click(),
  ]);
  expect(driverResponse.status(), "Driver picker HTTP status").toBe(200);
  const equipmentAssignment = owner.getByRole("dialog", {
    name: "Закрепить водителя",
  });
  await expect(
    equipmentAssignment.getByRole("button", { name: /Иван Петров/ }),
  ).toBeVisible();
  await owner.keyboard.press("Escape");
  await owner.goto("/equipment?archived=1");
  await expect(main.getByRole("link", { name: "CASE 580" })).toBeVisible();

  await verifyAcceptedInvitation(owner);
  await driver.goto("/companies");
  const company = driverMain.getByRole("link", {
    name: "Updated synthetic company",
  });
  await expect(company).toBeVisible();
  const companyRow = driverMain
    .getByRole("row")
    .filter({ hasText: "Updated synthetic company" });
  const companyHref = await company.getAttribute("href");
  if (!companyHref) throw new Error("Expected company detail link");
  await clickRowCell(driver, companyRow.getByRole("cell").nth(1));
  await expect(driver).toHaveURL(companyHref);
  await expect(driverMain.getByRole("heading", { level: 1 })).toHaveText(
    "Updated synthetic company",
  );
  await expect(
    driverMain.getByRole("button", { name: "Действия" }),
  ).toHaveCount(0);
  await expect(driverMain.getByText("JCB 3CX", { exact: true })).toBeVisible();
  await expect(
    driverMain.getByText("850,50 ₽/ч", { exact: true }),
  ).toBeVisible();
  await driverMain.getByRole("link", { name: "JCB 3CX", exact: true }).click();
  await expect(
    driverMain.getByText("Тестовый ПСМ", { exact: true }),
  ).toBeVisible();
  await expect(
    driverMain.getByRole("button", { name: "Добавить документ" }),
  ).toHaveCount(0);
  await expect(
    driverMain.getByRole("button", { name: "Заменить" }),
  ).toHaveCount(0);
  const downloaded = driver.waitForEvent("download");
  await driverMain
    .getByRole("button", { name: "Скачать", exact: true })
    .click();
  expect((await downloaded).suggestedFilename()).toBe("document.pdf");

  await owner.goto(`/documents/equipment/${equipmentId}`);
  await documentRow.getByRole("button", { name: "Заменить" }).click();
  const replacementForm = owner.getByRole("dialog", { name: "Заменить" });
  await replacementForm
    .getByLabel("Название", { exact: true })
    .fill("Новый ПСМ");
  await replacementForm.getByLabel("Действует до").fill("");
  await replacementForm
    .getByLabel("Файл", { exact: true })
    .setInputFiles(documentFile);
  await replacementForm.getByRole("button", { name: "Сохранить" }).click();
  await expect(
    documentRow.getByText("В архиве", { exact: true }),
  ).toBeVisible();
  await expect(main.getByText("Новый ПСМ", { exact: true })).toBeVisible();
  await driver.reload();
  await expect(
    driverMain.getByText("Новый ПСМ", { exact: true }),
  ).toBeVisible();
  await expect(
    driverMain.getByText("Тестовый ПСМ", { exact: true }),
  ).toHaveCount(0);
  await fleet(owner, { action: "driver-end", driverUserId });
  await driver.reload();
  await expect(driverMain.getByText("Новый ПСМ", { exact: true })).toHaveCount(
    0,
  );
  await owner.goto("/drivers?ended=1");
  await expect(main.getByRole("link", { name: "Иван Петров" })).toBeVisible();
}

async function maintenanceFixture(owner: Page) {
  const equipmentId = field(
    await fleet(owner, {
      action: "equipment-create",
      categoryId: "71e20ac0-0732-4c80-8c00-000000000002",
      brand: "JCB",
      model: "3CX",
      registrationNumber: "TEST-TO",
    }),
    "equipmentId",
  );
  await owner.goto(`/equipment/${equipmentId}`);
  return equipmentId;
}

export async function checkMaintenanceHistory(owner: Page) {
  const equipmentId = await maintenanceFixture(owner);
  const main = owner.getByRole("main");
  await main.getByRole("link", { name: "ТО и ремонт" }).click();
  await expect(owner).toHaveURL(`/equipment/${equipmentId}/maintenance`);
  await expect(main.getByText("Работ пока нет.")).toBeVisible();
  await main.getByRole("link", { name: "Добавить работу" }).click();
  await expect(owner).toHaveURL(`/equipment/${equipmentId}/maintenance/new`);
  await main.getByRole("button", { name: "Уже выполнена" }).click();
  await main.getByLabel("Название работы").fill("Тестовое обслуживание");
  await main.getByLabel("Начало", { exact: true }).fill("2020-01-01T08:00");
  await main.getByLabel("Окончание", { exact: true }).fill("2020-01-01T07:00");
  await main.getByLabel("Стоимость, ₽").fill("1500.00");
  await main.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(
    main.getByText("Проверьте даты начала и окончания."),
  ).toBeVisible();
  await main.getByLabel("Окончание", { exact: true }).fill("2020-01-01T10:00");
  await main.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(owner).toHaveURL(`/equipment/${equipmentId}/maintenance`);
  await expect(main.getByText("Тестовое обслуживание")).toBeVisible();
  await expect(main.getByText("Завершено", { exact: true })).toBeVisible();
  const completed = main.getByRole("listitem").filter({
    hasText: "Тестовое обслуживание",
  });
  await expect(
    completed.getByRole("link", { name: "Редактировать" }),
  ).toHaveCount(0);
  await completed.getByRole("button", { name: "Записать показания" }).click();
  const linkedReading = owner.getByRole("dialog", {
    name: "Записать показания",
  });
  await linkedReading.getByLabel("Пробег, км").fill("0");
  await linkedReading.getByRole("button", { name: "Сохранить" }).click();
  await expect(completed.getByText("0.00", { exact: true })).toBeVisible();
  await expect(completed.getByRole("button")).toHaveCount(0);

  await main.getByRole("link", { name: "Пробег и моточасы" }).click();
  await expect(owner).toHaveURL(`/equipment/${equipmentId}/maintenance/meters`);
  await main.getByRole("button", { name: "Записать показания" }).click();
  const reading = owner.getByRole("dialog", { name: "Записать показания" });
  await reading.getByLabel("Дата и время измерения").fill("2020-01-02T10:00");
  await reading.getByRole("button", { name: "Сохранить" }).click();
  await expect(
    reading.getByText("Укажите хотя бы один счётчик."),
  ).toBeVisible();
  await reading.getByLabel("Моточасы, ч").fill("120,50");
  await reading.getByRole("button", { name: "Сохранить" }).click();
  await expect(reading).toHaveCount(0);
  await expect
    .poll(
      async () =>
        record(
          await fleet(owner, {
            action: "maintenance-meters",
            equipmentId,
            offset: 0,
          }),
        ).current,
    )
    .toMatchObject({ odometerKm: "0.00", engineHours: "120.50" });
  await expect(main.getByRole("listitem")).toHaveCount(2);
  await main.getByRole("link", { name: "Назад" }).click();
  await expect(owner).toHaveURL(`/equipment/${equipmentId}/maintenance`);

  await main.getByRole("link", { name: "Регламенты ТО" }).click();
  await expect(owner).toHaveURL(`/equipment/${equipmentId}/maintenance/rules`);
  await expect(main.getByText("Регламентов пока нет.")).toBeVisible();
  await main.getByRole("button", { name: "Добавить регламент" }).click();
  const ruleDialog = owner.getByRole("dialog", { name: "Добавить регламент" });
  await ruleDialog.getByLabel("Название регламента").fill("ТО по пробегу");
  await ruleDialog.getByRole("button", { name: "Километры" }).click();
  await ruleDialog.getByLabel("Интервал", { exact: true }).fill("0");
  await ruleDialog.getByLabel("Следующее показание для ТО").fill("1000");
  await ruleDialog.getByLabel("Предупредить за", { exact: true }).fill("50");
  await ruleDialog.getByRole("button", { name: "Сохранить" }).click();
  await expect(
    ruleDialog.getByText("Проверьте заполненные поля."),
  ).toBeVisible();
  await ruleDialog.getByLabel("Интервал", { exact: true }).fill("250");
  await ruleDialog.getByRole("button", { name: "Сохранить" }).click();
  await expect(main.getByText("ТО по пробегу", { exact: true })).toBeVisible();
  await main.getByRole("link", { name: "Назад" }).click();
  await completed.getByRole("link", { name: "Закрыть цикл ТО" }).click();
  const schedule = main
    .getByRole("listitem")
    .filter({ hasText: "ТО по пробегу" });
  await schedule.getByRole("button", { name: "Закрыть цикл ТО" }).click();
  const advance = owner.getByRole("dialog", { name: "Закрыть цикл ТО" });
  await advance.getByRole("button", { name: "Закрыть цикл ТО" }).click();
  await expect(
    schedule.getByText("Этот цикл уже закрыт выбранным ТО."),
  ).toBeVisible();
  const rules = record(
    await fleet(owner, {
      action: "maintenance-rule-list",
      equipmentId,
      offset: 0,
    }),
  ).items;
  expect(rules).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        title: "ТО по пробегу",
        dueValue: "250.00",
        cycle: 1,
      }),
    ]),
  );
  await schedule
    .getByRole("button", { name: "Архивировать регламент" })
    .click();
  const archiveRule = owner.getByRole("dialog", {
    name: "Архивировать регламент",
  });
  await archiveRule
    .getByRole("button", { name: "Архивировать регламент" })
    .click();
  await expect(schedule.getByText("В архиве", { exact: true })).toBeVisible();
  await expect(schedule.getByRole("button")).toHaveCount(0);
  await main.getByRole("link", { name: "Назад" }).click();
  await expect(owner).toHaveURL(`/equipment/${equipmentId}/maintenance`);
}

export async function checkMaintenanceLifecycle(owner: Page) {
  const equipmentId = await maintenanceFixture(owner);
  const main = owner.getByRole("main");
  await main.getByRole("link", { name: "ТО и ремонт" }).click();
  await expect(owner).toHaveURL(`/equipment/${equipmentId}/maintenance`);
  await expect(main.getByText("Работ пока нет.")).toBeVisible();
  const local = (days: number, hour: string) =>
    `${new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)}T${hour}`;
  const start = local(2, "08:00");
  const end = local(2, "16:00");
  const laterEnd = local(3, "16:00");
  const makePlanned = async (title: string) => {
    await main.getByRole("link", { name: "Добавить работу" }).click();
    await main.getByLabel("Название работы").fill(title);
    await main.getByLabel("Начало", { exact: true }).fill(start);
    await main.getByLabel("Окончание", { exact: true }).fill(end);
    await main.getByRole("button", { name: "Сохранить", exact: true }).click();
    await expect(owner).toHaveURL(`/equipment/${equipmentId}/maintenance`);
  };
  await makePlanned("Плановое ТО");
  const planned = main.getByRole("listitem").filter({ hasText: "Плановое ТО" });
  await planned.getByRole("link", { name: "Плановое ТО", exact: true }).click();
  await expect(main.getByRole("heading", { level: 1 })).toHaveText(
    "Плановое ТО",
  );
  const workPath = new URL(owner.url()).pathname;
  expect(workPath).toMatch(/\/maintenance\/[0-9a-f-]{36}$/);
  await owner.reload();
  await expect(main.getByRole("heading", { level: 1 })).toHaveText(
    "Плановое ТО",
  );
  await main.getByRole("link", { name: "Редактировать" }).click();
  await expect(owner).toHaveURL(`${workPath}/edit`);
  const editTitle = main.getByLabel("Название работы");
  await expect(editTitle).toHaveValue("Плановое ТО");
  await owner.reload();
  try {
    await expect(editTitle).toHaveValue("Плановое ТО");
  } catch (error) {
    // Report only known failure states and the synthetic resource HTTP status.
    const response = await owner.request.post("/api/auth/fleet", {
      headers: { origin: "http://127.0.0.1:3110" },
      data: {
        action: "maintenance-read",
        equipmentId,
        id: workPath.split("/").at(-1),
      },
    });
    const alerts = await main.getByRole("alert").allTextContents();
    console.error("Maintenance edit form did not render", {
      status: response.status(),
      limited: alerts.some((text) => text.includes("Слишком много попыток")),
      denied: alerts.some((text) => text.includes("Раздел доступен только")),
      hasAlert: alerts.length > 0,
    });
    throw error;
  }
  await editTitle.fill("Плановое ТО — изменено");
  await main.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(owner).toHaveURL(workPath);
  await expect(main.getByRole("heading", { level: 1 })).toHaveText(
    "Плановое ТО — изменено",
  );
  await main.getByRole("link", { name: "Назад" }).click();
  await expect(planned.getByText("Плановое ТО — изменено")).toBeVisible();
  await owner.goto(`/calendar?date=${start.slice(0, 10)}&period=day`);
  const maintenanceEvent = main.getByRole("listitem").filter({
    hasText: "Плановое ТО — изменено",
  });
  await expect(maintenanceEvent).toBeVisible();
  await expect(
    maintenanceEvent.getByRole("button", { name: "Снять недоступность" }),
  ).toHaveCount(0);
  await maintenanceEvent.getByRole("link", { name: "ТО и ремонт" }).click();
  await expect(owner).toHaveURL(workPath);
  const back = main.getByRole("link", { name: "Назад", exact: true });
  const historyPath = `/equipment/${equipmentId}/maintenance`;
  await expect(back).toHaveAttribute("href", historyPath);
  await expect(main.getByRole("heading", { level: 1 })).toHaveText(
    "Плановое ТО — изменено",
  );
  await back.click();
  await expect(owner).toHaveURL(historyPath);
  await expect(
    planned.getByText("Запланировано", { exact: true }),
  ).toBeVisible();
  await expect(
    planned.getByRole("button", { name: "Перенести сроки" }),
  ).toBeEnabled();
  await planned.getByRole("button", { name: "Перенести сроки" }).click();
  const move = owner.getByRole("dialog", { name: "Перенести сроки" });
  await move.getByLabel("Окончание", { exact: true }).fill(laterEnd);
  await move.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(move).toHaveCount(0);
  await planned.getByRole("button", { name: "Начать работу" }).click();
  await owner
    .getByRole("dialog", { name: "Начать работу" })
    .getByRole("button", { name: "Начать работу", exact: true })
    .click();
  await expect(planned.getByText("В работе", { exact: true })).toBeVisible();
  await planned.getByRole("button", { name: "Завершить работу" }).click();
  const finish = owner.getByRole("dialog", { name: "Завершить работу" });
  await finish.getByLabel("Стоимость, ₽").fill("2100");
  await finish.getByRole("button", { name: "Завершить работу" }).click();
  await expect(planned.getByText("Завершено", { exact: true })).toBeVisible();
  await expect(
    planned.getByRole("button", { name: "Завершить работу" }),
  ).toHaveCount(0);
  await expect(
    planned.getByRole("button", { name: "Записать показания" }),
  ).toBeVisible();

  await makePlanned("ТО к отмене");
  const cancelled = main
    .getByRole("listitem")
    .filter({ hasText: "ТО к отмене" });
  await cancelled.getByRole("button", { name: "Отменить работу" }).click();
  const cancel = owner.getByRole("dialog", { name: "Отменить работу" });
  await cancel.getByLabel("Причина отмены").fill("Изменение графика");
  await cancel.getByRole("button", { name: "Отменить работу" }).click();
  await expect(cancelled.getByText("Отменено", { exact: true })).toBeVisible();
  await expect(cancelled.getByText("Изменение графика")).toBeVisible();
  await expect(cancelled.getByRole("button")).toHaveCount(0);
  await main.getByRole("link", { name: "Назад" }).click();
  await expect(owner).toHaveURL(`/equipment/${equipmentId}`);
}
