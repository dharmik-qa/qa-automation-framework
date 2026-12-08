/** DemoAPI contract. Read-only GETs. Keys are never printed. */
import { test, expect } from "../lib/fixtures.js";
import { PRODUCTS, demoKey } from "../lib/products.js";

const BASE = PRODUCTS.demoapi.api;
const key = () => {
  const k = demoKey("owner");
  test.skip(!k, "BLOCKED: no owner key in config/access.local.json");
  return { authorization: `Bearer ${k}` };
};

test.describe("@smoke api", () => {
  test("A-SMK-01 Health and OpenAPI spec are served", async ({ request }) => {
    expect((await request.get(`${BASE}/api/health`)).status()).toBe(200);
    const spec = await (await request.get(`${BASE}/api/openapi.json`)).json();
    expect(Object.keys(spec.paths)).toContain("/api/items");
  });

  test("A-SMK-02 Owner key works", async ({ request }) => {
    expect((await request.get(`${BASE}/api/items`, { headers: key() })).status()).toBe(200);
  });
});

test.describe("@regression api contract", () => {
  test("A-API-01 Every documented GET refuses a call with no key", async ({ request }) => {
    const spec = await (await request.get(`${BASE}/api/openapi.json`)).json();
    for (const p of Object.keys(spec.paths).map((x) => x.replace(/\{[^}]+\}/g, "item-1"))) {
      const r = await request.get(BASE + p, { failOnStatusCode: false });
      expect.soft(r.status(), `${p} without a key`).toBe(401);
      const j = (await r.json()) as Record<string, unknown>;
      expect.soft(["type", "title", "status", "code", "detail"].filter((k) => !(k in j)), `${p} error fields missing`).toEqual([]);
    }
  });

  test("A-API-02 A made-up key is refused", async ({ request }) => {
    const r = await request.get(`${BASE}/api/items`, { headers: { authorization: "Bearer made-up" }, failOnStatusCode: false });
    expect(r.status()).toBe(401);
    expect(((await r.json()) as { detail: string }).detail).toContain("not valid");
  });

  test("A-API-03 Unknown item is not found", async ({ request }) => {
    expect((await request.get(`${BASE}/api/items/nope`, { headers: key(), failOnStatusCode: false })).status()).toBe(404);
  });
});
