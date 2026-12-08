/** Regression: the customers page shows its rows. */
import { test, expect } from "../../lib/fixtures.js";
import { PRODUCTS } from "../../lib/products.js";

test("REG-01 Customers page shows its rows", async ({ session, health }) => {
  const page = await session("manager");
  await page.goto(PRODUCTS.demoweb.web + "/customers");
  await expect(page.locator("#count"), "the customer count shows").toHaveText("1-25 of 40");
  expect(health.pageErrors, "no page errors").toEqual([]);
});
