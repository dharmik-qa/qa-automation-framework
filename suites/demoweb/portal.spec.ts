/** DemoWeb, signed in. READ-ONLY by default: nothing here saves, sends or switches anything. */
import { test, expect, expectHealthy, navLinks, settle, sidewaysScroll } from "../lib/fixtures.js";
import { PRODUCTS } from "../lib/products.js";
import { api, captureApiAuth } from "../lib/demoweb-api.js";

const W = PRODUCTS.demoweb;

test.describe("@smoke portal", () => {
  test("W-SMK-01 Manager session is valid", async ({ session }) => {
    const page = await session("manager");
    await page.goto(W.web + "/");
    await expect(page, "not sent to /login").not.toHaveURL(/\/login/);
    await expect(page.getByRole("link", { name: "Customers" })).toBeVisible();
  });

  test("W-SMK-02 Every page in the menu loads cleanly", async ({ session, health }) => {
    const page = await session("manager");
    await page.goto(W.web + "/");
    const links = await navLinks(page);
    expect(links.length, "menu links found").toBeGreaterThan(2);
    for (const url of links) {
      await page.goto(url);
      await expectHealthy(page, health, url.replace(W.web, ""));
    }
  });
});

test.describe("@regression customers", () => {
  test("W-CUS-01 List pages at 25 rows", async ({ session }) => {
    const page = await session("manager");
    await page.goto(W.web + "/customers");
    await expect(page.locator("#count")).toHaveText("1-25 of 40");
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.locator("#count")).toHaveText("26-40 of 40");
  });

  test("W-CUS-02 Search filters the list", async ({ session }) => {
    const page = await session("manager");
    await page.goto(W.web + "/customers");
    await expect(page.locator("#count")).toHaveText("1-25 of 40");
    await page.getByLabel("Search customers").fill("Customer 07");
    await expect(page.locator("tbody tr")).toHaveCount(1);
  });
});

test.describe("@isolation portal", () => {
  test("W-ISO-02 Tenant header is required", async ({ session }) => {
    const page = await session("manager");
    const auth = await captureApiAuth(page);
    expect(auth, "captured the app's API sign-in").toBeTruthy();
    const res = await page.request.get(`${W.api}/api/v1/customers`, { headers: { authorization: auth!.authorization }, failOnStatusCode: false });
    expect(res.status(), "no tenant header").toBe(400);
    expect((await api(page, auth, "GET", "/customers")).status, "with the tenant header").toBe(200);
  });

  test("W-ISO-03 One tenant can't see another's customers", async ({ session }) => {
    const page = await session("tenantb");
    await page.goto(W.web + "/customers");
    await expect(page.locator("#count")).toHaveText("1-3 of 3");
    expect(await settle(page)).not.toContain("Customer 01");
  });
});

test.describe("@responsive portal", () => {
  test("W-RSP-01 No sideways scroll on a phone", async ({ session }) => {
    const page = await session("manager", { viewport: { width: 390, height: 844 } });
    for (const p of ["/", "/customers", "/orders", "/settings"]) {
      await page.goto(W.web + p);
      const w = await sidewaysScroll(page);
      expect.soft(w.scrollWidth, `${p} at 390 px`).toBeLessThanOrEqual(w.clientWidth);
    }
  });
});
