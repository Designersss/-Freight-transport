import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { gotoLocalized } from "../locale";

test("web exposes install metadata and valid icons in both locales", async ({
  page,
}) => {
  for (const locale of ["ru", "en"]) {
    await gotoLocalized(page, `/login`, locale);
    await expect(
      page.getByRole("link", { name: "Orvano", exact: true }),
    ).toBeVisible();
    await expect(
      page.locator('link[rel="icon"][href="/favicon.svg"]'),
    ).toHaveCount(1);
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      "href",
      "/manifest.webmanifest",
    );
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
      "href",
      "/pwa/apple-touch-icon.png",
    );
  }

  const response = await page.request.get("/manifest.webmanifest", {
    maxRedirects: 0,
  });
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain(
    "application/manifest+json",
  );
  expect(await response.json()).toMatchObject({
    id: "/",
    name: "Orvano",
    short_name: "Orvano",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    icons: [
      {
        src: "/pwa/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/pwa/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/pwa/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  });

  for (const icon of [
    {
      path: "/pwa/icon-192.png",
      size: 192,
      sha256:
        "eb6f1b36cd3bdea27b7c70c285c65d51980a90a3f6ac66d74735df1114d0caab",
    },
    {
      path: "/pwa/icon-512.png",
      size: 512,
      sha256:
        "332f5918098bf0b17c3b51235523cc70f6d68d12af9eb80226d4a324f88efef9",
    },
    {
      path: "/pwa/icon-maskable-512.png",
      size: 512,
      sha256:
        "5edf7a83afd16094dfa81fb8737107cf5546d294f883a19a468d5938c54dca0f",
    },
    {
      path: "/pwa/apple-touch-icon.png",
      size: 180,
      sha256:
        "bddf1cb0f90166cb959ccda7a54c034f90fccbc996f25e06cf724c11d14dbee1",
    },
  ]) {
    const asset = await page.request.get(icon.path, { maxRedirects: 0 });
    expect(asset.status()).toBe(200);
    expect(asset.headers()["content-type"]).toContain("image/png");
    const bytes = await asset.body();
    expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(bytes.readUInt32BE(16)).toBe(icon.size);
    expect(bytes.readUInt32BE(20)).toBe(icon.size);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(icon.sha256);
  }

  const favicon = await page.request.get("/favicon.svg", { maxRedirects: 0 });
  expect(favicon.status()).toBe(200);
  expect(favicon.headers()["content-type"]).toContain("image/svg+xml");
  const hash = createHash("sha256")
    .update(await favicon.body())
    .digest("hex");
  expect(hash).toBe(
    "02bcb5fb4ba9338c0eafac79c85f6afb77fbcf1e9333349f45d7fc4a09fc5e0c",
  );

  await page.goto("/");
  await expect(page).toHaveURL("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("PWA launch markup is present before hydration and removed on startup", async ({
  page,
}) => {
  const response = await page.goto("/login");
  if (!response) throw new Error("Expected initial document");
  expect(response.status()).toBe(200);
  expect(await response.text()).toContain('class="orvano-pwa-launch"');
  await expect(page.locator("html")).toHaveAttribute(
    "data-pwa-standalone",
    "false",
  );
  await expect(page.locator(".orvano-pwa-launch")).toHaveCount(0);
});

test("PWA handles offline navigation without caching private responses", async ({
  page,
  context,
}) => {
  await gotoLocalized(page, "/login", "en");
  await expect
    .poll(() =>
      page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
    )
    .toBe(true);
  await context.setOffline(true);
  try {
    await expect(
      page.getByText("No internet connection. Check your network.", {
        exact: true,
      }),
    ).toBeVisible();
    const response = await page.goto("/account");
    expect(response?.status()).toBe(503);
    await expect(page.getByRole("heading", { name: "Orvano" })).toBeVisible();
    await expect(
      page.getByText("No internet connection / Нет подключения к интернету"),
    ).toBeVisible();
    expect(await page.evaluate(() => caches.keys())).toEqual([]);
  } finally {
    await context.setOffline(false);
  }
  await page.goto("/login");
  await expect(
    page.getByRole("link", { name: "Orvano", exact: true }),
  ).toBeVisible();
});
