import type { Page, TestInfo } from "@playwright/test";

type WorkspacePreview =
  | "account"
  | "admin"
  | "company"
  | "dialog"
  | "owner-dark"
  | "owner-light"
  | "owner-mobile";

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
  if (
    url.hostname !== "127.0.0.1" ||
    !["3110", "3111"].includes(url.port) ||
    !paths.includes(url.pathname) ||
    url.search ||
    url.hash
  )
    throw new Error("Preview requires an isolated authenticated workspace");
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.screenshot({
    path: testInfo.outputPath(`movaro-preview-${name}.png`),
    animations: "disabled",
  });
}
