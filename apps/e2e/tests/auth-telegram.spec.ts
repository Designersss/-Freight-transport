import { expect, test } from "@playwright/test";
import { gotoLocalized } from "../locale";
import {
  addSyntheticSessionCookie,
  registerAuthFixtures,
} from "./auth-fixtures";
import { expectAccessible, expectNoHorizontalOverflow } from "./helpers";

registerAuthFixtures();

test("Telegram controls use server capability and reject untrusted redirects", async ({
  page,
}) => {
  let enabled = false;
  await page.route("**/api/auth/telegram/status", (route) =>
    route.fulfill({ json: { enabled } }),
  );
  await gotoLocalized(page, "/login", "en");
  await expect(
    page.getByRole("button", { name: "Sign in with Telegram" }),
  ).toBeDisabled();
  await expect(
    page.getByText("Telegram sign-in is currently unavailable."),
  ).toBeVisible();
  enabled = true;
  await page.route("**/api/auth/telegram-bot/browser", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      action: "start",
      intent: "login",
      locale: "en",
    });
    return route.fulfill({ json: { url: "https://untrusted.invalid/auth" } });
  });
  await page.reload();
  await page.getByRole("button", { name: "Sign in with Telegram" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Unable to sign in with Telegram. Try again.",
  );
  await expect(page).toHaveURL(/\/login$/);
  await gotoLocalized(page, "/signup", "ru");
  await expect(
    page.getByRole("button", { name: "Регистрация через Telegram" }),
  ).toBeEnabled();
  await expect(page.getByLabel("Электронная почта")).toBeVisible();
  await expect(page.getByText(/^Шаг \d+ из \d+$/)).toHaveCount(0);
  await expectAccessible(page);
});

test("Telegram settings allow one permanent connection", async ({ page }) => {
  let linked = false;
  let fresh = false;
  await addSyntheticSessionCookie(page);
  await page.route("**/api/auth/get-session", (route) =>
    route.fulfill({
      json: {
        user: {
          id: "email-user",
          name: "Test Driver",
          email: "driver@example.test",
          emailVerified: true,
        },
        session: { expiresAt: "2099-01-01T00:00:00Z" },
      },
    }),
  );
  await page.route("**/api/auth/profile", (route) =>
    route.fulfill({
      json: {
        firstName: "Test",
        lastName: "Driver",
        role: "DRIVER",
        birthDate: "1998-05-15",
        timeZone: "Europe/Moscow",
      },
    }),
  );
  await page.route("**/api/auth/profile/photo", (route) =>
    route.fulfill({ status: 404, json: { code: "NOT_FOUND" } }),
  );
  await page.route("**/api/auth/username/settings", (route) =>
    route.fulfill({ json: { username: "test_driver", nextChangeAt: null } }),
  );
  await page.route("**/api/auth/sessions", (route) =>
    route.fulfill({ json: { sessions: [], hasMore: false } }),
  );
  await page.route("**/api/auth/telegram/settings", (route) => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({
      json: {
        linked,
        canLink: !linked,
        requiresFreshSession: !linked && !fresh,
      },
    });
  });
  await page.route("**/api/auth/telegram/status", (route) =>
    route.fulfill({ json: { enabled: true } }),
  );
  await page.route("**/api/auth/telegram-bot/browser", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      action: "start",
      intent: "link",
      locale: "en",
    });
    return route.fulfill({ json: { url: "https://untrusted.invalid/auth" } });
  });
  await gotoLocalized(page, "/account/telegram?telegram=link-error", "en");
  await page.getByRole("button", { name: "Light theme" }).click();
  const settings = page.getByRole("region", { name: "Telegram", exact: true });
  const connect = settings.getByRole("button", { name: "Connect Telegram" });
  await expect(settings.getByRole("alert")).toBeVisible();
  await expect(connect).toBeDisabled();
  fresh = true;
  await settings.getByRole("button", { name: "Refresh status" }).click();
  await expect(connect).toBeEnabled();
  await connect.click();
  await expect(settings.getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL(/\/account/);
  linked = true;
  await settings.getByRole("button", { name: "Refresh status" }).click();
  await expect(
    settings.getByText(
      "Your Telegram connection cannot be changed or removed.",
    ),
  ).toBeVisible();
  await expect(connect).toHaveCount(0);
  await expect(
    settings.getByRole("button", { name: "Disconnect Telegram" }),
  ).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await expectAccessible(page);
});

