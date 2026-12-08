/**
 * Release run: executes the suites for one or both products, then writes a Test Report
 * that maps every catalog test case to Passed / Failed / Flaky / Blocked / Not automated / Manual.
 *
 *   npm run report                        # both products, all automated suites
 *   npm run report -- demoweb            # one product
 *   npm run report -- demoapi --smoke      # smoke only
 *   npm run report -- demoweb --sends    # also submit public forms 
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ENGINE_DIR, SUITES_DIR, sessionStatus, type ProductKey } from "../lib/products.js";
import { directWrites, specFiles } from "../lib/safety.js";

const args = process.argv.slice(2);
const products = (args.filter((a) => a === "demoweb" || a === "demoapi") as ProductKey[]);
const run: ProductKey[] = products.length ? products : ["demoweb", "demoapi"];
const smoke = args.includes("--smoke");
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const outRel = `data/release/${stamp}`;
const outDir = path.join(ENGINE_DIR, outRel);
mkdirSync(outDir, { recursive: true });

const CATALOG: Record<ProductKey, string> = {
  demoweb: "testcases/demoweb.md",
  demoapi: "testcases/demoapi.md",
};
const ROLES: Record<ProductKey, string[]> = { demoweb: ["manager", "tenantb"], demoapi: ["owner"] };

// ---------- preflight ----------
console.log(`\nRelease run ${stamp} · products: ${run.join(", ")}${smoke ? " · smoke only" : ""}\n`);
const preflight: string[] = [];
for (const p of run) for (const r of ROLES[p]) {
  const s = sessionStatus(p, r);
  preflight.push(`${p}/${r}: ${s.ok ? "session OK" : s.reason}`);
}
preflight.forEach((l) => console.log("  " + l));

// ---------- static safety scan: tests must not send writes outside the guarded paths ----------
const offenders: string[] = directWrites(run.flatMap((p) => specFiles(path.join(SUITES_DIR, p))));
if (offenders.length && process.env.QA_ALLOW_WRITES !== "1") {
  console.error("\nSAFETY: these lines send writes directly (not through the guarded browser or api() helper). Refusing to run:\n" + offenders.join("\n"));
  process.exit(3);
}
if (process.env.QA_ALLOW_WRITES === "1") console.log("  WRITES ENABLED (QA_ALLOW_WRITES=1): staging only, every write is logged to the write ledger.");

// ---------- execute ----------
const pwArgs = ["playwright", "test", "--config", path.join(SUITES_DIR, "playwright.config.ts"), ...run.map((p) => `--project=${p}`)];
if (smoke) pwArgs.push("--grep", "@smoke");
const started = Date.now();
spawnSync("npx", pwArgs, {
  cwd: ENGINE_DIR,
  stdio: "inherit",
  env: { ...process.env, QA_RELEASE_OUT: outRel, QA_ALLOW_SENDS: args.includes("--sends") ? "1" : process.env.QA_ALLOW_SENDS ?? "" },
});
const minutes = ((Date.now() - started) / 60000).toFixed(1);

// ---------- read results ----------
type TestRow = { id: string; title: string; project: string; status: string; note: string; durationMs: number };
const rows: TestRow[] = [];
const resultsFile = path.join(outDir, "results.json");
if (existsSync(resultsFile)) {
  const j = JSON.parse(readFileSync(resultsFile, "utf8"));
  const walk = (suite: any) => {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        const id = (spec.title.match(/^([WA]-[A-Z0-9]+-\d+)/) ?? [])[1] ?? spec.title;
        const last = t.results?.[t.results.length - 1] ?? {};
        const ann = [...(t.annotations ?? []), ...(last.annotations ?? [])];
        const skipReason = ann.find((a: any) => a.type === "skip" || a.type === "blocked")?.description ?? "";
        let status = t.status === "expected" ? "Passed" : t.status === "flaky" ? "Flaky" : t.status === "skipped" ? (/BLOCKED|session|key/i.test(skipReason) ? "Blocked" : "Skipped") : "Failed";
        const err = (last.errors?.[0]?.message ?? last.error?.message ?? "").replace(/\u001b\[[0-9;]*m/g, "").split("\n").slice(0, 3).join(" ").slice(0, 300);
        const note = status === "Failed" ? err : status === "Blocked" || status === "Skipped" ? skipReason.replace(/^BLOCKED:\s*/, "") : ann.filter((a: any) => a.type === "note").map((a: any) => a.description).join("; ");
        rows.push({ id, title: spec.title, project: t.projectName, status, note, durationMs: last.duration ?? 0 });
      }
    }
    for (const s of suite.suites ?? []) walk(s);
  };
  for (const s of j.suites ?? []) walk(s);
}

