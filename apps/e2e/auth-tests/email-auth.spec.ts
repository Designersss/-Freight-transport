import { randomBytes } from "node:crypto";
import {
  type APIRequest,
  type APIRequestContext,
  expect,
  type Page,
  test,
} from "@playwright/test";
import { checkCalendar } from "./calendar-checks";
import {
  checkFleet,
  checkMaintenanceHistory,
  checkMaintenanceLifecycle,
} from "./fleet-checks";
import { ingressHeaders } from "./ingress-headers";
import { checkOrderArchive } from "./order-archive-checks";
import { checkOrderAttachments } from "./order-attachment-checks";
import {
  checkOrderDraftRecovery,
  checkOrderReads,
  checkOrderSubmission,
} from "./order-checks";
import { checkOrderDuplicate } from "./order-duplicate-checks";
import { checkOrderLabels } from "./order-label-checks";
import { checkOrderSeries } from "./order-series-checks";
import { checkOrderTemplates } from "./order-template-checks";
import { checkWorkspaceMobile } from "./workspace-mobile";

test.use({ extraHTTPHeaders: ingressHeaders("198.51.100.10") });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function verificationMessage(
  request: APIRequestContext,
  email: string,
  kind: "registration" | "reset" = "registration",
) {
  const port = Number(process.env.AUTH_BROWSER_MAILPIT_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid isolated Mailpit port");
  const origin = `http://127.0.0.1:${port}`;
  const found: { value?: string } = {};
  await expect
    .poll(async () => {
      const response = await request.get(`${origin}/api/v1/messages`);
      expect(response.status()).toBe(200);
      const data: unknown = await response.json();
      if (!isRecord(data) || !Array.isArray(data.messages))
        throw new Error("Invalid Mailpit message list");
      const messages: unknown[] = data.messages;
      for (const message of messages) {
        if (
          !isRecord(message) ||
          typeof message.ID !== "string" ||
          !Array.isArray(message.To)
        )
          continue;
        const recipients: unknown[] = message.To;
        if (
          !recipients.some(
            (recipient) => isRecord(recipient) && recipient.Address === email,
          )
        )
          continue;
        const detail = await request.get(
          `${origin}/api/v1/message/${encodeURIComponent(message.ID)}`,
        );
        expect(detail.status()).toBe(200);
        const body: unknown = await detail.json();
        if (!isRecord(body) || typeof body.Text !== "string")
          throw new Error("Invalid Mailpit message body");
        const pattern =
          kind === "registration" ? /^[A-Za-z0-9_-]{43}$/ : /^[A-Za-z0-9]{24}$/;
        const code = body.Text.split(/\r?\n/).find((line) =>
          pattern.test(line),
        );
        if (!code) continue;
        if (/https?:\/\/[^\s]+/.test(body.Text))
          throw new Error("Auth email must not contain a link");
        found.value = code;
        return true;
      }
      return false;
    })
    .toBe(true);
  if (!found.value) throw new Error("Verification message not received");
  return found.value;
}

test("real signup, email ownership, login and profile settings", async ({
  browser,
  page,
  playwright,
  request,
}) => {
  const email = `${randomBytes(12).toString("hex")}@example.test`;
  const password = randomBytes(24).toString("hex");

  await page.goto("/signup");
  const suggestion = await page.request.post("/api/auth/username", {
    headers: { origin: new URL(page.url()).origin },
    data: { action: "suggest", firstName: "Иван", lastName: "Петров" },
  });
  expect(suggestion.status()).toBe(200);
  expect(await suggestion.json()).toEqual({ username: "ivan_petrov" });
  const available = await page.request.post("/api/auth/username", {
    headers: { origin: new URL(page.url()).origin },
    data: { action: "check", username: "IVAN_PETROV" },
  });
  expect(available.status()).toBe(200);
  expect(await available.json()).toEqual({ available: true });
  await page.getByLabel("Электронная почта").fill(email);
  await page.getByLabel("Пароль", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Продолжить", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Подтверждение почты",
  );
  await expect(page).toHaveURL("/signup/wait");
  const blocked = await page.request.post("/api/auth/sign-in/email", {
    headers: { origin: new URL(page.url()).origin },
    data: { email, password },
  });
  expect(blocked.status()).toBe(401);
  expect(
    await (await page.request.get("/api/auth/get-session")).json(),
  ).toBeNull();
  const mail = await playwright.request.newContext({ extraHTTPHeaders: {} });
  const registrationCode = await (async () => {
    try {
      return await verificationMessage(mail, email);
    } finally {
      await mail.dispose();
    }
  })();
  const stranger = await browser.newContext({
    extraHTTPHeaders: ingressHeaders("198.51.100.30"),
  });
  try {
    const other = await stranger.newPage();
    await other.goto("/signup/wait");
    await other.getByLabel("Код подтверждения").fill(registrationCode);
    const [rejected] = await Promise.all([
      other.waitForResponse(
        (response) =>
          new URL(response.url()).pathname ===
          "/api/auth/registration/email/read",
      ),
      other.getByRole("button", { name: "Подтвердить код" }).click(),
    ]);
    expect(rejected.status()).toBe(400);
    await expect(other.getByRole("main").getByRole("alert")).toBeVisible();
    await expect(other.getByLabel("Пароль", { exact: true })).toHaveCount(0);
  } finally {
    await stranger.close();
  }
  await expect(page).toHaveURL("/signup/wait");
  await page.reload();
  await expect(page).toHaveURL("/signup/wait");
  await page
    .getByLabel("Код подтверждения", { exact: true })
    .fill(registrationCode);
  await page.getByRole("button", { name: "Подтвердить код" }).click();
  await expect(page).toHaveURL("/signup/role");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page).toHaveURL("/signup/role");
  await page.getByRole("button", { name: "RU", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await expect(page).toHaveURL("/signup/role");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Выберите роль",
  );
  await expect(page.getByLabel("Пароль", { exact: true })).toHaveCount(0);
  const proofSession = await page.request.get("/api/auth/get-session");
  expect(await proofSession.json()).toBeNull();
  const next = page.getByRole("button", { name: "Продолжить", exact: true });
  await page.getByRole("button", { name: /^Водитель / }).click();
  await expect(page).toHaveURL("/signup/profile");
  await page.getByLabel("Имя", { exact: true }).fill("Test");
  await page.getByLabel("Фамилия", { exact: true }).fill("Driver");
  await page.getByLabel("Дата рождения").fill("15.05.1998");
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await next.click();
  await expect(page).toHaveURL("/signup/username");
  const initialUsername = page.getByLabel("Username", { exact: true });
  await expect(initialUsername).toHaveValue("test_driver");
  const registeredUsername = `driver_${randomBytes(8).toString("hex")}`;
  await initialUsername.fill(registeredUsername);
  const [signup] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          "/api/auth/registration/email/complete" &&
        response.request().method() === "POST",
    ),
    page.getByRole("button", { name: "Создать аккаунт" }).click(),
  ]);
  expect(signup.status()).toBe(200);
  // A full document navigation can discard the Chromium response body.
  // HTTP integration tests assert the exact completion DTO; here verify
  // the resulting browser session and account without intercepting traffic.
  await expect(page).toHaveURL("/dashboard");
  const initialSession = await page.request.get("/api/auth/get-session");
  expect(initialSession.status()).toBe(200);
  expect(await initialSession.json()).toMatchObject({
    user: { email, emailVerified: true },
  });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Обзор");
  await expect(
    page.getByText("Водитель", { exact: true }).first(),
  ).toBeVisible();
  const sidebar = page.locator(".movaro-workspace-sidebar:visible");
  await expect(sidebar).toHaveCount(1);
  const collapse = sidebar.getByRole("button", { name: "Свернуть меню" });
  await expect(collapse).toHaveAttribute("aria-expanded", "true");
  await expect(
    page.getByRole("banner").getByRole("button", { name: "Свернуть меню" }),
  ).toHaveCount(0);
  const gap = await sidebar.evaluate((element) => {
    const nav = element.querySelector("nav");
    const account = element.querySelector(".movaro-workspace-account");
    if (!nav || !account) return null;
    return (
      account.getBoundingClientRect().top - nav.getBoundingClientRect().bottom
    );
  });
  expect(gap).toBe(15);
  await collapse.click();
  await expect(
    sidebar.getByRole("button", { name: "Развернуть меню" }),
  ).toHaveAttribute("aria-expanded", "false");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Развернуть меню" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Развернуть меню" }).click();
  await checkWorkspaceMobile(page, "Разделы");
  expect((await page.request.get("/api/auth/company")).status()).toBe(403);
  await page.goto("/account/company");
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Раздел доступен только владельцу компании.",
  );
  await expect(page.getByRole("banner")).toHaveCount(0);
  await expect(page.getByLabel("Название компании")).toHaveCount(0);
  await page.goto("/account/preferences");
  await page.getByRole("button", { name: "English", exact: true }).click();
  await expect(page).toHaveURL("/account/preferences");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  expect(
    await (await page.request.get("/api/auth/profile/locale")).json(),
  ).toEqual({ locale: "en" });
  // Navigation uses the local preference; only the next login restores
  // the account preference from the server.
  await page.context().addCookies([
    {
      name: "NEXT_LOCALE",
      value: "ru",
      url: "http://127.0.0.1:3110",
    },
  ]);
  await page.goto("/dashboard");
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  expect(
    await (await page.request.get("/api/auth/profile/locale")).json(),
  ).toEqual({ locale: "en" });
  await page.goto("/account/preferences");
  await page.getByRole("button", { name: "English", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  const secondDevice = await browser.newContext({
    extraHTTPHeaders: ingressHeaders("198.51.100.40"),
  });
  try {
    const other = await secondDevice.newPage();
    await other.goto("http://127.0.0.1:3110/login");
    await other.getByLabel("Электронная почта").fill(email);
    await other.getByLabel("Пароль", { exact: true }).fill(password);
    await other.getByRole("button", { name: "Войти", exact: true }).click();
    await expect(other).toHaveURL("http://127.0.0.1:3110/dashboard");
    await expect(other.locator("html")).toHaveAttribute("lang", "en");
    // Exercise route guards on the separately authenticated second device.
    // Keep this rapid route matrix independent of the primary profile flow.
    for (const guest of [
      "login",
      "signup",
      "signup/wait",
      "signup/role",
      "signup/profile",
      "signup/username",
      "signup/telegram",
      "forgot-password",
      "reset-password",
    ]) {
      await other.goto(`http://127.0.0.1:3110/${guest}`);
      await expect(other).toHaveURL("http://127.0.0.1:3110/dashboard");
    }
    for (const role of ["company-owner", "dispatcher"]) {
      const denied = await other.request.get(
        `http://127.0.0.1:3110/api/auth/cabinet/${role}`,
      );
      expect(denied.status()).toBe(403);
    }
    for (const obsolete of [
      "/cabinet",
      "/cabinet/driver",
      "/cabinet/company-owner",
      "/cabinet/dispatcher",
      "/telegram/registration",
    ]) {
      const response = await other.goto(`http://127.0.0.1:3110${obsolete}`);
      expect(response?.status()).toBe(404);
    }
    // Sign out the second device using the workspace account menu.
    await other.goto("http://127.0.0.1:3110/dashboard");
    await other.getByRole("button", { name: "Account menu" }).click();
    await other.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(other).toHaveURL("http://127.0.0.1:3110/login");
    const signedOut = await other.request.get(
      "http://127.0.0.1:3110/api/auth/get-session",
    );
    expect(signedOut.status()).toBe(200);
    expect(await signedOut.json()).toBeNull();
  } finally {
    await secondDevice.close();
  }
  await page.getByRole("button", { name: "Русский", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await expect(page).toHaveURL("/account/preferences");
  await page.goto("/dashboard");
  await expect(page).toHaveURL("/dashboard");
  await page.getByRole("button", { name: "Свернуть меню" }).click();
  await page.getByRole("link", { name: "Настройки аккаунта" }).click();
  await expect(page).toHaveURL("/account");
  await expect(
    page.getByRole("button", { name: "Развернуть меню" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Настройки", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Развернуть меню" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Настройки");
  const obsoleteProfile = await page.request.post("/api/auth/profile", {
    headers: { origin: "http://127.0.0.1:3110" },
    data: {},
  });
  expect(obsoleteProfile.status()).toBe(404);
  const profile = await page.request.get("/api/auth/profile");
  expect(profile.status()).toBe(200);
  expect(await profile.json()).toEqual({
    firstName: "Test",
    lastName: "Driver",
    role: "DRIVER",
    birthDate: "1998-05-15",
    timeZone: "Europe/Moscow",
  });
  const personal = page.getByRole("region", { name: "Персональные данные" });
  await expect(personal.getByLabel("Имя")).toHaveValue("Test");
  await personal.getByLabel("Имя").fill("Updated");
  await personal.getByLabel("Дата рождения").fill("29.02.1996");
  await personal.getByRole("button", { name: "Сохранить данные" }).click();
  await expect(
    personal.getByText("Персональные данные сохранены."),
  ).toBeVisible();
  await page.reload();
  await expect(personal.getByLabel("Имя")).toHaveValue("Updated");
  await expect(personal.getByLabel("Дата рождения")).toHaveValue("29.02.1996");
  const photoSettings = page.getByRole("region", {
    name: "Фотография профиля",
  });
  const photoInput = photoSettings.locator('input[type="file"]');
  await expect(
    photoSettings.getByRole("button", { name: "Загрузить фото" }),
  ).toBeEnabled();
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAGUlEQVR4nGPUiKpgIAUwkaR6VMOohiGlAQAvmQEab3goXgAAAABJRU5ErkJggg==",
    "base64",
  );
  await photoInput.setInputFiles({
    name: "photo.png",
    mimeType: "image/png",
    buffer: png,
  });
  await expect(photoSettings.getByText("Фотография сохранена.")).toBeVisible();
  const accountMenu = page.getByRole("button", { name: "Меню аккаунта" });
  await expect(accountMenu.locator("img")).toBeVisible();
  await expect(
    photoSettings.getByRole("img", { name: "Фотография профиля" }),
  ).toBeVisible();
  await page.reload();
  await expect(
    photoSettings.getByRole("img", { name: "Фотография профиля" }),
  ).toBeVisible();
  const invalidDelete = await page.request.delete("/api/auth/profile/photo", {
    headers: { origin: new URL(page.url()).origin },
    data: { unexpected: true },
  });
  expect(invalidDelete.status()).toBe(400);
  const retainedPhoto = await page.request.get("/api/auth/profile/photo");
  expect(retainedPhoto.status()).toBe(200);
  await photoSettings.getByRole("button", { name: "Удалить фото" }).click();
  const [removedPhoto] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/auth/profile/photo" &&
        response.request().method() === "DELETE",
    ),
    photoSettings.getByRole("button", { name: "Подтвердить" }).click(),
  ]);
  expect(removedPhoto.status()).toBe(200);
  expect(await removedPhoto.json()).toEqual({ success: true });
  await expect(photoSettings.getByText("Фотография удалена.")).toBeVisible();
  await expect(
    photoSettings.getByRole("img", { name: "Без фотографии" }),
  ).toBeVisible();
  await expect(accountMenu.locator("img")).toHaveCount(0);
  const deletedPhoto = await page.request.get("/api/auth/profile/photo");
  expect(deletedPhoto.status()).toBe(404);
  const settings = await page.request.get("/api/auth/username/settings");
  expect(settings.status()).toBe(200);
  expect(await settings.json()).toEqual({
    username: registeredUsername,
    nextChangeAt: null,
  });
  const username = `driver_${randomBytes(8).toString("hex")}`;
  const settingsUsername = page.getByLabel("Username", { exact: true });
  await expect(settingsUsername).toHaveValue(registeredUsername);
  await settingsUsername.fill(username);
  const [assigned] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/auth/username/settings" &&
        response.request().method() === "POST",
    ),
    page.getByRole("button", { name: "Сохранить username" }).click(),
  ]);
  expect(assigned.status()).toBe(200);
  const changed = await assigned.json();
  expect(changed.username).toBe(username);
  expect(Date.parse(changed.nextChangeAt)).toBeGreaterThan(Date.now());
  await expect(page.getByText("Username сохранён.")).toBeVisible();
  await expect(settingsUsername).toHaveValue(username);
  await expect(settingsUsername).toHaveAttribute("readonly", "");
  await page.reload();
  await expect(settingsUsername).toHaveValue(username);
  await expect(settingsUsername).toHaveAttribute("readonly", "");
  await expect(page.getByRole("main").getByText("Водитель")).toBeVisible();
  await expect(
    page.getByRole("main").getByText(email, { exact: true }),
  ).toBeVisible();
  const active = await page.request.get("/api/auth/get-session");
  expect(active.status()).toBe(200);
  expect(await active.json()).toMatchObject({
    user: { email, emailVerified: true },
  });
  const cookies = await page.context().cookies();
  const sessionCookie = cookies.find(({ name }) =>
    name.endsWith("session_token"),
  );
  if (!sessionCookie) throw new Error("Expected session cookie");
  expect(sessionCookie.httpOnly).toBe(true);
  const cookie = `${sessionCookie.name}=${sessionCookie.value}`;
  const replay = await request.get("/api/auth/get-session", {
    headers: { cookie },
  });
  expect(replay.status()).toBe(200);
  expect(await replay.json()).toMatchObject({
    user: { email, emailVerified: true },
  });
});