test("Telegram bot signup accepts a copied proof and resumes the shared draft", async ({
  page,
}) => {
  const requestId = "1b7a89d1-1b4a-4a76-8a5a-548744bcac44";
  const proof = "b".repeat(43);
  const deepLink = "a".repeat(43);
  let confirmed = false;
  let failDraftRead = false;
  let revision = 0;
  let role: "DRIVER" | null = null;
  let birthDate: string | null = null;
  let savedUsername: string | null = null;
  let completions = 0;
  const draft = {
    id: requestId,
    channel: "web",
    locale: "en",
    revision: 0,
    expiresAt: new Date(Date.now() + 1800000).toISOString(),
    firstName: "Synthetic",
    lastName: "Driver",
    role: null,
    birthDate: null,
    companyName: null,
    regionIds: [],
    username: null,
  };
  const currentDraft = () => ({
    ...draft,
    revision,
    role,
    birthDate,
    username: savedUsername,
  });
  await page.route("**/api/auth/username", (route) =>
    route.fulfill({ json: { available: true } }),
  );
  await page.route("**/api/auth/telegram/status", (route) =>
    route.fulfill({ json: { enabled: true } }),
  );
  await page.route("**/api/auth/telegram-bot/browser", (route) => {
    const command = route.request().postDataJSON();
    if (command.action === "start") {
      expect(command).toEqual({
        action: "start",
        intent: "register",
        locale: "en",
      });
      return route.fulfill({
        json: {
          requestId,
          url: `https://t.me/synthetic_movaro_bot?start=${deepLink}`,
          displayCode: "123456",
          expiresAt: new Date(Date.now() + 300000).toISOString(),
        },
      });
    }
    if (command.action === "status")
      return route.fulfill({
        json: { status: confirmed ? "approved" : "pending" },
      });
    if (command.action === "confirm") {
      expect(command).toEqual({ action: "confirm", requestId, proof });
      expect(route.request().url()).not.toContain(proof);
      confirmed = true;
      return route.fulfill({ json: { success: true } });
    }
    if (command.action === "finish") {
      expect(confirmed).toBe(true);
      return route.fulfill({
        json: { outcome: "registration", draftId: requestId },
      });
    }
    if (command.action === "draft-find")
      return route.fulfill({ json: { draft: currentDraft() } });
    if (command.action === "draft-state") {
      expect(command.draftId).toBe(draft.id);
      if (failDraftRead) return route.abort();
      return route.fulfill({
        json: { draft: currentDraft(), completed: false },
      });
    }
    if (command.action === "draft-update") {
      expect(command.draftId).toBe(draft.id);
      expect(command.mutation.revision).toBe(revision);
      expect(command.mutation.action).toBe("edit");
      if (command.mutation.role !== undefined) {
        expect(command.mutation.role).toBe("DRIVER");
        role = "DRIVER";
      }
      if (command.mutation.birthDate !== undefined) {
        expect(command.mutation.birthDate).toBe("1998-05-15");
        birthDate = "1998-05-15";
      }
      if (command.mutation.username !== undefined) {
        expect(command.mutation.username).toBe("synthetic_driver");
        savedUsername = "synthetic_driver";
      }
      revision++;
      return route.fulfill({ json: { draft: currentDraft() } });
    }
    if (command.action === "draft-suggest-username")
      return route.fulfill({ json: { username: "synthetic_driver" } });
    if (command.action === "draft-complete") {
      expect(command).toEqual({
        action: "draft-complete",
        draftId: draft.id,
        revision,
        locale: "en",
      });
      expect(savedUsername).toBe("synthetic_driver");
      completions++;
      return route.fulfill({ json: { outcome: "created", signedIn: true } });
    }
    return route.fulfill({ status: 400, json: { code: "INVALID_REQUEST" } });
  });
  await gotoLocalized(page, "/signup", "en");
  await page.getByRole("button", { name: "Register with Telegram" }).click();
  await expect(page).toHaveURL(/\/telegram\/wait$/);
  await expect(page.getByText("123456", { exact: true })).toBeVisible();
  await expect(page.getByText("Waiting for confirmation…")).toHaveCount(0);
  await page.getByRole("button", { name: "RU", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await expect(page.getByText("123456", { exact: true })).toBeVisible();
  await expect(page.getByText("Ожидаем подтверждения…")).toHaveCount(0);
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(
    page.getByRole("link", { name: "Open Telegram" }),
  ).toHaveAttribute(
    "href",
    `https://t.me/synthetic_movaro_bot?start=${deepLink}`,
  );
  await expect(page).toHaveTitle("Orvano");
  await expectAccessible(page);
  await expectNoHorizontalOverflow(page);
  const code = page.getByLabel("Confirmation code", { exact: true });
  await expect(
    page.getByRole("button", { name: "Confirm code" }),
  ).toBeDisabled();
  await code.fill(proof);
  await page.getByRole("button", { name: "Confirm code" }).click();
  await expect(page).toHaveURL(/\/signup\/role$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Choose your role",
  );
  await expect(page.getByText("Step 1 of 3", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toHaveCount(0);
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  expect(confirmed).toBe(true);
  await expectAccessible(page);
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: /^Driver / }).click();
  await expect(page).toHaveURL(/\/signup\/profile$/);
  await expect(page.getByLabel("First name", { exact: true })).toHaveValue(
    "Synthetic",
  );
  failDraftRead = true;
  await page.reload();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page).toHaveURL(/\/signup\/profile$/);
  failDraftRead = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page).toHaveURL(/\/signup\/profile$/);
  await expect(page.getByLabel("Last name", { exact: true })).toHaveValue(
    "Driver",
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.getByLabel("Date of birth").pressSequentially("05151998");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page).toHaveURL(/\/signup\/username$/);
  const username = page.getByLabel("Username", { exact: true });
  const step = page.locator(".movaro-signup-step");
  await expect(username).toHaveValue("synthetic_driver");
  await expect(username).toHaveAttribute(
    "aria-describedby",
    "username-hint username-status",
  );
  await expect(page.getByText("@", { exact: true })).toBeVisible();
  await expect(step).toHaveAttribute("data-direction", "forward");
  await expect(step).toHaveCSS("animation-duration", "0.22s");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page).toHaveURL(/\/signup\/profile$/);
  await expect(page.getByLabel("Date of birth")).toHaveValue("05/15/1998");
  await expect(step).toHaveAttribute("data-direction", "backward");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(step).toHaveCSS("animation-name", "none");
  await expectAccessible(page);
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page).toHaveURL(/\/signup\/username$/);
  await expect(username).toHaveValue("synthetic_driver");
  // Controlled browser: verify the document navigation, not a real session.
  // Session issuance and grant consumption are covered by HTTP/DB tests.
  await page.route("**/dashboard", (route) => {
    expect(route.request().isNavigationRequest()).toBe(true);
    expect(completions).toBe(1);
    return route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Navigation target</title>",
    });
  });
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  expect(completions).toBe(1);
});

