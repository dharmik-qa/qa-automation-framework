/**
 * Shared test fixtures for both products.
 *
 * STAGING-ONLY GUARD (enforced on every request every test makes):
 *  1. Production hosts: always aborted; the test FAILS.
 *  2. Pages may only be opened on this product's staging hosts; any other page load is aborted and FAILS.
 *  3. Writes (POST/PUT/PATCH/DELETE):
 *     - to a non-staging host (analytics beacons, third parties): always aborted, logged, never sent;
 *     - to this product's staging hosts: aborted unless the run opted in (QA_ALLOW_WRITES=1 or, for public
 *       form submits only, QA_ALLOW_SENDS=1); every attempt, allowed or blocked, goes to the write ledger.
 *  4. Read-only safe calls the app needs to render (sign-in refresh etc.) are listed in READ_ONLY_POSTS.
 * - `health`: records API responses >= 400 and page errors so a test can assert a clean page.
 * - `session(role)`: opens a context with the saved login, or skips with the exact fix.
 */
import { test as base, expect, type BrowserContext, type Page, type Response } from "@playwright/test";
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { ENGINE_DIR, OPT, PRODUCTS, authFile, isProductionUrl, sessionStatus, type ProductKey } from "./products.js";

export type WriteEntry = { at: string; product: ProductKey; test: string; method: string; url: string; decision: "sent" | "blocked"; why: string };
export type Health = { failed: { status: number; method: string; url: string }[]; pageErrors: string[]; blocked: string[]; writes: WriteEntry[] };

const BAD_TEXT = /\bundefined\b|\bNaN\b|Invalid Date|\{\{\s*\w+\s*\}\}|Something went wrong/;
const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const redact = (u: string) => u.replace(/([?&](r|token|key|code)=)[^&]+/gi, "$1REDACTED");

/** POSTs that only read (sign-in refresh, search). Add here only after checking the endpoint changes nothing. */
const READ_ONLY_POSTS: Record<ProductKey, RegExp[]> = {
  demoweb: [/\/api\/auth\/(refresh|session|token)/i],
  demoapi: [/\/api\/auth\/(refresh|session|token)/i],
};
/** Public form submits that QA_ALLOW_SENDS=1 may send (synthetic mailinator addresses only). */
const SEND_ENDPOINTS: Record<ProductKey, RegExp[]> = {
  demoweb: [/\/api\/v1\/public\/contact$/],
  demoapi: [],
};

function isStagingHost(product: ProductKey, url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return (PRODUCTS[product].allowedHosts as readonly string[]).includes(h);
  } catch {
    return false;
  }
}