test.describe("Independent session lifecycle", () => {
  // Use a fresh registered account and client, not the profile test's session.
  test.use({ extraHTTPHeaders: ingressHeaders("198.51.100.15") });

  test("real session revocation, password rotation, logout and recovery", async ({
    page,
    playwright,
    request,
  }) => {
    const { email, password } = await registerDriver(page, playwright.request);
    await page.getByRole("link", { name: "Настройки", exact: true }).click();
    await expect(page).toHaveURL("/account");
    const sessionCookie = (await page.context().cookies()).find(({ name }) =>
      name.endsWith("session_token"),
    );
    if (!sessionCookie) throw new Error("Expected session cookie");
    expect(sessionCookie.httpOnly).toBe(true);
    const cookie = `${sessionCookie.name}=${sessionCookie.value}`;

    const secondary = await request.post("/api/auth/sign-in/email", {
      headers: { origin: new URL(page.url()).origin },
      data: { email, password },
    });
    expect(secondary.status()).toBe(200);
    await page
      .getByRole("link", { name: "Активные сеансы", exact: true })
      .click();
    await expect(page).toHaveURL("/account/sessions");
    const sessions = page.getByRole("region", { name: "Активные сеансы" });
    await expect(sessions.getByText("Текущий сеанс")).toBeVisible();
    await sessions.getByRole("button", { name: "Обновить список" }).click();
    await expect(sessions.getByRole("listitem")).toHaveCount(2);
    await sessions
      .getByRole("button", { name: "Завершить другие сеансы" })
      .click();
    await sessions.getByRole("button", { name: "Подтвердить" }).click();
    await expect(sessions.getByRole("listitem")).toHaveCount(1);
    const secondaryRevoked = await request.get("/api/auth/get-session");
    expect(secondaryRevoked.status()).toBe(200);
    expect(await secondaryRevoked.json()).toBeNull();

    await page.getByRole("link", { name: "Безопасность", exact: true }).click();
    const newPassword = randomBytes(24).toString("hex");
    await page.getByLabel("Текущий пароль", { exact: true }).fill(password);
    await page.getByLabel("Новый пароль", { exact: true }).fill(newPassword);
    await page.getByLabel("Повторите новый пароль").fill(newPassword);
    const [passwordChanged] = await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/auth/change-password" &&
          response.request().method() === "POST",
      ),
      page.getByRole("button", { name: "Изменить пароль" }).click(),
    ]);
    expect(passwordChanged.status(), "Password change HTTP status").toBe(200);
    await expect(
      page.getByText("Пароль изменён. Другие сеансы завершены."),
    ).toBeVisible();
    await expect(page.getByLabel("Текущий пароль")).toHaveValue("");
    await expect(page.getByLabel("Новый пароль", { exact: true })).toHaveValue(
      "",
    );
    const previous = await request.get("/api/auth/get-session", {
      headers: { cookie },
    });
    expect(previous.status()).toBe(200);
    expect(await previous.json()).toBeNull();
    const rotated = (await page.context().cookies()).find(({ name }) =>
      name.endsWith("session_token"),
    );
    if (!rotated) throw new Error("Expected rotated session cookie");
    expect(rotated.httpOnly).toBe(true);
    expect(rotated.value).not.toBe(sessionCookie.value);
    // Observe the actual response after rotation, without logging credentials.
    const [sessionList] = await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/auth/sessions" &&
          response.request().method() === "GET",
      ),
      page.getByRole("link", { name: "Активные сеансы", exact: true }).click(),
    ]);
    expect(sessionList.status(), "Session list after password rotation").toBe(
      200,
    );
    await expect(page).toHaveURL("/account/sessions");
    await expect(sessions.getByText("Текущий сеанс")).toBeVisible();
    await expect(sessions.getByRole("listitem")).toHaveCount(1);
    const rotatedCookie = `${rotated.name}=${rotated.value}`;
    await page.getByRole("button", { name: "Выйти", exact: true }).click();
    await expect(page).toHaveURL("/login");
    const revoked = await request.get("/api/auth/get-session", {
      headers: { cookie: rotatedCookie },
    });
    expect(revoked.status()).toBe(200);
    expect((await revoked.json()) === null).toBe(true);
    const remainingCookies = await page.context().cookies();
    expect(
      remainingCookies.filter(({ name }) => name.endsWith("session_token")),
    ).toHaveLength(0);
    for (const path of [
      "/account",
      "/account/security",
      "/account/sessions",
      "/account/telegram",
      "/account/preferences",
      "/account/company",
      "/dashboard",
    ]) {
      await page.goto(path);
      await expect(page).toHaveURL("/login");
    }

    // Enter the real SMTP reset code through Web.
    const resetRequest = await page.request.post(
      "/api/auth/request-password-reset",
      {
        headers: { origin: new URL(page.url()).origin },
        data: { email },
      },
    );
    expect(resetRequest.status()).toBe(200);
    const resetMail = await playwright.request.newContext({
      extraHTTPHeaders: {},
    });
    const code = await (async () => {
      try {
        return await verificationMessage(resetMail, email, "reset");
      } finally {
        await resetMail.dispose();
      }
    })();
    const retired = `/api/auth/reset-password/${code}`;
    expect(
      (await page.request.get(retired, { maxRedirects: 0 })).status(),
    ).toBe(404);
    expect(
      (
        await page.request.get(`${retired}?callbackURL=https://example.test`, {
          maxRedirects: 0,
        })
      ).status(),
    ).toBe(404);
    await page.goto("/reset-password");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Новый пароль",
    );
    await page.getByLabel("Код подтверждения").fill(code);
    const resetPassword = randomBytes(24).toString("hex");
    await page.getByLabel("Новый пароль", { exact: true }).fill(resetPassword);
    await page.getByRole("button", { name: "Сохранить пароль" }).click();
    await expect(page).toHaveURL("/login?reset=done");
    await expect(page.getByRole("status")).toContainText(
      "Пароль изменён. Войдите с новым паролем.",
    );
    expect(
      await (await page.request.get("/api/auth/get-session")).json(),
    ).toBeNull();
    await page.goto("/reset-password");
    await page.getByLabel("Код подтверждения").fill(code);
    await page.getByLabel("Новый пароль", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Сохранить пароль" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "Код недействителен или устарел.",
    );
  });
});

