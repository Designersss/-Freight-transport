import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { expectAccessible, expectNoHorizontalOverflow } from "../tests/helpers";

export async function checkOrderReads(page: Page) {
  const main = page.getByRole("main");
  await page.goto("/orders");
  await expect(
    main.getByRole("heading", { name: "Заказы", exact: true }),
  ).toBeVisible();
  await expect(main.getByText("Заказов пока нет.")).toBeVisible();

  const company = await page.request.get("/api/auth/company");
  expect(company.status()).toBe(200);
  const companyData: unknown = await company.json();
  if (
    typeof companyData !== "object" ||
    companyData === null ||
    !("regions" in companyData) ||
    !Array.isArray(companyData.regions)
  ) {
    throw new Error("Missing synthetic company regions");
  }
  const region: unknown = companyData.regions[0];
  if (
    typeof region !== "object" ||
    region === null ||
    !("id" in region) ||
    typeof region.id !== "string"
  ) {
    throw new Error("Missing synthetic region");
  }
  const categoryId = "71e20ac0-0732-4c80-8c00-000000000002";
  const headers = { origin: "http://127.0.0.1:3110" };
  const machine = await page.request.post("/api/auth/fleet", {
    headers,
    data: {
      action: "equipment-create",
      categoryId,
      brand: "JCB",
      model: "3CX",
      registrationNumber: "Order test machine",
    },
  });
  expect(machine.status()).toBe(200);
  const id = randomUUID();
  const save = async (orderId: string, submit: boolean, address: string) =>
    page.request.post("/api/auth/orders", {
      headers,
      data: {
        action: "save",
        input: {
          id: orderId,
          source: "COMPANY",
          revision: null,
          submit,
          regionId: region.id,
          address,
          contactPhone: "Synthetic private contact",
          sharedSchedule: true,
          lines: [
            {
              categoryId,
              quantity: 2,
              period: {
                startAt: "2030-01-15T08:00:00.000+03:00",
                endAt: "2030-01-15T16:00:00.000+03:00",
                timeZone: "Europe/Moscow",
              },
              tariff: { unit: "HOUR", rateRub: "1000.50" },
            },
          ],
        },
      },
    });
  expect((await save(id, true, "Synthetic order address")).status()).toBe(200);
  expect(
    (await save(randomUUID(), false, "Synthetic draft address")).status(),
  ).toBe(200);

  await page.reload();
  await expect(
    main.getByRole("link", { name: "Synthetic order address" }),
  ).toBeVisible();
  await expect(main.getByText("Synthetic private contact")).toHaveCount(0);
  await main.getByRole("link", { name: "Черновики", exact: true }).click();
  await expect(page).toHaveURL("/orders?status=DRAFT");
  await expect(
    main.getByRole("link", { name: "Synthetic draft address" }),
  ).toBeVisible();
  await expect(
    main.getByRole("link", { name: "Synthetic order address" }),
  ).toHaveCount(0);
  await main.getByRole("link", { name: "Поданные", exact: true }).click();
  await expect(page).toHaveURL("/orders?status=SUBMITTED");
  const row = main
    .getByRole("row")
    .filter({ hasText: "Synthetic order address" });
  await expect(row).toBeVisible();
  const amount = row.getByRole("cell").filter({ hasText: /16\s*008,00/ });
  await amount.scrollIntoViewIfNeeded();
  const box = await amount.boundingBox();
  if (!box) throw new Error("Missing order amount cell");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page).toHaveURL(`/orders/${id}`);
  await expect(
    main.getByRole("heading", { name: "Synthetic order address" }),
  ).toBeVisible();
  await expect(main.getByText("Synthetic private contact")).toBeVisible();
  await expect(main.getByText("Europe/Moscow", { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await expect(page).toHaveTitle("Orvano");
  await expectAccessible(page);

  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Missing test viewport");
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.reload();
    await expect(
      main.getByRole("heading", { name: "Synthetic order address" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await main.getByRole("link", { name: "Назад", exact: true }).click();
    await expect(page).toHaveURL("/orders");
    await expect(
      main.getByRole("link", { name: "Synthetic order address" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
  } finally {
    await page.setViewportSize(viewport);
  }
  await page.goto(`/orders/${randomUUID()}`);
  await expect(main.getByText("Заказ не найден или недоступен.")).toBeVisible();
  await expect(main.getByText("Synthetic private contact")).toHaveCount(0);
}
