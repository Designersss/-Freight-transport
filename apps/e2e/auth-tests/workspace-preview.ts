import type { Page, TestInfo } from "@playwright/test";

type WorkspacePreview =
  | "account"
  | "admin"
  | "company"
  | "dialog"
  | "owner-dark"
  | "owner-light"
  | "owner-mobile"
  | `rd06-${string}`
  | `rd07-${string}`;

// Only call from isolated synthetic account tests after authenticated UI asserts.
export async function captureWorkspace(
  page: Page,
  testInfo: TestInfo,
  name: WorkspacePreview,
) {
  const url = new URL(page.url());
  const paths = [
    "/",
    "/dashboard",
    "/account",
    "/company",
    "/directories/equipment",
  ];
  const fleetPath =
    /^\/(?:drivers|equipment|companies)(?:\/[A-Za-z0-9_-]+(?:\/edit)?)?$/.test(
      url.pathname,
    ) || url.pathname === "/join-company";
  const fleetQuery =
    (url.pathname === "/drivers" && url.search === "?ended=1") ||
    (url.pathname === "/equipment" && url.search === "?archived=1");
  const isFleet = name.startsWith("rd06-");
  const isCalendar = name.startsWith("rd07-");
  const calendarQuery =
    /^\?date=20\d{2}-\d{2}-\d{2}&period=(day|week|month)&view=equipment(?:&offset=0)?(?:&resource=[a-f0-9-]{36})?$/.test(
      url.search,
    );
  const calendarPath =
    url.pathname === "/calendar" && url.port === "3110" && calendarQuery;
  if (
    url.hostname !== "127.0.0.1" ||
    !["3110", "3111"].includes(url.port) ||
    !(isFleet
      ? fleetPath && url.port === "3110"
      : isCalendar
        ? calendarPath
        : paths.includes(url.pathname)) ||
    (url.search &&
      !(isFleet && fleetQuery) &&
      !(isCalendar && calendarQuery)) ||
    url.hash
  )
    throw new Error("Preview requires an isolated authenticated workspace");
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.screenshot({
    path: testInfo.outputPath(`movaro-preview-${name}.png`),
    animations: "disabled",
    fullPage: isFleet || isCalendar,
  });
}

// Design-only capture. Never capture a credential-filled form or a token URL.
export async function captureDesignPage(
  page: Page,
  testInfo: TestInfo,
  name: string,
) {
  const url = new URL(page.url());
  const allowed = [
    "/",
    "/login",
    "/signup",
    "/signup/wait",
    "/signup/role",
    "/signup/profile",
    "/signup/username",
    "/forgot-password",
    "/licenses",
    "/dashboard",
    "/account",
    "/calendar",
    "/directories/equipment",
  ];
  if (
    url.hostname !== "127.0.0.1" ||
    !["3110", "3111"].includes(url.port) ||
    !allowed.includes(url.pathname) ||
    url.search ||
    url.hash ||
    !/^[a-z0-9-]+$/.test(name)
  ) {
    throw new Error("Design capture requires an isolated safe route");
  }
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.screenshot({
    path: testInfo.outputPath(`movaro-preview-design-${name}.png`),
    animations: "disabled",
    fullPage: true,
  });
}