test("Telegram registration reports completion only after a verified receipt", async ({
  page,
}) => {
  const draftId = "1b7a89d1-1b4a-4a76-8a5a-548744bcac44";
  let completed = false;
  const draft = {
    id: draftId,
    channel: "bot",
    locale: "en",
    revision: 2,
    expiresAt: new Date(Date.now() + 1800000).toISOString(),
    firstName: "Synthetic",
    lastName: "Driver",
    role: "DRIVER",
    birthDate: "1990-01-01",
    companyName: null,
    regionIds: [],
    username: "synthetic_driver",
  };
  await page.route("**/api/auth/telegram-bot/browser", (route) => {
    const command = route.request().postDataJSON();
    if (command.action === "draft-find")
      return route.fulfill({ json: { draft: completed ? null : draft } });
    if (command.action === "draft-state") {
      expect(command.draftId).toBe(draftId);
      return route.fulfill({
        json: { draft: completed ? null : draft, completed },
      });
    }
    return route.fulfill({ status: 400, json: { code: "INVALID_REQUEST" } });
  });
  await gotoLocalized(page, "/signup/telegram", "en");
  await expect(
    page.getByRole("button", { name: "Continue on the website" }),
  ).toBeVisible();
  await expect(
    page.getByText("Account created. Sign in with Telegram."),
  ).toHaveCount(0);
  completed = true;
  await expect(
    page.getByText("Account created. Sign in with Telegram."),
  ).toBeVisible({
    timeout: 15000,
  });
  await expect(
    page.getByRole("link", { name: "Sign in with Telegram" }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByText("Account created. Sign in with Telegram."),
  ).toBeVisible();
});

test("Telegram return recovers a consumed request for an existing draft", async ({
  page,
}) => {
  const requestId = "1b7a89d1-1b4a-4a76-8a5a-548744bcac44";
  const draftId = "0e8a79b2-0f4e-4e8e-9f7b-456c4b8c2ee3";
  const proof = "b".repeat(43);
  const draft = {
    id: draftId,
    channel: "web",
    locale: "en",
    revision: 3,
    expiresAt: new Date(Date.now() + 1800000).toISOString(),
    firstName: "Synthetic",
    lastName: "Driver",
    role: null,
    birthDate: null,
    companyName: null,
    regionIds: [],
    username: null,
  };
  await page.route("**/api/auth/telegram-bot/browser", (route) => {
    const command = route.request().postDataJSON();
    if (command.action === "confirm") {
      expect(command.requestId).toBe(requestId);
      return route.fulfill({
        status: 403,
        json: { code: "AUTH_REQUEST_FAILED" },
      });
    }
    if (command.action === "status") {
      expect(command.requestId).toBe(requestId);
      return route.fulfill({ json: { status: "consumed" } });
    }
    if (command.action === "finish") {
      expect(command.requestId).toBe(requestId);
      return route.fulfill({
        json: { outcome: "registration", draftId },
      });
    }
    if (command.action === "draft-state") {
      expect(command.draftId).toBe(draftId);
      return route.fulfill({ json: { draft, completed: false } });
    }
    return route.fulfill({ status: 400, json: { code: "INVALID_REQUEST" } });
  });
  await gotoLocalized(
    page,
    `/telegram/return#requestId=${requestId}&proof=${proof}`,
    "en",
  );
  await expect(page).toHaveURL(/\/signup\/role$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Choose your role",
  );
});

test("Telegram capability loading does not add a visible caption", async ({
  page,
}) => {
  let release: () => void = () => undefined;
  const response = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/auth/telegram/status", async (route) => {
    await response;
    await route.fulfill({ json: { enabled: true } });
  });
  await gotoLocalized(page, "/login", "en");
  const button = page.getByRole("button", { name: "Sign in with Telegram" });
  try {
    await expect(button).toBeDisabled();
    await expect(button).toHaveAttribute("aria-busy", "true");
    await expect(page.getByText("Checking Telegram availability…")).toHaveCount(
      0,
    );
  } finally {
    release();
  }
  await expect(button).toBeEnabled();
  await expect(button).toHaveAttribute("aria-busy", "false");
});

