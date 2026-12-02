import { expect, test } from "@playwright/test";
import { gotoLocalized } from "../locale";
import { registerAuthFixtures } from "./auth-fixtures";
import { expectAccessible, expectNoHorizontalOverflow } from "./helpers";

registerAuthFixtures();

test("login form validates locally and supports both languages and themes", async ({
  page,
}) => {
  await gotoLocalized(page, "/", "ru");
  await page.getByRole("link", { name: "Вход", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Вход");
  await expect(
    page.getByRole("link", { name: "Подтверждение почты", exact: true }),
  ).toHaveCount(0);
  let requests = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/api/auth/"))
      requests++;
  });
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page.getByText("Введите корректный email.")).toBeVisible();
  await expect(page.getByText("Проверьте длину пароля.")).toBeVisible();
  await expect(page.getByLabel("Пароль", { exact: true })).toHaveAttribute(
    "maxlength",
    "128",
  );
  await page.getByLabel("Электронная почта").fill("user@example.test");
  await page.getByLabel("Пароль", { exact: true }).fill("12345");
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page.getByText("Проверьте длину пароля.")).toBeVisible();
  expect(requests).toBe(0);
  await expectNoHorizontalOverflow(page);
  await expect(page).toHaveTitle("Orvano");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Светлая тема" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign in");
  await expect(page.getByText("Check your password length.")).toBeVisible();
  await expect(page.getByText("Проверьте длину пароля.")).toHaveCount(0);
  expect(requests).toBe(0);
  await expect(page.getByLabel("Email address")).toHaveValue(
    "user@example.test",
  );
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue(
    "12345",
  );
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page).toHaveTitle("Orvano");
  await expectAccessible(page);
});

test("registration, recovery and reset code form are navigable", async ({
  page,
}) => {
  await gotoLocalized(page, "/signup", "en");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Create an account",
  );
  await expect(page.getByLabel("Email address")).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Back to sign in" }).click();
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Reset your password",
  );
  await gotoLocalized(page, "/reset-password", "en");
  await expect(page.getByLabel("Confirmation code")).toBeVisible();
  await expect(page.getByLabel("New password", { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await expectAccessible(page);
});

for (const language of [
  {
    locale: "ru",
    password: "Новый пароль",
    submit: "Сохранить пароль",
    done: "Пароль изменён. Войдите с новым паролем.",
    registered: "Аккаунт создан. Теперь вы можете войти.",
    error: "Код недействителен или устарел. Запросите новый.",
    code: "Код подтверждения",
    light: "Светлая тема",
  },
  {
    locale: "en",
    password: "New password",
    submit: "Save password",
    done: "Password changed. Sign in with your new password.",
    registered: "Your account is ready. You can now sign in.",
    error: "The code is invalid or expired. Request a new one.",
    code: "Confirmation code",
    light: "Light theme",
  },
]) {
  for (const theme of ["dark", "light"]) {
    test(`password reset feedback: ${language.locale}, ${theme}`, async ({
      page,
    }) => {
      let attempts = 0;
      await page.route("**/api/auth/reset-password", (route) => {
        expect(route.request().postDataJSON()).toEqual({
          token: "a".repeat(24),
          newPassword: "test-password",
        });
        attempts++;
        return route.fulfill(
          attempts === 1
            ? { status: 400, json: { code: "INVALID_TOKEN" } }
            : { json: { success: true } },
        );
      });
      const login = "/login";
      const reset = "/reset-password";
      await gotoLocalized(page, login, language.locale);
      await expect(page.getByText(language.done, { exact: true })).toHaveCount(
        0,
      );
      if (theme === "light") {
        await page.getByRole("button", { name: language.light }).click();
      }
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.goto(reset);
      await page.getByLabel(language.code).fill("a".repeat(24));
      const password = page.getByLabel(language.password, { exact: true });
      const submit = page.getByRole("button", { name: language.submit });
      await password.fill("test-password");
      await submit.click();
      await expect(page.getByRole("main").getByRole("alert")).toHaveText(
        language.error,
      );
      await expect(page).toHaveURL(reset);
      await expect(page.getByText(language.done, { exact: true })).toHaveCount(
        0,
      );
      await expect(password).toHaveValue("");
      await password.fill("test-password");
      await submit.click();
      await expect(page).toHaveURL(`${login}?reset=done`);
      await expect(page.getByRole("main").getByRole("status")).toHaveText(
        language.done,
      );
      await expect(
        page.getByText(language.registered, { exact: true }),
      ).toHaveCount(0);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      expect(attempts).toBe(2);
      await expectNoHorizontalOverflow(page);
      await expectAccessible(page);
      await page.goto(`${login}?verified=done`);
      await expect(page.getByRole("main").getByRole("status")).toHaveText(
        language.registered,
      );
      await expect(page.getByText(language.done, { exact: true })).toHaveCount(
        0,
      );
    });
  }
}

test("login preserves email and clears password after invalid credentials", async ({
  page,
}) => {
  await page.route("**/api/auth/sign-in/email", (route) =>
    route.fulfill({ status: 401, json: { code: "INVALID_CREDENTIALS" } }),
  );
  await gotoLocalized(page, "/login", "ru");
  const email = page.getByLabel("Электронная почта");
  const password = page.getByLabel("Пароль", { exact: true });
  const submit = page.getByRole("button", { name: "Войти", exact: true });
  await email.fill("user@example.test");
  await password.fill("test-password");
  await submit.click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Неверная электронная почта или пароль.",
  );
  await expect(email).toHaveValue("user@example.test");
  await expect(password).toHaveValue("");
  await expect(submit).toBeEnabled();
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Incorrect email or password.",
  );
  await expect(page.getByLabel("Email address")).toHaveValue(
    "user@example.test",
  );
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page).toHaveTitle("Orvano");
  await expectNoHorizontalOverflow(page);
  await expectAccessible(page);
});

