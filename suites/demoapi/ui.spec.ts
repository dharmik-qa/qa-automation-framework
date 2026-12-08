/** DemoAPI web app as the workspace owner. Read-only. */
import { test, expect, expectHealthy, sidewaysScroll } from "../lib/fixtures.js";
import { PRODUCTS } from "../lib/products.js";

const M = PRODUCTS.demoapi;

test.describe("@smoke ui", () => {
  test("A-SMK-03 Owner session is valid", async ({ session, health }) => {
    const page = await session("owner");
    await page.goto(M.web + "/");
    await expectHealthy(page, health, "/");
    expect((await page.request.get(M.web + "/api/me", { failOnStatusCode: false })).status()).toBe(200);
  });
});

test.describe("@responsive ui", () => {
  test("A-RSP-01 No sideways scroll on a phone", async ({ session }) => {
    const page = await session("owner", { viewport: { width: 390, height: 844 } });
    await page.goto(M.web + "/");
    const w = await sidewaysScroll(page);
    expect(w.scrollWidth).toBeLessThanOrEqual(w.clientWidth);
  });
});