async function registerDriver(page: Page, request: APIRequest) {
  const email = `${randomBytes(12).toString("hex")}@example.test`;
  const password = randomBytes(24).toString("hex");
  await page.goto("/signup");
  await page.getByLabel("Электронная почта").fill(email);
  await page.getByLabel("Пароль", { exact: true }).fill(password);
  const next = page.getByRole("button", { name: "Продолжить", exact: true });
  await next.click();
  await expect(page).toHaveURL("/signup/wait");
  const mail = await request.newContext({ extraHTTPHeaders: {} });
  const registrationCode = await (async () => {
    try {
      return await verificationMessage(mail, email);
    } finally {
      await mail.dispose();
    }
  })();
  await page.getByLabel("Код подтверждения").fill(registrationCode);
  await page.getByRole("button", { name: "Подтвердить код" }).click();
  await expect(page).toHaveURL("/signup/role");
  await page.getByRole("button", { name: /^Водитель / }).click();
  await page.getByLabel("Имя", { exact: true }).fill("Иван");
  await page.getByLabel("Фамилия", { exact: true }).fill("Петров");
  await page.getByLabel("Дата рождения").fill("15.05.1998");
  await next.click();
  await expect(page).toHaveURL("/signup/username");
  await page
    .getByLabel("Username", { exact: true })
    .fill(`driver_${randomBytes(8).toString("hex")}`);
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
  await expect(page).toHaveURL("/dashboard");
  return { email, password };
}

