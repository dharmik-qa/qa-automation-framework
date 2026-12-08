// A tiny local app for the sample suites, so the framework runs with no accounts and no internet.
// Start it alone with `npm run demo:app`. Playwright starts it by itself for `npm run release` / `npm run suite`.
import http from "node:http";

const PORT = Number(process.env.DEMO_PORT ?? 4173);
const TENANTS = { manager: "tenanta", tenantb: "tenantb", tenantc: "tenantc", owner: "tenanta" };
const customers = (t) => Array.from({ length: t === "tenanta" ? 40 : 3 }, (_, i) => ({ id: `${t}-${i + 1}`, name: `${t === "tenanta" ? "Customer" : t} ${String(i + 1).padStart(2, "0")}` }));
const KEY = "demo_key_owner";
const ITEMS = [{ id: "item-1", name: "Blue mug" }, { id: "item-2", name: "Green mug" }];
const OPENAPI = { openapi: "3.0.0", info: { title: "Demo API", version: "1" }, paths: { "/api/items": { get: {} }, "/api/items/{id}": { get: {} }, "/api/wallet": { get: {} } } };

const css = "body{font:16px system-ui;margin:0;color:#1c2430}nav{display:flex;flex-wrap:wrap;gap:12px;padding:14px;background:#eef2f7}main{padding:16px}table{border-collapse:collapse}td{padding:4px 10px;border-bottom:1px solid #dde}input,button{font:16px system-ui;padding:8px;max-width:100%;box-sizing:border-box}";
const doc = (title, body) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${css}</style>${body}</html>`;
const NAV = `<nav aria-label="Main"><a href="/">Home</a><a href="/customers">Customers</a><a href="/orders">Orders</a><a href="/settings">Settings</a></nav>`;
const CUSTOMERS_JS = `
const H={authorization:"Bearer demo-"+DEMO.role,"x-tenant-id":DEMO.tenant};let all=[],page=0;
function draw(){const q=document.querySelector("#q").value.toLowerCase();const f=all.filter(c=>c.name.toLowerCase().includes(q));const s=f.slice(page*25,page*25+25);
document.querySelector("tbody").innerHTML=s.map(c=>"<tr><td>"+c.name+"</td></tr>").join("");
document.querySelector("#count").textContent=f.length?(page*25+1)+"-"+(page*25+s.length)+" of "+f.length:"No matches";}
fetch("/api/v1/customers",{headers:H}).then(r=>r.json()).then(j=>{all=j.data;draw()});
document.querySelector("#q").oninput=()=>{page=0;draw()};document.querySelector("#next").onclick=()=>{if((page+1)*25<all.length)page++;draw()};`;

http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  const p = u.pathname;
  const role = /demo_session=(\w+)/.exec(req.headers.cookie ?? "")?.[1];
  const tenant = TENANTS[role];
  const html = (t, b, c = 200) => res.writeHead(c, { "content-type": "text/html" }).end(doc(t, b));
  const json = (c, o) => res.writeHead(c, { "content-type": "application/json" }).end(JSON.stringify(o));
  const problem = (status, code, detail) => json(status, { type: "about:blank", title: code, status, code, detail });

  if (p === "/api/health") return json(200, { ok: true });
  if (p === "/api/openapi.json") return json(200, OPENAPI);
  if (p === "/api/me") return tenant ? json(200, { email: `${role}@example.com` }) : problem(401, "UNAUTHENTICATED", "Sign in first.");
  if (p === "/api/wallet" || p.startsWith("/api/items")) {
    if (req.headers.authorization !== `Bearer ${KEY}`) return problem(401, "UNAUTHENTICATED", req.headers.authorization ? "This API key is not valid." : "An API key is needed.");
    if (p === "/api/wallet") return json(200, { credits: 100 });
    if (p === "/api/items") return json(200, { data: ITEMS });
    const item = ITEMS.find((i) => p.endsWith(`/${i.id}`));
    return item ? json(200, item) : problem(404, "NOT_FOUND", "No such item.");
  }
  if (p === "/api/v1/customers") {
    const t = TENANTS[/^Bearer demo-(\w+)$/.exec(req.headers.authorization ?? "")?.[1]];
    if (!t) return problem(401, "UNAUTHENTICATED", "Sign in first.");
    if (!req.headers["x-tenant-id"]) return problem(400, "TENANT_REQUIRED", "x-tenant-id is needed.");
    if (req.headers["x-tenant-id"] !== t) return problem(403, "FORBIDDEN", "Not your tenant.");
    return json(200, { data: customers(t) });
  }
  if (p === "/api/v1/public/contact" && req.method === "POST") return json(201, { ok: true });
  if (p === "/api/auth/demo-login") return TENANTS[u.searchParams.get("role")] ? res.writeHead(302, { "set-cookie": `demo_session=${u.searchParams.get("role")}; Path=/`, location: "/" }).end() : problem(400, "BAD_ROLE", "Unknown role.");
  if (p.startsWith("/api/")) return problem(404, "NOT_FOUND", "No such endpoint.");
  if (p === "/favicon.ico") return res.writeHead(204).end();

  const shop = /^\/shop\/(tenant[abc])$/.exec(p);
  if (shop) return html("Shop", `<main><h1>${shop[1]} shop</h1><form onsubmit="event.preventDefault();fetch('/api/v1/public/contact',{method:'POST',body:'{}'}).then(()=>out.textContent='Thanks',()=>out.textContent='Not sent')"><label>Email <input type="email" name="email"></label> <button type="submit">Contact us</button> <span id="out"></span></form></main>`);
  if (p === "/login") return html("Sign in", `<main><h1>Sign in</h1><p>Demo roles, no password:</p>${Object.keys(TENANTS).map((r) => `<p><a href="/api/auth/demo-login?role=${r}">Sign in as ${r}</a></p>`).join("")}</main>`);
  if (!tenant) return res.writeHead(302, { location: "/login" }).end();
  if (p === "/") return html("Home", `${NAV}<main><h1>Welcome, ${role}</h1><p>Tenant: ${tenant}</p></main>`);
  if (p === "/customers") return html("Customers", `${NAV}<main><h1>Customers</h1><input id="q" aria-label="Search customers" placeholder="Search"> <button id="next">Next</button><p id="count"></p><table><tbody></tbody></table></main><script>const DEMO=${JSON.stringify({ role, tenant })};${CUSTOMERS_JS}</script>`);
  if (p === "/orders") return html("Orders", `${NAV}<main><h1>Orders</h1><p>No orders yet</p></main>`);
  if (p === "/settings") return html("Settings", `${NAV}<main><h1>Settings</h1><label><input type="checkbox" role="switch"> Email me a summary</label></main>`);
  return html("Not found", `<main><h1>Page not found</h1></main>`, 404);
}).listen(PORT, "127.0.0.1", () => console.log(`Demo app on http://127.0.0.1:${PORT}`));
