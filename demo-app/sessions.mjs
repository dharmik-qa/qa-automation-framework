// Writes sign-in sessions for the LOCAL demo app only (no passwords involved).
// For your own product, save real sessions with: npm run login -- <product> <role>
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../suites/.auth");
mkdirSync(dir, { recursive: true });
for (const [product, role] of [["demoweb", "manager"], ["demoweb", "tenantb"], ["demoweb", "tenantc"], ["demoapi", "owner"]]) {
  const cookie = { name: "demo_session", value: role, domain: "127.0.0.1", path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" };
  writeFileSync(path.join(dir, `${product}-${role}.json`), JSON.stringify({ cookies: [cookie], origins: [] }, null, 2));
}