async function registerCompanyOwner(
  page: Page,
  request: APIRequest,
  companyName: string,
) {
  const email = `${randomBytes(12).toString("hex")}@example.test`;
  const password = randomBytes(24).toString("hex");
  await page.goto("/signup");
  await page.getByLabel("Электронная почта").fill(email);
  await page.getByLabel("Пароль", { exact: true }).fill(password);
  const next = page.getByRole("button", { name: "Продолжить", exact: true });
  await next.click();
  await expect(page).toHaveURL("/signup/wait");
  const mail = await request.newContext({ extraHTTPHeaders: {} });
  const registrationCode = await (async () => {
    try {
      return await verificationMessage(mail, email);
    } finally {
      await mail.dispose();
    }
  })();
  await page.getByLabel("Код подтверждения").fill(registrationCode);
  await page.getByRole("button", { name: "Подтвердить код" }).click();
  await expect(page).toHaveURL("/signup/role");
  await page.getByRole("button", { name: /^Владелец компании / }).click();
  await page.getByLabel("Имя", { exact: true }).fill("Test");
  await page.getByLabel("Фамилия", { exact: true }).fill("Owner");
  await page.getByLabel("Дата рождения").fill("15.05.1998");
  await page.getByLabel("Название компании").fill(companyName);
  const picker = page.getByRole("button", {
    name: "Регионы выполнения работ",
  });
  await picker.click();
  const search = page.getByRole("textbox", { name: "Поиск региона" });
  await search.fill("Москва");
  await page.getByRole("button", { name: "Москва", exact: true }).click();
  await expect(search).toBeHidden();
  await expect(picker).toHaveAttribute("aria-expanded", "false");
  await next.click();
  await expect(page).toHaveURL("/signup/username");
  await page
    .getByLabel("Username", { exact: true })
    .fill(`owner_${randomBytes(8).toString("hex")}`);
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
  await expect(page).toHaveURL("/dashboard");
}

