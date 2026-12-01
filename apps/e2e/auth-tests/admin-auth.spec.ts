import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { ingressHeaders } from "./ingress-headers";
import { checkWorkspaceMobile } from "./workspace-mobile";
import { captureDesignPage, captureWorkspace } from "./workspace-preview";

test.use({ extraHTTPHeaders: ingressHeaders("198.51.100.20") });

test("administrator uses the isolated admin application and can sign out", async ({
  browser,
  page,
  request,
}) => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const database = process.env.AUTH_BROWSER_DATABASE_URL;
  if (!database) throw new Error("Isolated browser database required");
  const origin = "http://127.0.0.1:3111";
  const email = `admin-${randomBytes(8).toString("hex")}@example.test`;
  const password = randomBytes(24).toString("hex");
  execFileSync("node", ["packages/auth/dist/admin-cli.js"], {
    cwd: root,
    env: { ...process.env, NODE_ENV: "test", DATABASE_URL: database },
    input: JSON.stringify({
      email,
      password,
      firstName: "Test",
      lastName: "Administrator",
      birthDate: "1998-05-15",
    }),
    stdio: ["pipe", "ignore", "ignore"],
    timeout: 15_000,
  });
  await page.goto(`${origin}/`);
  await expect(page).toHaveURL(`${origin}/login`);
  await captureDesignPage(page, test.info(), "admin-login");
  const localePath = `${origin}/api/auth/profile/locale`;
  expect((await page.request.get(localePath)).status()).toBe(401);
  await page.getByLabel("Электронная почта").fill(email);
  await page.getByLabel("Пароль").fill(password);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page).toHaveURL(`${origin}/`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Обзор");
  await expect(
    page.getByRole("main").getByText("Test Administrator"),
  ).toBeVisible();
  await expect(
    page.getByRole("main").getByText("Глобальный администратор"),
  ).toBeVisible();
  await captureWorkspace(page, test.info(), "admin");
  await expect(page.getByRole("link", { name: "Обзор" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByRole("link", { name: "Настройки" })).toHaveCount(0);
  await page.getByRole("button", { name: "Свернуть меню" }).click();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Развернуть меню" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Развернуть меню" }).click();
  await checkWorkspaceMobile(page, "Разделы");
  expect(await (await page.request.get(localePath)).json()).toEqual({
    locale: "ru",
  });
  const invalidLocale = await page.request.post(localePath, {
    headers: { origin },
    data: { locale: "en", userId: "other" },
  });
  expect(invalidLocale.status()).toBe(400);
  const untrustedOrigin = await page.request.post(localePath, {
    headers: { origin: "https://untrusted.invalid" },
    data: { locale: "en" },
  });
  expect(untrustedOrigin.status()).toBe(403);
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page).toHaveURL(`${origin}/`);
  expect(await (await page.request.get(localePath)).json()).toEqual({
    locale: "en",
  });
  await page
    .context()
    .addCookies([{ name: "NEXT_LOCALE", value: "ru", url: origin }]);
  await page.goto(origin);
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  expect(await (await page.request.get(localePath)).json()).toEqual({
    locale: "en",
  });
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  const secondDevice = await browser.newContext({
    extraHTTPHeaders: ingressHeaders("198.51.100.41"),
  });
  try {
    const other = await secondDevice.newPage();
    await other.goto(`${origin}/login`);
    await other.getByLabel("Электронная почта").fill(email);
    await other.getByLabel("Пароль").fill(password);
    await other.getByRole("button", { name: "Войти", exact: true }).click();
    await expect(other).toHaveURL(`${origin}/`);
    await expect(other.locator("html")).toHaveAttribute("lang", "en");
    expect(
      (
        await other.request.post(`${origin}/api/auth/sign-out`, {
          headers: { origin },
          data: {},
        })
      ).status(),
    ).toBe(200);
  } finally {
    await secondDevice.close();
  }
  await page.getByRole("button", { name: "RU", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await page.getByRole("link", { name: "Категории спецтехники" }).click();
  await expect(page).toHaveURL(`${origin}/directories/equipment`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Категории спецтехники",
  );
  await expect(
    page.getByRole("switch", { name: "Статус: Экскаватор", exact: true }),
  ).toHaveAttribute("aria-checked", "true");
  await checkWorkspaceMobile(page, "Разделы");
  await captureDesignPage(page, test.info(), "admin-categories");
  const suffix = randomBytes(5).toString("hex");
  const name = `Тест ${suffix}`;
  const addCategory = page.getByRole("button", { name: "Добавить категорию" });
  const createDialog = page.getByRole("dialog", { name: "Добавить категорию" });
  await addCategory.click();
  await expect(createDialog).toBeVisible();
  await captureWorkspace(page, test.info(), "dialog");
  await page.keyboard.press("Escape");
  await expect(createDialog).toHaveCount(0);
  await expect(addCategory).toBeFocused();
  await addCategory.click();
  await expect(createDialog).toBeVisible();
  await createDialog.getByLabel("Название (RU)").fill(name);
  await createDialog.getByLabel("Название (EN)").fill(`Test ${suffix}`);
  await createDialog
    .getByRole("button", { name: "Сохранить", exact: true })
    .click();
  await expect(createDialog).toHaveCount(0);
  const toggle = page.getByRole("switch", { name: `Статус: ${name}` });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await page.getByRole("button", { name: `Редактировать: ${name}` }).click();
  const editDialog = page.getByRole("dialog", {
    name: "Редактировать",
    exact: true,
  });
  await expect(editDialog).toBeVisible();
  await editDialog.getByLabel("Название (RU)").fill(`Новая ${suffix}`);
  await editDialog
    .getByRole("button", { name: "Сохранить", exact: true })
    .click();
  await expect(editDialog).toHaveCount(0);
  await page.getByLabel("Поиск по названию").fill(suffix);
  await page.getByRole("button", { name: "Найти", exact: true }).click();
  await expect(
    page.getByRole("switch", { name: `Статус: Новая ${suffix}` }),
  ).toHaveAttribute("aria-checked", "false");
  await page.reload();
  await expect(
    page.getByRole("switch", { name: `Статус: Новая ${suffix}` }),
  ).toHaveAttribute("aria-checked", "false");
  await page.goto(origin);
  const cookies = await page.context().cookies(origin);
  const admin = cookies.find((cookie) =>
    cookie.name.endsWith("movaro-admin.session_token"),
  );
  expect(admin?.httpOnly).toBe(true);
  if (!admin) throw new Error("Expected admin session");
  const header = `${admin.name}=${admin.value}`;
  const publicSession = await request.get(
    "http://127.0.0.1:3110/api/auth/get-session",
    { headers: { cookie: header } },
  );
  expect(await publicSession.json()).toBeNull();
  const publicLocale = await request.get(
    "http://127.0.0.1:3110/api/auth/profile/locale",
    { headers: { cookie: header } },
  );
  expect(publicLocale.status()).toBe(401);
  await page.reload();
  await expect(
    page.getByRole("main").getByText("Test Administrator"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Меню аккаунта" }).click();
  await page.getByRole("button", { name: "Выйти", exact: true }).click();
  await expect(page).toHaveURL(`${origin}/login`);
  const revoked = await request.get(`${origin}/api/auth/get-session`, {
    headers: { cookie: header },
  });
  expect(await revoked.json()).toBeNull();
  await page.goto(`${origin}/`);
  await expect(page).toHaveURL(`${origin}/login`);
});
