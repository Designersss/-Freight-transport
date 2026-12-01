import { expect, type Page, type TestInfo } from "@playwright/test";
import { captureWorkspace } from "./workspace-preview";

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

export async function captureFleetPreviews(
  owner: Page,
  driver: Page,
  info: TestInfo,
) {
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
  await captureWorkspace(owner, info, "rd06-equipment-new");
  const equipmentId = await make("JCB", "3CX", "А 123 ВС 77");
  const spareId = await make("CAT", "432", "В 456 АВ 77");
  const archiveId = await make("CASE", "580", "С 789 АВ 77");
  await fleet(owner, {
    action: "equipment-status",
    equipmentId: archiveId,
    status: "ARCHIVED",
  });

  await driver.goto("/companies");
  await expect(
    driverMain.getByText("Вы пока не состоите ни в одной компании."),
  ).toBeVisible();
  await captureWorkspace(driver, info, "rd06-companies-empty");
  const invitation = await fleet(owner, { action: "invitation-create" });
  const token = field(invitation, "token");
  const invitationId = field(record(invitation).invitation, "id");
  if (!/^[A-Za-z0-9_-]{43}$/.test(token))
    throw new Error("Invalid synthetic invitation");
  // Do not capture the token-bearing URL or the one-time link dialog.
  await driver.goto(`/join-company#${token}`);
  await driverMain.getByRole("button", { name: "Принять приглашение" }).click();
  await expect(driverMain.getByText("Вы вступили в компанию.")).toBeVisible();
  await expect(driver).toHaveURL("/join-company");
  await captureWorkspace(driver, info, "rd06-join-success");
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
  await captureWorkspace(owner, info, "rd06-invitations");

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
  await captureWorkspace(owner, info, "rd06-drivers");
  await main.getByRole("link", { name: "Иван Петров" }).click();
  await expect(main.getByText("JCB 3CX", { exact: true })).toBeVisible();
  await expect(main.getByText("850,50 ₽/ч", { exact: true })).toBeVisible();
  await captureWorkspace(owner, info, "rd06-driver-card-dark");
  const theme = owner.getByRole("button", { name: "Светлая тема" });
  await theme.click();
  await expect(owner.locator("html")).toHaveAttribute("data-theme", "light");
  await captureWorkspace(owner, info, "rd06-driver-card-light");
  await theme.click();
  await expect(owner.locator("html")).toHaveAttribute("data-theme", "dark");
  const desktop = owner.viewportSize();
  if (!desktop) throw new Error("Expected viewport");
  try {
    await owner.setViewportSize({ width: 375, height: 812 });
    await expect(
      owner.getByRole("navigation", { name: "Мобильная навигация" }),
    ).toBeVisible();
    await captureWorkspace(owner, info, "rd06-driver-card-mobile");
  } finally {
    await owner.setViewportSize(desktop);
  }

  await main.getByRole("button", { name: "Закрепить технику" }).click();
  const assignment = owner.getByRole("dialog", { name: "Закрепить технику" });
  await expect(
    assignment.getByRole("button", { name: /CAT 432/ }),
  ).toBeVisible();
  await captureWorkspace(owner, info, "rd06-assignment");
  await owner.keyboard.press("Escape");
  await expect(assignment).toHaveCount(0);
  await main.getByRole("button", { name: "Установить ставку" }).click();
  const rate = owner.getByRole("dialog", { name: "Установить ставку" });
  await expect(rate).toBeVisible();
  await captureWorkspace(owner, info, "rd06-rate");
  await owner.keyboard.press("Escape");
  await expect(rate).toHaveCount(0);

  await owner.goto("/equipment");
  await expect(main.getByRole("link", { name: "JCB 3CX" })).toBeVisible();
  await expect(main.getByRole("link", { name: "CAT 432" })).toBeVisible();
  await captureWorkspace(owner, info, "rd06-equipment");
  await main.getByRole("link", { name: "JCB 3CX" }).click();
  await expect(main.getByRole("link", { name: "Иван Петров" })).toBeVisible();
  await captureWorkspace(owner, info, "rd06-equipment-card");
  await main.getByRole("link", { name: "Редактировать технику" }).click();
  await expect(main.getByLabel("Госномер")).toHaveValue("А 123 ВС 77");
  await captureWorkspace(owner, info, "rd06-equipment-edit");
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
  await captureWorkspace(owner, info, "rd06-equipment-assignment");
  await owner.keyboard.press("Escape");
  await owner.goto("/equipment?archived=1");
  await expect(main.getByRole("link", { name: "CASE 580" })).toBeVisible();
  await captureWorkspace(owner, info, "rd06-equipment-archive");

  await verifyAcceptedInvitation(owner);
  await driver.goto("/companies");
  const company = driverMain.getByRole("link", {
    name: "Updated synthetic company",
  });
  await expect(company).toBeVisible();
  await captureWorkspace(driver, info, "rd06-companies");
  await company.click();
  await expect(driverMain.getByText("JCB 3CX", { exact: true })).toBeVisible();
  await expect(
    driverMain.getByText("850,50 ₽/ч", { exact: true }),
  ).toBeVisible();
  await captureWorkspace(driver, info, "rd06-company-card");
  await fleet(owner, { action: "driver-end", driverUserId });
  await owner.goto("/drivers?ended=1");
  await expect(main.getByRole("link", { name: "Иван Петров" })).toBeVisible();
  await captureWorkspace(owner, info, "rd06-drivers-archive");
}