test.describe("Independent company owner", () => {
  // The driver scenario exercises many live session checks in the same window.
  // Distinct synthetic clients must not consume each other's IP budget.
  test.use({ extraHTTPHeaders: ingressHeaders("198.51.100.11") });

  test("owner creates a company and updates its own settings", async ({
    page,
    playwright,
  }) => {
    await page.goto("/account/company");
    await expect(page).toHaveURL("/login");
    await registerCompanyOwner(page, playwright.request, "Synthetic company");
    const picker = page.getByRole("button", {
      name: "Регионы выполнения работ",
    });
    const search = page.getByRole("textbox", { name: "Поиск региона" });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Обзор");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.goto("/account/preferences");
    const appearance = page.getByRole("region", { name: "Оформление" });
    await appearance
      .getByRole("button", { name: "Светлая", exact: true })
      .click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await appearance
      .getByRole("button", { name: "Тёмная", exact: true })
      .click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.goto("/dashboard");
    const viewport = page.viewportSize();
    if (!viewport) throw new Error("Expected viewport");
    try {
      await page.setViewportSize({ width: 375, height: 812 });
      await expect(
        page.getByRole("navigation", { name: "Мобильная навигация" }),
      ).toBeVisible();
    } finally {
      await page.setViewportSize(viewport);
    }
    await expect(page.getByRole("link", { name: "Моя компания" })).toHaveCount(
      0,
    );
    await page.getByRole("link", { name: "Настройки", exact: true }).click();
    await page.getByRole("link", { name: "Моя компания", exact: true }).click();
    await expect(page).toHaveURL("/account/company");
    await expect(page.getByRole("banner")).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Моя компания", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Настройки",
    );
    const name = page.getByLabel("Название компании");
    try {
      await expect(name).toHaveValue("Synthetic company");
    } catch (error) {
      // Report only HTTP statuses and known UI failure states, never account data.
      const response = await page.request.get("/api/auth/company");
      const alerts = await page
        .getByRole("main")
        .getByRole("alert")
        .allTextContents();
      console.error("Company settings did not render", {
        companyStatus: response.status(),
        denied: alerts.some((text) => text.includes("Раздел доступен только")),
        missing: alerts.some((text) => text.includes("Компания не найдена")),
        unavailable: alerts.some((text) =>
          text.includes("Не удалось загрузить компанию"),
        ),
        hasAlert: alerts.length > 0,
      });
      throw error;
    }
    const initial = await page.request.get("/api/auth/company");
    expect(initial.status()).toBe(200);
    expect(await initial.json()).toMatchObject({
      name: "Synthetic company",
      status: "ACTIVE",
      regions: [{ name: "Москва" }],
    });
    await name.fill("Updated synthetic company");
    await picker.click();
    await search.fill("Рязан");
    await page
      .getByRole("button", { name: "Рязанская область", exact: true })
      .click();
    await expect(search).toBeHidden();
    await expect(picker).toHaveAttribute("aria-expanded", "false");
    await page.getByRole("button", { name: "Сохранить изменения" }).click();
    await expect(page.getByRole("status")).toContainText(
      "Настройки компании сохранены.",
    );
    await expect(name).toHaveValue("Updated synthetic company");
    await expect(
      page.getByRole("banner").getByRole("button", { name: "Меню аккаунта" }),
    ).toHaveCount(0);
    await expect(
      page
        .locator(".movaro-workspace-sidebar:visible")
        .getByRole("button", { name: "Меню аккаунта" }),
    ).toBeVisible();
    await page.reload();
    await expect(page.getByRole("banner")).toHaveCount(0);
    await expect(name).toHaveValue("Updated synthetic company");
    await expect(picker).toContainText("Выбрано регионов: 2");
    await name.fill("Cancelled");
    await page.getByRole("button", { name: "Отмена", exact: true }).click();
    await expect(name).toHaveValue("Updated synthetic company");

    await page.goto("/drivers");
    const main = page.getByRole("main");
    await expect(main.getByText("Пока нет водителей")).toBeVisible();
    await main.getByRole("link", { name: "Архив", exact: true }).click();
    await expect(page).toHaveURL("/drivers?ended=1");
    await expect(main.getByText("Архив пуст")).toBeVisible();
    await page.reload();
    await expect(main.getByText("Архив пуст")).toBeVisible();
    await expect(main.getByRole("link", { name: "Архив" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await main.getByRole("link", { name: "Действующие" }).click();
    await expect(page).toHaveURL("/drivers");
    await page.goto("/drivers?offset=50");
    const previous = main.getByRole("link", { name: "Назад", exact: true });
    await expect(previous).toBeVisible();
    await page.goto("/drivers?offset=50&offset=0");
    await expect(main.getByText("Пока нет водителей")).toBeVisible();
    await expect(previous).toHaveCount(0);
    await main.getByRole("link", { name: "Приглашения" }).click();
    await expect(page).toHaveURL("/drivers/invitations");
    await main.getByRole("button", { name: "Создать приглашение" }).click();
    await expect(main.getByText("Приглашение создано")).toBeVisible();
    await main.getByRole("button", { name: "Закрыть", exact: true }).click();
    const revoke = main.getByRole("button", { name: "Отозвать", exact: true });
    await expect(revoke).toBeEnabled();
    await revoke.click();
    const dialog = page.getByRole("dialog", { name: "Отозвать приглашение?" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Отмена", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(revoke).toBeFocused();
    await expect(main.getByText("Ожидает принятия")).toBeVisible();
    await revoke.click();
    await dialog.getByRole("button", { name: "Отозвать", exact: true }).click();
    await expect(main.getByText("Отозвано", { exact: true })).toBeVisible();
    await expect(revoke).toHaveCount(0);
    await page.setViewportSize({ width: 320, height: 740 });
    try {
      await page.goto("/equipment");
      await expect(main.getByText("Пока нет техники")).toBeVisible();
      await main.getByRole("link", { name: "Добавить технику" }).click();
      await expect(page).toHaveURL("/equipment/new");
      await expect(main.getByLabel("Госномер")).toBeVisible();
      await expect(main.getByLabel("Госномер")).toHaveAttribute("required", "");
      await main
        .getByRole("button", { name: "Сохранить", exact: true })
        .click();
      await expect(main.getByLabel("Госномер")).toHaveAttribute(
        "aria-invalid",
        "true",
      );
      await expect(
        main.getByLabel("Категория", { exact: true }),
      ).toHaveAttribute("aria-invalid", "true");
      await expect(page).toHaveURL("/equipment/new");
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
      await page.setViewportSize(viewport);
    }
    await page.goto("/account/preferences");
    await page.getByRole("button", { name: "English", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page).toHaveURL("/account/preferences");
    await page.goto("/account/company");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Settings",
    );
    await expect(page.getByLabel("Company name")).toHaveValue(
      "Updated synthetic company",
    );
  });
});

test.describe("Independent fleet scenarios", () => {
  // A separate synthetic owner keeps company settings and fleet navigation independent.
  test.use({ extraHTTPHeaders: ingressHeaders("198.51.100.13") });

  test("owner and driver view real fleet screens", async ({
    browser,
    page,
    playwright,
  }) => {
    await registerCompanyOwner(
      page,
      playwright.request,
      "Updated synthetic company",
    );
    const driverContext = await browser.newContext({
      baseURL: "http://127.0.0.1:3110",
      extraHTTPHeaders: ingressHeaders("198.51.100.12"),
      viewport: { width: 1280, height: 800 },
    });
    try {
      const driver = await driverContext.newPage();
      await registerDriver(driver, playwright.request);
      await checkFleet(page, driver);
    } finally {
      await driverContext.close();
    }
  });
});

test.describe("Independent calendar scenarios", () => {
  test.use({ extraHTTPHeaders: ingressHeaders("198.51.100.14") });

  test("owner views real calendar events", async ({ page, playwright }) => {
    await registerCompanyOwner(page, playwright.request, "Synthetic calendar");
    await checkCalendar(page);
  });
});

test.describe("Independent maintenance history", () => {
  test.use({ extraHTTPHeaders: ingressHeaders("198.51.100.15") });

  test("owner records historical work, meters and maintenance rules", async ({
    page,
    playwright,
  }) => {
    await registerCompanyOwner(page, playwright.request, "Synthetic history");
    await checkMaintenanceHistory(page);
  });
});

test.describe("Independent maintenance lifecycle", () => {
  test.use({ extraHTTPHeaders: ingressHeaders("198.51.100.16") });

  test("owner plans, edits, starts, completes and cancels maintenance", async ({
    page,
    playwright,
  }) => {
    await registerCompanyOwner(page, playwright.request, "Synthetic lifecycle");
    await checkMaintenanceLifecycle(page);
  });
});

test.describe("Independent order read screens", () => {
  test.use({ extraHTTPHeaders: ingressHeaders("198.51.100.17") });

  test("owner reads real order list and details", async ({
    page,
    playwright,
  }) => {
    await registerCompanyOwner(page, playwright.request, "Synthetic orders");
    await checkOrderReads(page);
  });
});

test.describe("Independent order draft recovery", () => {
  test.use({ extraHTTPHeaders: ingressHeaders("198.51.100.22") });

  test("owner recovers autosave and leaves unsaved drafts", async ({
    page,
    playwright,
  }) => {
    await registerCompanyOwner(
      page,
      playwright.request,
      "Synthetic order recovery",
    );
    await checkOrderDraftRecovery(page);
  });
});

test.describe("Independent order submission", () => {
  test.use({ extraHTTPHeaders: ingressHeaders("198.51.100.23") });

  test("owner saves and submits a multi-line order", async ({
    page,
    playwright,
  }) => {
    await registerCompanyOwner(
      page,
      playwright.request,
      "Synthetic order submission",
    );
    await checkOrderSubmission(page);
  });
});

test.describe("Independent order label screens", () => {
  test.use({ extraHTTPHeaders: ingressHeaders("198.51.100.18") });

  test("owner manages and filters private order labels", async ({
    page,
    playwright,
  }) => {
    await registerCompanyOwner(page, playwright.request, "Synthetic labels");
    await checkOrderLabels(page);
  });
});

test.describe("Independent order attachment screens", () => {
  test.use({ extraHTTPHeaders: ingressHeaders("198.51.100.19") });

  test("owner manages private files and reconciles a lost response", async ({
    page,
    playwright,
  }) => {
    await registerCompanyOwner(page, playwright.request, "Synthetic files");
    await checkOrderAttachments(page);
  });
});

test.describe("Independent order archive screens", () => {
  test.use({ extraHTTPHeaders: ingressHeaders("198.51.100.20") });

  test("owner archives and restores a draft without losing private data", async ({
    page,
    playwright,
  }) => {
    await registerCompanyOwner(page, playwright.request, "Synthetic archive");
    await checkOrderArchive(page);
  });
});

test.describe("Independent order duplicate screens", () => {
  test.use({ extraHTTPHeaders: ingressHeaders("198.51.100.21") });

  test("owner duplicates a draft and recovers a committed lost response", async ({
    page,
    playwright,
  }) => {
    await registerCompanyOwner(page, playwright.request, "Synthetic duplicate");
    await checkOrderDuplicate(page);
  });
});

test.describe("Independent order template screens", () => {
  test.use({ extraHTTPHeaders: ingressHeaders("198.51.100.24") });
  test("owner creates, renames, uses and deletes a private template", async ({
    page,
    playwright,
  }) => {
    await registerCompanyOwner(
      page,
      playwright.request,
      "Synthetic order templates",
    );
    await checkOrderTemplates(page);
  });
});

test.describe("Independent recurring order screens", () => {
  test.use({ extraHTTPHeaders: ingressHeaders("198.51.100.25") });
  test("owner creates, pauses, edits, resumes and stops a private recurring series", async ({
    page,
    playwright,
  }) => {
    await registerCompanyOwner(
      page,
      playwright.request,
      "Synthetic recurring orders",
    );
    await checkOrderSeries(page);
  });
});
