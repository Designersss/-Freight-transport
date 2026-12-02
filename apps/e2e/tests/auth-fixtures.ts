import { type Page, test } from "@playwright/test";

export function registerAuthFixtures() {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/auth/telegram/settings", (route) =>
      route.fulfill({
        json: {
          linked: false,
          canLink: false,
          requiresFreshSession: false,
        },
      }),
    );
  });
}

// Controlled browser tests mock the account API, not the server's cookie check.
export async function addSyntheticSessionCookie(page: Page) {
  await page.context().addCookies([
    {
      name: "better-auth.session_token",
      value: "synthetic-session",
      domain: "127.0.0.1",
      path: "/",
      httpOnly: true,
    },
  ]);
}
