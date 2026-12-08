/**
 * Release-suite targets. Both sample products point at the local demo app (demo-app/server.mjs).
 * Test environments only: every browser context routes through `guard()` (lib/fixtures.ts),
 * which aborts any request to a production host and fails the test.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SUITES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ENGINE_DIR = path.resolve(SUITES_DIR, "..");
export const AUTH_DIR = path.join(SUITES_DIR, ".auth");

export type ProductKey = "demoweb" | "demoapi";

const DEMO = `http://127.0.0.1:${process.env.DEMO_PORT ?? 4173}`;

export const PRODUCTS = {
  demoweb: {
    name: "DemoWeb",
    web: DEMO,
    api: DEMO,
    /** Hosts the suite may reach. */
    allowedHosts: ["127.0.0.1"],
    productionHosts: [/^(www\.|app\.|api\.)?demoweb\.example$/i],
    /** Public pages with known fixtures (no sign-in). */
    shops: ["tenanta", "tenantb"],
  },
  demoapi: {
    name: "DemoAPI",
    web: DEMO,
    api: DEMO,
    allowedHosts: ["127.0.0.1"],
    productionHosts: [/^(www\.|app\.)?demoapi\.example$/i],
  },
} as const;

export function isProductionUrl(product: ProductKey, url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  return PRODUCTS[product].productionHosts.some((re) => re.test(host));
}

/** Saved browser session for a role, written by `npm run login`. Never committed (suites/.auth is gitignored). */
export function authFile(product: ProductKey, role: string): string {
  return path.join(AUTH_DIR, `${product}-${role}.json`);
}

export function sessionStatus(product: ProductKey, role: string): { ok: boolean; reason: string } {
  const f = authFile(product, role);
  if (!existsSync(f)) return { ok: false, reason: `no saved session; run: npm run login -- ${product} ${role}` };
  const ageH = (Date.now() - statSync(f).mtimeMs) / 3_600_000;
  if (ageH > 7 * 24) return { ok: false, reason: `session older than 7 days; run: npm run login -- ${product} ${role}` };
  return { ok: true, reason: "" };
}

/** API keys live in config/access.local.json (gitignored). The local demo app has one fixed demo key. */
export function demoKey(role: "owner"): string | undefined {
  const f = path.join(ENGINE_DIR, "config/access.local.json");
  try {
    if (existsSync(f)) return (JSON.parse(readFileSync(f, "utf8")) as { roles?: Record<string, { token?: string }> }).roles?.[role]?.token || undefined;
  } catch {
    return undefined;
  }
  return PRODUCTS.demoapi.api === DEMO ? "demo_key_owner" : undefined;
}

/** Opt-in switches. Default suites never write and never send email. */
export const OPT = {
  sends: process.env.QA_ALLOW_SENDS === "1",
  writes: process.env.QA_ALLOW_WRITES === "1",
  paid: process.env.QA_ALLOW_PAID === "1",
};

/**
 * Load-time safety check: every configured target must be a test host. If someone points a target at
 * production, the whole suite refuses to start.
 */
const STAGING_HOST = /(^|\.|-)staging([.-]|$)|^(127\.0\.0\.1|localhost)$/i;
for (const key of Object.keys(PRODUCTS) as ProductKey[]) {
  const p = PRODUCTS[key];
  for (const u of [p.web, p.api, ...p.allowedHosts.map((h) => "https://" + h)]) {
    const host = new URL(u).hostname;
    if (!STAGING_HOST.test(host) || isProductionUrl(key, u)) {
      throw new Error(`SAFETY: ${key} target ${host} is not a test host. Release suites never run on production.`);
    }
  }
}