async function guard(ctx: BrowserContext, product: ProductKey, health: Health, testTitle: string) {
  await ctx.route("**/*", (route) => {
    const req = route.request();
    const url = req.url();
    const method = req.method();
    if (url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
    const log = (decision: "sent" | "blocked", why: string) =>
      health.writes.push({ at: new Date().toISOString(), product, test: testTitle, method, url: redact(url), decision, why });

    // 1. production: never
    if (isProductionUrl(product, url)) {
      health.blocked.push(redact(url));
      return route.abort("blockedbyclient");
    }
    const staging = isStagingHost(product, url);
    // 2. pages only on staging
    if (req.isNavigationRequest() && req.frame() === req.frame().page()?.mainFrame() && !staging) {
      health.blocked.push(`navigation to non-staging host: ${redact(url)}`);
      return route.abort("blockedbyclient");
    }
    // 3. writes
    if (MUTATING.has(method)) {
      if (!staging) {
        log("blocked", "write to a non-staging host");
        return route.abort("blockedbyclient");
      }
      if (READ_ONLY_POSTS[product].some((re) => re.test(url))) return route.continue();
      if (OPT.writes) {
        log("sent", "QA_ALLOW_WRITES=1");
        return route.continue();
      }
      if (OPT.sends && SEND_ENDPOINTS[product].some((re) => re.test(new URL(url).pathname))) {
        log("sent", "QA_ALLOW_SENDS=1 public form submit");
        return route.continue();
      }
      log("blocked", "read-only run (no QA_ALLOW_WRITES)");
      return route.abort("blockedbyclient");
    }
    return route.continue();
  });
}

/** Every write attempt of a run goes to <run>/write-ledger.jsonl. */
function writeLedger(entries: WriteEntry[]) {
  if (!entries.length) return;
  const out = path.join(ENGINE_DIR, process.env.QA_RELEASE_OUT ?? "data/_suites/last");
  mkdirSync(out, { recursive: true });
  appendFileSync(path.join(out, "write-ledger.jsonl"), entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
}

function watch(page: Page, health: Health) {
  page.on("response", (res: Response) => {
    const u = res.url();
    if (res.status() >= 400 && /\/api\//.test(u)) {
      health.failed.push({ status: res.status(), method: res.request().method(), url: redact(u) });
    }
  });
  page.on("pageerror", (e) => health.pageErrors.push(String(e.message).slice(0, 300)));
}

type Fixtures = {
  product: ProductKey;
  health: Health;
  /** Open a signed-in page for a role; skips the test (with the fix) when no saved session exists. */
  session: (role: string, opts?: { viewport?: { width: number; height: number } }) => Promise<Page>;
  /** Open a signed-out (public) page. */
  publicPage: (opts?: { viewport?: { width: number; height: number } }) => Promise<Page>;
};

export const test = base.extend<Fixtures>({
  product: ["demoweb", { option: true }],
  health: async ({}, use) => {
    const h: Health = { failed: [], pageErrors: [], blocked: [], writes: [] };
    await use(h);
    writeLedger(h.writes);
    // A production or non-staging page load is always a failure, whatever the test asserted.
    expect(h.blocked, "requests to production / non-staging pages (blocked)").toEqual([]);
  },
  session: async ({ browser, product, health }, use, info) => {
    const opened: BrowserContext[] = [];
    await use(async (role, opts) => {
      const st = sessionStatus(product, role);
      if (!st.ok) {
        info.annotations.push({ type: "blocked", description: st.reason });
        info.skip(true, `BLOCKED: ${st.reason}`);
      }
      const ctx = await browser.newContext({ storageState: authFile(product, role), viewport: opts?.viewport ?? { width: 1440, height: 900 } });
      opened.push(ctx);
      await guard(ctx, product, health, info.title);
      const page = await ctx.newPage();
      watch(page, health);
      return page;
    });
    for (const c of opened) await c.close();
  },
  publicPage: async ({ browser, product, health }, use, info) => {
    const opened: BrowserContext[] = [];
    await use(async (opts) => {
      const ctx = await browser.newContext({ viewport: opts?.viewport ?? { width: 1440, height: 900 } });
      opened.push(ctx);
      await guard(ctx, product, health, info.title);
      const page = await ctx.newPage();
      watch(page, health);
      return page;
    });
    for (const c of opened) await c.close();
  },
});

export { expect };

/** Waits until the visible text stops changing. */
export async function settle(page: Page, tries = 3, gapMs = 700): Promise<string> {
  let last = "";
  let same = 0;
  for (let i = 0; i < 20 && same < tries; i++) {
    await page.waitForTimeout(gapMs);
    const now = await page.locator("body").innerText().catch(() => "");
    same = now === last ? same + 1 : 0;
    last = now;
  }
  return last;
}

/** Visible text problems a user would see. */
export function badText(text: string): string[] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && BAD_TEXT.test(l))
    .slice(0, 10);
}

/** Assert the page is healthy: no API >= 500, no page errors, no "undefined / NaN" text. 4xx are listed for review. */
export async function expectHealthy(page: Page, health: Health, label: string) {
  const text = await settle(page);
  const serverErrors = health.failed.filter((f) => f.status >= 500);
  expect.soft(serverErrors, `${label}: API 5xx`).toEqual([]);
  expect.soft(health.pageErrors, `${label}: uncaught page errors`).toEqual([]);
  expect.soft(badText(text), `${label}: broken text on the page`).toEqual([]);
  return text;
}

/** Same-origin links in the main navigation (depth 1). */
export async function navLinks(page: Page, scope = "nav, aside, [role=navigation]"): Promise<string[]> {
  const origin = new URL(page.url()).origin;
  const raw = await page.locator(scope.split(",").map((x) => `${x.trim()} a[href]`).join(", ")).evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
  const abs = raw.filter(Boolean).map((h) => { try { return new URL(h, page.url()).href; } catch { return ""; } });
  return [...new Set(abs.filter((h) => h.startsWith(origin)).map((h) => h.split("#")[0]!))];
}

/** Width check used for the 390 px phone cases. */
export async function sidewaysScroll(page: Page): Promise<{ scrollWidth: number; clientWidth: number }> {
  return page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
}