// ---------- write ledger ----------
type W = { at: string; product: string; test: string; method: string; url: string; decision: string; why: string };
const ledgerFile = path.join(outDir, "write-ledger.jsonl");
const writes: W[] = existsSync(ledgerFile) ? readFileSync(ledgerFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];

// ---------- read catalogs ----------
type Tc = { id: string; pri: string; title: string; auto: string; area: string };
function catalog(p: ProductKey): Tc[] {
  const md = readFileSync(path.join(ENGINE_DIR, CATALOG[p]), "utf8");
  const out: Tc[] = [];
  let area = "";
  for (const line of md.split("\n")) {
    const h = line.match(/^## \d+\.\s+(.+)/);
    if (h) area = h[1]!.trim();
    const m = line.match(/^\|\s*([WA]-[A-Z0-9]+-\d+)\s*\|\s*(P\d)\s*\|\s*([^|]+)\|[^|]*\|[^|]*\|\s*([^|]+)\|/);
    if (m) out.push({ id: m[1]!, pri: m[2]!, title: m[3]!.trim(), auto: m[4]!.trim(), area });
  }
  return out;
}

const RANK: Record<string, number> = { Failed: 5, Flaky: 4, Blocked: 3, Skipped: 2, Passed: 1 };
function verdictFor(p: ProductKey) {
  const cat = catalog(p);
  const mine = rows.filter((r) => r.project === p);
  const byId = new Map<string, TestRow[]>();
  for (const r of mine) byId.set(r.id, [...(byId.get(r.id) ?? []), r]);
  const tcs = cat.map((tc) => {
    const tests = byId.get(tc.id) ?? [];
    let status: string;
    if (tests.length) status = tests.map((t) => t.status).sort((a, b) => (RANK[b] ?? 0) - (RANK[a] ?? 0))[0]!;
    else if (/^M\b/.test(tc.auto)) status = "Manual";
    else status = "Not automated yet";
    return { ...tc, status, tests };
  });
  const count = (s: string) => tcs.filter((t) => t.status === s).length;
  const p0Fail = tcs.filter((t) => t.status === "Failed" && t.pri === "P0");
  const anyFail = tcs.filter((t) => t.status === "Failed");
  const executed = tcs.filter((t) => t.tests.length).length;
  const verdict = !executed
    ? "NO RESULT (nothing executed)"
    : p0Fail.length
      ? "NO-GO"
      : anyFail.length || count("Flaky")
        ? "GO WITH KNOWN ISSUES"
        : "GO (for the automated scope)";
  return { tcs, count, p0Fail, anyFail, executed, verdict };
}

// ---------- write report ----------
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
let md = `# Test Report\n\nRun ${stamp} · ${minutes} min · staging only · suites: ${smoke ? "smoke" : "all automated"}\n\n## Preflight\n${preflight.map((l) => "- " + l).join("\n")}\n`;
let html = "";
for (const p of run) {
  const v = verdictFor(p);
  const name = p === "demoweb" ? "DemoWeb" : "DemoAPI";
  md += `\n## ${name}: ${v.verdict}\n\n| Passed | Failed | Flaky | Blocked | Skipped | Not automated yet | Manual | Catalog |\n|---|---|---|---|---|---|---|---|\n| ${v.count("Passed")} | ${v.count("Failed")} | ${v.count("Flaky")} | ${v.count("Blocked")} | ${v.count("Skipped")} | ${v.count("Not automated yet")} | ${v.count("Manual")} | ${v.tcs.length} |\n`;
  if (v.anyFail.length) {
    md += `\n### Failures\n| ID | Pri | Test case | Why |\n|---|---|---|---|\n`;
    for (const t of v.anyFail) md += `| ${t.id} | ${t.pri} | ${t.title} | ${t.tests.filter((x) => x.status === "Failed").map((x) => x.note).join(" / ").replace(/\|/g, "/")} |\n`;
  }
  const blocked = v.tcs.filter((t) => t.status === "Blocked" || t.status === "Flaky" || t.status === "Skipped");
  if (blocked.length) {
    md += `\n### Blocked, flaky or skipped\n| ID | Status | Reason |\n|---|---|---|\n`;
    for (const t of blocked) md += `| ${t.id} | ${t.status} | ${t.tests.map((x) => x.note).filter(Boolean).join(" / ").replace(/\|/g, "/")} |\n`;
  }
  md += `\n### All test cases\n| ID | Pri | Area | Test case | Status |\n|---|---|---|---|---|\n`;
  for (const t of v.tcs) md += `| ${t.id} | ${t.pri} | ${t.area} | ${t.title} | ${t.status}${t.status === "Not automated yet" ? ` (${t.auto})` : ""} |\n`;

  const cls = (s: string) => ({ Passed: "ok", Failed: "bad", Flaky: "warn", Blocked: "warn", Skipped: "mute", Manual: "mute", "Not automated yet": "mute" })[s] ?? "mute";
  html += `<section><h2>${name} <span class="v ${v.p0Fail.length ? "bad" : v.anyFail.length ? "warn" : "ok"}">${esc(v.verdict)}</span></h2>
  <div class="tiles">${["Passed", "Failed", "Flaky", "Blocked", "Not automated yet", "Manual"].map((s) => `<div class="tile ${cls(s)}"><b>${v.count(s)}</b><span>${s}</span></div>`).join("")}</div>
  <div class="tbl"><table><thead><tr><th>ID</th><th>Pri</th><th>Area</th><th>Test case</th><th>Status</th><th>Detail</th></tr></thead><tbody>
  ${v.tcs.map((t) => `<tr><td>${t.id}</td><td>${t.pri}</td><td>${esc(t.area)}</td><td>${esc(t.title)}</td><td><span class="pill ${cls(t.status)}">${t.status}</span></td><td>${esc(t.tests.map((x) => x.note).filter(Boolean).join(" / ") || (t.status === "Not automated yet" ? t.auto : ""))}</td></tr>`).join("\n")}
  </tbody></table></div></section>`;
}
md += `\n## Writes (staging only)\n- Sent: ${writes.filter((w) => w.decision === "sent").length} · Blocked by the guard: ${writes.filter((w) => w.decision === "blocked").length}\n- Full list: \`${outRel}/write-ledger.jsonl\`\n`;
md += `\n## Evidence\n- Playwright HTML report: \`${outRel}/html/index.html\` (traces, screenshots and videos of failures)\n- Raw results: \`${outRel}/results.json\`\n`;
writeFileSync(path.join(outDir, "release-report.md"), md);
writeFileSync(
  path.join(outDir, "release-report.html"),
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Release Readiness ${stamp}</title>
<style>:root{--bg:#f6f7f9;--fg:#17202b;--mut:#5b6675;--line:#dde2e8;--ok:#1d7a46;--okb:#e3f3ea;--bad:#b42318;--badb:#fbe6e4;--warn:#9a5b00;--warnb:#fbf0dc}
@media (prefers-color-scheme:dark){:root{--bg:#0f141a;--fg:#e6ebf1;--mut:#9aa6b4;--line:#27313d;--ok:#5fc58c;--okb:#14301f;--bad:#f08a80;--badb:#3a1a17;--warn:#e2ad5a;--warnb:#33270f}}
body{background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,sans-serif;margin:0;padding:24px max(16px,4vw)}h1{margin:0 0 4px}.meta{color:var(--mut)}
section{margin-top:28px}.v{font-size:14px;padding:4px 10px;border-radius:999px;margin-left:8px}.v.ok{background:var(--okb);color:var(--ok)}.v.bad{background:var(--badb);color:var(--bad)}.v.warn{background:var(--warnb);color:var(--warn)}
.tiles{display:flex;flex-wrap:wrap;gap:10px;margin:12px 0}.tile{border:1px solid var(--line);border-radius:8px;padding:8px 14px;min-width:110px}.tile b{display:block;font-size:22px}.tile span{color:var(--mut);font-size:12px}
.tile.ok b{color:var(--ok)}.tile.bad b{color:var(--bad)}.tile.warn b{color:var(--warn)}
.tbl{overflow-x:auto}table{border-collapse:collapse;width:100%;min-width:760px}td,th{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}th{color:var(--mut);font-size:12px}
.pill{font-size:12px;padding:2px 8px;border-radius:999px;white-space:nowrap}.pill.ok{background:var(--okb);color:var(--ok)}.pill.bad{background:var(--badb);color:var(--bad)}.pill.warn{background:var(--warnb);color:var(--warn)}.pill.mute{color:var(--mut);border:1px solid var(--line)}</style>
<h1>Test Report</h1><div class="meta">Run ${stamp} · ${minutes} min · staging only · ${smoke ? "smoke" : "all automated suites"}</div>
<ul class="meta">${preflight.map((l) => `<li>${esc(l)}</li>`).join("")}<li>Writes sent to staging: ${writes.filter((w) => w.decision === "sent").length} · blocked by the guard: ${writes.filter((w) => w.decision === "blocked").length} (write-ledger.jsonl)</li></ul>${html}
<p class="meta">Traces, screenshots and videos of failures: html/index.html</p>`,
);
console.log(`\nReport: ${outRel}/release-report.md (and .html)\n`);
for (const p of run) console.log(`  ${p}: ${verdictFor(p).verdict}`);
