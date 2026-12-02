import { expect, test } from "@playwright/test";
import { gotoLocalized } from "../locale";
import { registerAuthFixtures } from "./auth-fixtures";
import { expectAccessible, expectNoHorizontalOverflow } from "./helpers";

registerAuthFixtures();

test("registration wizard preserves profile after conflict and network failure", async ({
  page,
}) => {
  await page.route("**/api/auth/username", (route) => {
    const data = route.request().postDataJSON();
    return route.fulfill({
      json:
        data.action === "suggest"
          ? { username: "test_user" }
          : { available: true },
    });
  });
  let attempts = 0;
  const token = "a".repeat(43);
  const regionIds = [
    "00000000-0000-4000-8000-000000000001",
    "00000000-0000-4000-8000-000000000002",
  ];
  await page.route("**/api/auth/geography/search", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      access: { type: "email", token },
      query: "",
      offset: 0,
    });
    return route.fulfill({
      json: {
        items: [
          { id: regionIds[0], name: "Москва", countryCode: "RU" },
          { id: regionIds[1], name: "Рязанская область", countryCode: "RU" },
        ],
        hasMore: false,
      },
    });
  });
  await page.route("**/api/auth/registration/email/start", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      email: "user@example.test",
      password: "test-password",
    });
    return route.fulfill({ json: { success: true } });
  });
  await page.route("**/api/auth/registration/email/read", (route) => {
    expect(route.request().postDataJSON()).toEqual({ token });
    return route.fulfill({ json: { email: "user@example.test" } });
  });
  await page.route("**/api/auth/registration/email/complete", async (route) => {
    attempts++;
    const data = route.request().postDataJSON();
    expect(data).not.toHaveProperty("name");
    expect(data).not.toHaveProperty("image");
    expect(data).not.toHaveProperty("email");
    expect(data).not.toHaveProperty("password");
    expect(data.token).toBe(token);
    expect(data.locale).toBe("en");
    expect(Object.keys(data.registration).sort()).toEqual([
      "profile",
      "username",
    ]);
    expect(data.registration.profile).toEqual({
      firstName: "Test",
      lastName: "User",
      role: "COMPANY_OWNER",
      birthDate: "1998-05-15",
      companyName: "Test Company",
      regionIds,
    });
    if (attempts === 1) {
      expect(data.registration.username).toBe("test_user");
      await route.fulfill({
        status: 409,
        json: { code: "USERNAME_TAKEN" },
      });
    } else {
      expect(data.registration.username).toBe("test_user2");
      await route.abort();
    }
  });
  await gotoLocalized(page, "/signup", "en");
  await expect(page.getByText(/^Step \d+ of \d+$/)).toHaveCount(0);
  await page.getByRole("button", { name: "Light theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  const email = page.getByLabel("Email address");
  const password = page.getByLabel("Password", { exact: true });
  const next = page.getByRole("button", { name: "Continue", exact: true });
  const back = page.getByRole("button", { name: "Back", exact: true });
  const heading = page.getByRole("heading", { level: 1 });
  await email.fill("user@example.test");
  await expect(password).toBeVisible();
  await password.fill("test-password");
  await page.getByRole("button", { name: "RU", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await expect(page.getByLabel("Электронная почта")).toHaveValue(
    "user@example.test",
  );
  await expect(page.getByLabel("Пароль", { exact: true })).toHaveValue(
    "test-password",
  );
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByText(/^Step \d+ of \d+$/)).toHaveCount(0);
  await next.click();
  await expect(heading).toHaveText("Confirm your email");
  await expect(heading).toHaveCSS("outline-style", "none");
  await expect(page).toHaveURL(/\/signup\/wait$/);
  await expect(page.getByText(/^Step \d+ of \d+$/)).toHaveCount(0);
  await page.getByLabel("Confirmation code", { exact: true }).fill(token);
  await page.getByRole("button", { name: "Confirm code" }).click();
  await expect(heading).toHaveText("Choose your role");
  await expect(heading).toHaveCSS("outline-style", "none");
  await expect(page.getByRole("button", { name: "Confirm email" })).toHaveCount(
    0,
  );
  await expect(page).toHaveURL(/\/signup\/role$/);
  await page.getByRole("button", { name: "RU", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await expect(page).toHaveURL(/\/signup\/role$/);
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page).toHaveURL(/\/signup\/role$/);
  await expect(heading).toHaveText("Choose your role");
  await expect(page.getByText("Step 1 of 3", { exact: true })).toBeVisible();
  await expect(password).toHaveCount(0);
  await expect(heading).toBeFocused();
  await page.getByRole("button", { name: /^Driver / }).click();
  await expect(heading).toHaveText("Complete your profile");
  await expect(page).toHaveURL(/\/signup\/profile$/);
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  const first = page.getByLabel("First name", { exact: true });
  const last = page.getByLabel("Last name", { exact: true });
  await first.fill("Test");
  await last.fill("User");
  await page.getByLabel("Date of birth").pressSequentially("05151998");
  await expect(page.getByLabel("Date of birth")).toHaveValue("05/15/1998");
  await expect(page.getByLabel("Company name")).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/signup\/role$/);
  await expect(heading).toHaveText("Choose your role");
  await page.goForward();
  await expect(page).toHaveURL(/\/signup\/profile$/);
  await expect(first).toHaveValue("Test");
  await expect(last).toHaveValue("User");
  await expect(page.getByLabel("Date of birth")).toHaveValue("05/15/1998");
  await back.click();
  await page.getByRole("button", { name: /^Dispatcher / }).click();
  await expect(first).toHaveValue("Test");
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await expect(page.getByLabel("Company name")).toHaveCount(0);
  await back.click();
  await page.getByRole("button", { name: /^Company owner / }).click();
  await expect(last).toHaveValue("User");
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await expect(page.getByLabel("Date of birth")).toHaveValue("05/15/1998");
  await page.getByLabel("Company name").fill("Test Company");
  await next.click();
  await expect(page.locator("#region-ids-error")).toHaveText(
    "Select at least one available region.",
  );
  const regionPicker = page.getByRole("button", { name: "Work regions" });
  await regionPicker.click();
  await page.getByRole("button", { name: "Москва" }).click();
  const regionSearch = page.getByRole("textbox", { name: "Search regions" });
  await expect(regionSearch).toBeHidden();
  await expect(regionPicker).toHaveAttribute("aria-expanded", "false");
  await expect(regionPicker).toBeFocused();
  await regionPicker.click();
  await expect(page.getByRole("button", { name: "Москва" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await regionSearch.fill("Рязан");
  await page.getByRole("button", { name: "Рязанская область" }).click();
  await expect(regionSearch).toBeHidden();
  await expect(regionPicker).toContainText("Regions selected: 2");
  await page.getByRole("button", { name: "RU", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await expect(page.locator("#firstName")).toHaveValue("Test");
  await expect(page.locator("#lastName")).toHaveValue("User");
  await expect(page.locator("#companyName")).toHaveValue("Test Company");
  await expect(page.locator("#regionIds")).toContainText("Выбрано регионов: 2");
  await expect(page.locator("#birthDate")).toHaveValue("15.05.1998");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByLabel("Date of birth")).toHaveValue("05/15/1998");
  await next.click();
  await expect(heading).toHaveText("Choose a username");
  await expect(page.getByText("Step 3 of 3", { exact: true })).toBeVisible();
  const username = page.getByLabel("Username", { exact: true });
  await expect(username).toHaveValue("test_user");
  await expect(page.locator("#username-status")).toHaveText(
    "This name is available.",
  );
  await expect(page.locator("#username-status svg")).toBeVisible();
  await expectAccessible(page);
  await expectNoHorizontalOverflow(page);
  const submit = page.getByRole("button", { name: "Create account" });
  await submit.click();
  await expect(page.locator("#username-error")).toHaveText(
    "This name is already taken.",
  );
  await expect(username).toHaveValue("test_user");
  await expect(username).toHaveAttribute("aria-invalid", "true");
  await expect(username).toHaveAttribute(
    "aria-describedby",
    "username-hint username-status username-error",
  );
  await username.fill("test_user2");
  await expect(username).toHaveAttribute(
    "aria-describedby",
    "username-hint username-status",
  );
  await page.getByRole("button", { name: "RU", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(username).toHaveValue("test_user2");
  await submit.click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Authentication is unavailable. Try again later.",
  );
  await expect(heading).toHaveText("Choose a username");
  await expect(username).toHaveValue("test_user2");
  await back.click();
  await expect(first).toHaveValue("Test");
  await expect(last).toHaveValue("User");
  await expect(page.getByLabel("Company name")).toHaveValue("Test Company");
  await expect(regionPicker).toContainText("Regions selected: 2");
  await next.click();
  await expect(username).toHaveValue("test_user2");
  expect(attempts).toBe(2);
  await expect(page).toHaveURL(/\/signup\/username$/);
  await expect(page).toHaveTitle("Orvano");
});

test("direct registration respects reduced motion and keyboard", async ({
  page,
}) => {
  await page.route("**/api/auth/registration/email/start", (route) =>
    route.fulfill({ json: { success: true } }),
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await gotoLocalized(page, "/signup", "en");
  const step = page.locator(".movaro-signup-step");
  const email = page.getByLabel("Email address");
  const password = page.getByLabel("Password", { exact: true });
  const next = page.getByRole("button", { name: "Continue", exact: true });
  await expect(step).toHaveCSS("animation-name", "movaro-signup-step-in");
  await email.fill("user@example.test");
  await password.fill("test-password");
  await next.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Confirm your email",
  );
  await expect(step).toHaveAttribute("data-direction", "forward");
  await expect(step).toHaveCSS("animation-duration", "0.22s");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(step).toHaveAttribute("data-direction", "backward");
  await expect(password).toHaveValue("");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(step).toHaveCSS("animation-name", "none");
  await expect(email).toHaveCSS("transition-duration", "0s");
  await expectNoHorizontalOverflow(page);
  await expectAccessible(page);
});

test("email confirmation shows the correct screen without a preliminary spinner", async ({
  page,
}) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/auth/registration/email/read", async (route) => {
    await gate;
    await route.fulfill({ json: { email: "user@example.test" } });
  });
  try {
    await gotoLocalized(page, "/signup/wait", "en");
    await page.getByLabel("Confirmation code").fill("a".repeat(43));
    await page.getByRole("button", { name: "Confirm code" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Confirm your email",
    );
    await expect(
      page.getByRole("button", { name: "Confirm code" }),
    ).toBeDisabled();
    await expect(
      page.locator(".movaro-auth .motion-safe\\:animate-spin"),
    ).toHaveCount(0);
    await expect(page.getByLabel("Password", { exact: true })).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Confirm email" }),
    ).toHaveCount(0);
  } finally {
    release();
  }
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Choose your role",
  );
  await expect(page).toHaveURL(/\/signup\/role$/);
});

test("a direct registration step without proof cannot display an unlocked form", async ({
  page,
}) => {
  await gotoLocalized(page, "/signup/username", "en");
  await expect(page).toHaveURL(/\/signup$/);
  await expect(page.getByLabel("Username", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
});

test("a new registration code cannot reuse an earlier proof", async ({
  page,
}) => {
  const first = "a".repeat(43);
  const second = "b".repeat(43);
  const reads: string[] = [];
  await page.route("**/api/auth/registration/email/read", (route) => {
    const { token } = route.request().postDataJSON();
    reads.push(token);
    return token === first
      ? route.fulfill({ json: { email: "user@example.test" } })
      : route.fulfill({ status: 400, json: { code: "INVALID_REQUEST" } });
  });
  await gotoLocalized(page, "/signup/wait", "en");
  await page.getByLabel("Confirmation code").fill(first);
  await page.getByRole("button", { name: "Confirm code" }).click();
  await expect(page).toHaveURL(/\/signup\/role$/);
  await page.evaluate(() => {
    window.history.pushState(null, "", "/signup/wait");
  });
  await page.getByLabel("Confirmation code").fill(second);
  await page.getByRole("button", { name: "Confirm code" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL(/\/signup\/wait$/);
  await expect(page.getByRole("button", { name: /^Driver / })).toHaveCount(0);
  expect(reads).toEqual([first, second]);
  await page.evaluate(() => {
    window.history.pushState(null, "", "/signup/role");
  });
  await expect(page).toHaveURL(/\/signup$/);
  await expect(page.getByRole("button", { name: /^Driver / })).toHaveCount(0);
});

test("retired email registration link cannot submit a code automatically", async ({
  page,
}) => {
  let reads = 0;
  await page.route("**/api/auth/registration/email/read", (route) => {
    reads++;
    return route.fulfill({ json: { email: "user@example.test" } });
  });
  const response = await page.goto(`/signup/confirm#token=${"a".repeat(43)}`);
  expect(response?.status()).toBe(404);
  expect(reads).toBe(0);
});
