/**
 * DemoWeb API calls the way the web app makes them: the app's own bearer + x-tenant-id,
 * captured from the page's requests and kept in memory only (never written to disk or logs).
 */
import type { Page } from "@playwright/test";
import { OPT, PRODUCTS } from "./products.js";

export type ApiAuth = { authorization: string; builder: string };

export async function captureApiAuth(page: Page, openPath = "/customers"): Promise<ApiAuth | undefined> {
  let found: ApiAuth | undefined;
  const onReq = (req: import("@playwright/test").Request) => {
    if (found) return;
    const u = req.url();
    if (!u.startsWith(PRODUCTS.demoweb.api)) return;
    const h = req.headers();
    if (h["authorization"] && h["x-tenant-id"]) found = { authorization: h["authorization"], builder: h["x-tenant-id"] };
  };
  page.on("request", onReq);
  await page.goto(PRODUCTS.demoweb.web + openPath);
  for (let i = 0; i < 30 && !found; i++) await page.waitForTimeout(300);
  page.off("request", onReq);
  return found;
}

export async function api(page: Page, auth: ApiAuth | undefined, method: string, path: string, body?: unknown) {
  if (method.toUpperCase() !== "GET" && !OPT.writes) {
    throw new Error(`SAFETY: ${method} ${path} refused; release runs are read-only unless QA_ALLOW_WRITES=1 (staging only).`);
  }
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (auth) {
    headers["authorization"] = auth.authorization;
    headers["x-tenant-id"] = auth.builder;
  }
  const res = await page.request.fetch(PRODUCTS.demoweb.api + "/api/v1" + path, {
    method,
    headers,
    data: body === undefined ? undefined : JSON.stringify(body),
    failOnStatusCode: false,
  });
  let json: unknown = undefined;
  try {
    json = await res.json();
  } catch {}
  return { status: res.status(), json };
}
