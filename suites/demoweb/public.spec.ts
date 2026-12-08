/** DemoWeb public pages: no sign-in needed. Submits only with QA_ALLOW_SENDS=1. */
import { test, expect, expectHealthy } from "../lib/fixtures.js";
import { OPT, PRODUCTS } from "../lib/products.js";

const W = PRODUCTS.demoweb;

test.describe("@smoke public", () => {
  test("W-SMK-03 Public shop page renders", async ({ publicPage, health }) => {
    for (const s of W.shops) {
      const page = await publicPage();
      await page.goto(`${W.web}/shop/${s}`);
      const text = await expectHealthy(page, health, `/shop/${s}`);
      expect(text).toContain(`${s} shop`);
      await expect(page.locator("input[type=email]")).toBeVisible();
    }
  });

  test("W-SMK-04 Production is never reached", async ({ publicPage, health }) => {
    const page = await publicPage();
    const err = await page.goto("https://app.demoweb.example/").then(() => null, (e: Error) => e.message);
    expect(err, "navigation to production must be aborted").not.toBeNull();
    expect(health.blocked.length).toBeGreaterThan(0);
    health.blocked.length = 0; // expected block; clear so the guard check passes
  });

  test("W-SMK-05 A read-only run cannot write", async ({ publicPage, health }) => {
    test.skip(OPT.writes || OPT.sends, "writes are enabled for this run");
    const page = await publicPage();
    await page.goto(`${W.web}/shop/tenanta`);
    await page.getByRole("button", { name: "Contact us" }).click();
    await expect(page.getByText("Not sent"), "the request never left the browser").toBeVisible();
    expect(health.writes.some((w) => w.decision === "blocked" && w.method === "POST")).toBeTruthy();
  });
});

test.describe("@isolation public API", () => {
  test("W-ISO-01 API refuses calls without sign-in", async ({ request }) => {
    expect((await request.get(`${W.api}/api/v1/customers`, { failOnStatusCode: false })).status()).toBe(401);
  });
});