test("Telegram return shows one confirmation status while proof is checked", async ({
  page,
}) => {
  const requestId = "1b7a89d1-1b4a-4a76-8a5a-548744bcac44";
  const proof = "a".repeat(43);
  let release: () => void = () => undefined;
  const response = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/auth/telegram-bot/browser", async (route) => {
    if (route.request().postDataJSON().action === "confirm") await response;
    return route.fulfill({
      status: 403,
      json: { code: "AUTH_REQUEST_FAILED" },
    });
  });
  try {
    await gotoLocalized(
      page,
      `/telegram/return#requestId=${requestId}&proof=${proof}`,
      "ru",
    );
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Проверяем подтверждение Telegram…",
    );
    const heading = page.getByRole("heading", { level: 1 });
    const dimensions = await heading.evaluate((element) => {
      const container = element.closest(".movaro-auth-content");
      return {
        heading: element.getBoundingClientRect().width,
        container: container?.getBoundingClientRect().width ?? 0,
      };
    });
    expect(dimensions.heading).toBeGreaterThan(0);
    expect(dimensions.heading).toBeCloseTo(dimensions.container, 0);
    await expect(
      page.getByText("Подтвердите действие в Telegram", { exact: true }),
    ).toHaveCount(0);
    await expect(page.getByText("Выполняется…", { exact: true })).toHaveCount(
      0,
    );
    await expectAccessible(page);
    await expectNoHorizontalOverflow(page);
  } finally {
    release();
  }
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
});