for (const language of [
  {
    locale: "ru",
    email: "Электронная почта",
    password: "Пароль",
    submit: "Войти",
    error: "Неверная электронная почта или пароль.",
  },
  {
    locale: "en",
    email: "Email address",
    password: "Password",
    submit: "Sign in",
    error: "Incorrect email or password.",
  },
]) {
  test(`unregistered login preserves ${language.locale} locale`, async ({
    page,
  }) => {
    await page.route("**/api/auth/sign-in/email", (route) =>
      route.fulfill({ status: 401, json: { code: "INVALID_CREDENTIALS" } }),
    );
    await gotoLocalized(page, `/login`, language.locale);
    await page.getByLabel(language.email).fill("user@example.test");
    await page
      .getByLabel(language.password, { exact: true })
      .fill("test-password");
    await page
      .getByRole("button", { name: language.submit, exact: true })
      .click();
    await expect(page).toHaveURL("/login");
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(
      language.error,
    );
    await expect(
      page.getByLabel(language.password, { exact: true }),
    ).toHaveValue("");
    await expect(page.locator("html")).toHaveAttribute("lang", language.locale);
  });
}

test("password visibility does not submit or change the value", async ({
  page,
}) => {
  await gotoLocalized(page, "/login", "en");
  const password = page.getByLabel("Password", { exact: true });
  await password.fill("test-password");
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(password).toHaveValue("test-password");
  await page.getByRole("button", { name: "Hide password" }).click();
  await expect(password).toHaveAttribute("type", "password");
  await expect(password).toHaveValue("test-password");
  await expect(page).toHaveURL("/login");
  await expectAccessible(page);
});

test("initial auth forms fit the viewport", async ({ page }) => {
  await page.route("**/api/auth/telegram/status", (route) =>
    route.fulfill({ json: { enabled: true } }),
  );
  for (const route of ["login", "signup"]) {
    await gotoLocalized(page, `/${route}`, "en");
    await expect(
      page.getByRole("button", { name: /with Telegram$/ }),
    ).toBeEnabled();
    await expectNoHorizontalOverflow(page);
    const fits = await page.evaluate(
      () => document.documentElement.scrollHeight <= window.innerHeight + 1,
    );
    expect(fits).toBe(true);
  }
});

test("password recovery code stays in the original browser", async ({
  page,
}) => {
  const token = "AbCdEfGhIjKlMnOpQrStUvWx";
  await page.route("**/api/auth/request-password-reset", async (route) => {
    await route.fulfill({ json: { success: true } });
  });
  await page.route("**/api/auth/reset-password", async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      token,
      newPassword: "test-password",
    });
    await route.fulfill({ json: { success: true } });
  });
  await gotoLocalized(page, "/forgot-password", "en");
  await page.getByLabel("Email address").fill("user@example.test");
  await page.getByRole("button", { name: "Send code" }).click();
  await page
    .getByRole("link", { name: "Enter the code from your email" })
    .click();
  await expect(page).toHaveURL("/reset-password");
  const code = page.getByLabel("Confirmation code");
  const submit = page.getByRole("button", { name: "Save password" });
  await code.fill("short");
  await page.getByLabel("New password", { exact: true }).fill("test-password");
  await submit.click();
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL("/reset-password");
  await code.fill(token);
  await submit.click();
  await expect(page).toHaveURL("/login?reset=done");
});

test("a retired reset link does not populate the code field", async ({
  page,
}) => {
  await gotoLocalized(page, `/reset-password?token=${"a".repeat(24)}`, "en");
  await expect(page.getByLabel("Confirmation code")).toHaveValue("");
});
