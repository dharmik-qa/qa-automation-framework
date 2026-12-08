/**
 * One-time sign-in for a role. Opens a separate Playwright window (not your Chrome); YOU sign in there.
 * The session (cookies + local storage) is saved to suites/.auth/<product>-<role>.json, which is gitignored.
 *
 *   npm run login -- demoweb manager
 *   npm run login -- demoapi owner
 *
 * Adjust the "signed in" check below for your own product.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { AUTH_DIR, PRODUCTS, authFile, isProductionUrl, type ProductKey } from "../lib/products.js";

const [product, role] = process.argv.slice(2) as [ProductKey, string];
if (!product || !(product in PRODUCTS) || !role) {
  console.error("usage: npm run login -- <demoweb|demoapi> <role>");
  process.exit(2);
}
const P = PRODUCTS[product];
mkdirSync(AUTH_DIR, { recursive: true });

const browser = await chromium.launch({ headless: false, args: ["--window-size=1200,860"] });
const ctx = await browser.newContext({ viewport: { width: 1180, height: 780 } });
await ctx.route("**/*", (r) => (isProductionUrl(product, r.request().url()) ? r.abort() : r.continue()));
const page = await ctx.newPage();

await page.goto(P.web + "/login");
console.log(`\nSIGN-IN WINDOW OPEN for ${P.name} / ${role}. Sign in there yourself; this script never sees your password.\n`);

const deadline = Date.now() + 15 * 60_000;
while (Date.now() < deadline) {
  await page.waitForTimeout(2500);
  try {
    let ok = false;
    ok = (await page.evaluate(async (b) => (await fetch(b + "/api/me", { credentials: "include" })).status, P.web)) === 200;
    if (ok) {
      await page.waitForTimeout(1500);
      await ctx.storageState({ path: authFile(product, role) });
      console.log(`SESSION SAVED: ${authFile(product, role)}`);
      await browser.close();
      process.exit(0);
    }
  } catch {
    /* page navigating */
  }
}
console.log("TIMEOUT: no sign-in within 15 minutes");
await browser.close();
process.exit(1);
