// Drives a real iPhone (WebDriverAgent) and an Android phone or emulator (adb).
// Devices and app aliases live in config/mobile.yaml (+ config/mobile.local.yaml per machine).
//
//   doctor [ios|android]                    what's connected, what's missing, the exact fix for each
//   up ios | up android                     start WDA on the iPhone / boot the emulator, wait until ready
//   down ios                                stop WDA
//   device ios|android [app]                device, OS, app name and version
//   apps ios|android                        installed app versions for the configured apps
//   open ios|android <app alias|url>        start an app from mobile.yaml, or open a link
//   install android <app alias|file.apk>    install the newest matching APK
//   push ios|android <file>                 put a file on the phone
//   serve <file|dir> [--port 8765]          local web server for the phone
//   shot ios|android <name> [--out <dir>]   screenshot (default folder: data/mobile/screens)
//   ios <cmd...> | android <cmd...>         drive the screen (tree, tap, type, swipe, ...)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import YAML from "yaml";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const die = (msg, code = 2) => {
  console.error(msg);
  process.exit(code);
};
/** --flag value / --flag (boolean) / positional parsing. */
function parseArgs(argv, booleans = []) {
  const flags = {};
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) pos.push(a);
    else if (booleans.includes(a.slice(2))) flags[a.slice(2)] = true;
    else flags[a.slice(2)] = argv[++i];
  }
  return { flags, pos };
}

const PY = { ios: path.join(ROOT, "tools", "mobile", "ios.py"), android: path.join(ROOT, "tools", "mobile", "android.py") };

// ---------- config ----------
const expand = (p) => (typeof p === "string" && p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p);

function deepMerge(a, b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return b === undefined ? a : b;
  const out = { ...(a || {}) };
  for (const [k, v] of Object.entries(b)) out[k] = deepMerge(out[k], v);
  return out;
}

export function loadMobileConfig(dir = path.join(ROOT, "config"), env = process.env) {
  const read = (f) => (fs.existsSync(f) ? YAML.parse(fs.readFileSync(f, "utf8")) || {} : {});
  const cfg = deepMerge(read(path.join(dir, "mobile.yaml")), read(path.join(dir, "mobile.local.yaml")));
  cfg.ios = cfg.ios || {};
  cfg.android = cfg.android || {};
  cfg.apps = cfg.apps || {};
  if (env.QA_IOS_UDID) cfg.ios.udid = env.QA_IOS_UDID;
  if (env.QA_ANDROID_SERIAL) cfg.android.serial = env.QA_ANDROID_SERIAL;
  if (env.QA_AVD) cfg.android.avd = env.QA_AVD;
  cfg.android.sdk = expand(cfg.android.sdk || "~/Library/Android/sdk");
  cfg.android.apkDir = expand(cfg.android.apkDir || "~/Downloads");
  return cfg;
}

/** alias → { name, id } for a platform. Unknown aliases that look like ids pass through. */
export function resolveApp(cfg, alias, platform) {
  const app = cfg.apps?.[alias];
  if (app) {
    if (!app[platform]) throw new Error(`app "${alias}" has no ${platform} id in config/mobile.yaml`);
    return { name: app.name || alias, id: app[platform], apk: app.apk };
  }
  if (/^[a-z][\w]*(\.[\w]+)+(\/[\w.]+)?$/i.test(alias)) return { name: alias, id: alias };
  throw new Error(`unknown app "${alias}". Known: ${Object.keys(cfg.apps || {}).join(", ")}`);
}

// ---------- parsing helpers (pure, tested) ----------
export function parseAdbDevices(text) {
  return text
    .split(/\r?\n/)
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter((p) => p.length >= 2 && p[0])
    .map(([serial, state]) => ({ serial, state }));
}

export function parseIosDevices(json) {
  const list = json?.result?.devices || [];
  return list.map((d) => ({
    udid: d.hardwareProperties?.udid,
    name: d.deviceProperties?.name,
    model: d.hardwareProperties?.marketingName,
    os: d.deviceProperties?.osVersionNumber,
    reality: d.hardwareProperties?.reality,
    tunnel: d.connectionProperties?.tunnelState,
  }));
}

export function deviceLine({ device, os: osName, app, version }) {
  return [device, osName, app && version ? `${app} ${version}` : app].filter(Boolean).join(", ");
}

function globToRe(glob) {
  return new RegExp("^" + glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", "i");
}

export function newestMatching(dir, glob) {
  if (!fs.existsSync(dir)) return null;
  const re = globToRe(glob);
  const hits = fs
    .readdirSync(dir)
    .filter((n) => re.test(n))
    .map((n) => ({ f: path.join(dir, n), t: fs.statSync(path.join(dir, n)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  return hits[0]?.f || null;
}

export function lanIp(ifaces = os.networkInterfaces()) {
  const cands = [];
  for (const [name, list] of Object.entries(ifaces)) {
    for (const a of list || []) if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")) cands.push({ name, address: a.address });
  }
  cands.sort((a, b) => (a.name === "en0" ? -1 : b.name === "en0" ? 1 : 0));
  return cands[0]?.address || "127.0.0.1";
}

// ---------- device plumbing ----------
function sh(cmd, args, opts = {}) {
  // maxBuffer: a first WDA build prints well over Node's 1 MB default, which killed xcodebuild mid-compile.
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: opts.timeout || 60000, env: opts.env || process.env, maxBuffer: 256 * 1024 * 1024 });
  return { code: r.status ?? 1, out: (r.stdout || "") + (opts.err ? r.stderr || "" : ""), err: r.stderr || "" };
}

function iosEnv(cfg) {
  return { ...process.env, DEVELOPER_DIR: cfg.ios.xcode || "/Applications/Xcode.app/Contents/Developer", QA_IOS_UDID: cfg.ios.udid || "", QA_WDA_PORT: String(cfg.ios.wda?.port || 8100), QA_MOBILE_STATE: path.join(ROOT, "data", "mobile") };
}

function adbPath(cfg) {
  return path.join(cfg.android.sdk, "platform-tools", "adb");
}

function androidSerial(cfg) {
  if (cfg.android.serial) return cfg.android.serial;
  const devs = parseAdbDevices(sh(adbPath(cfg), ["devices"]).out).filter((d) => d.state === "device");
  return devs.length === 1 ? devs[0].serial : devs.length ? null : "";
}

function androidEnv(cfg) {
  const serial = androidSerial(cfg);
  if (serial === null) die("several Android devices are attached: set android.serial in config/mobile.local.yaml or QA_ANDROID_SERIAL");
  return { ...process.env, QA_ADB: adbPath(cfg), ...(serial ? { ANDROID_SERIAL: serial } : {}) };
}

function devicectlJson(cfg, args) {
  const tmp = path.join(os.tmpdir(), `qa-devicectl-${process.pid}-${Date.now()}.json`);
  sh("xcrun", ["devicectl", ...args, "--json-output", tmp, "--quiet"], { env: iosEnv(cfg), timeout: 90000 });
  try {
    return JSON.parse(fs.readFileSync(tmp, "utf8"));
  } catch {
    return null;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function xctestrun(cfg) {
  const dir = path.join(ROOT, cfg.ios.wda?.derivedData || "tools/ios/wda-build", "Build", "Products");
  if (!fs.existsSync(dir)) return null;
  const f = fs.readdirSync(dir).filter((n) => n.endsWith(".xctestrun")).sort().pop();
  return f ? path.join(dir, f) : null;
}

async function wdaReady(cfg, tries = 1) {
  for (let i = 0; i < tries; i++) {
    const r = sh("python3", ["-I", PY.ios, "status"], { env: iosEnv(cfg), timeout: 20000 });
    if (r.code === 0 && /ready=True/.test(r.out)) return r.out.trim();
    if (i < tries - 1) await new Promise((res) => setTimeout(res, 3000));
  }
  return null;
}

function runPy(platform, cfg, argv) {
  const env = platform === "ios" ? iosEnv(cfg) : androidEnv(cfg);
  const r = spawnSync("python3", ["-I", PY[platform], ...argv], { stdio: "inherit", env });
  return r.status ?? 1;
}

// ---------- commands ----------
async function doctor(cfg, which) {
  const lines = [];
  const ok = (m) => lines.push(`  ✓ ${m}`);
  const bad = (m, fix) => lines.push(`  ✗ ${m}${fix ? `\n      fix: ${fix}` : ""}`);
  if (!which || which === "ios") {
    lines.push("iPhone");
    const xcode = cfg.ios.xcode || "/Applications/Xcode.app/Contents/Developer";
    if (!fs.existsSync(xcode)) bad(`Xcode not found at ${xcode}`, "install Xcode, or set ios.xcode in config/mobile.local.yaml");
    else {
      const devs = parseIosDevices(devicectlJson(cfg, ["list", "devices"]) || {}).filter((d) => d.reality === "physical");
      const mine = devs.find((d) => d.udid === cfg.ios.udid);
      if (!devs.length) bad("no physical iPhone seen", "plug it in, unlock it, tap Trust; Settings > Privacy & Security > Developer Mode on");
      else if (!mine) bad(`configured udid ${cfg.ios.udid} not connected; seen: ${devs.map((d) => `${d.name} ${d.udid}`).join(", ")}`, "set ios.udid in config/mobile.local.yaml");
      else {
        ok(`${mine.model} "${mine.name}" iOS ${mine.os}, tunnel ${mine.tunnel}`);
        const run = xctestrun(cfg);
        if (!run) bad("WDA is not built", "npm run mobile -- up ios   (builds it once, ~3 min; keep the phone unlocked)");
        else ok(`WDA build ${path.basename(run)}`);
        const st = await wdaReady(cfg);
        st ? ok(`WDA running (${st})`) : lines.push("  · WDA not running (npm run mobile -- up ios)");
      }
    }
  }
  if (!which || which === "android") {
    lines.push("Android");
    const adb = adbPath(cfg);
    if (!fs.existsSync(adb)) bad(`adb not found at ${adb}`, "install Android Studio (SDK platform-tools), or set android.sdk");
    else {
      const devs = parseAdbDevices(sh(adb, ["devices"]).out);
      if (!devs.length) {
        const avds = sh(path.join(cfg.android.sdk, "emulator", "emulator"), ["-list-avds"]).out.trim().split(/\s+/).filter(Boolean);
        bad("no Android device running", avds.includes(cfg.android.avd) ? "npm run mobile -- up android" : `create an AVD in Android Studio (have: ${avds.join(", ") || "none"}) and set android.avd`);
      }
      for (const d of devs) {
        if (d.state !== "device") {
          bad(`${d.serial} is ${d.state}`, d.state === "unauthorized" ? "accept the USB debugging prompt on the phone" : "adb kill-server; adb start-server");
          continue;
        }
        const prop = (k) => sh(adb, ["-s", d.serial, "shell", "getprop", k]).out.trim();
        ok(`${d.serial}: ${prop("ro.product.model")}, Android ${prop("ro.build.version.release")}`);
      }
    }
  }
  console.log(lines.join("\n"));
}

async function upIos(cfg) {
  if (await wdaReady(cfg)) return console.log("WDA already running");
  const env = iosEnv(cfg);
  const logDir = path.join(ROOT, "data", "mobile");
  fs.mkdirSync(logDir, { recursive: true });
  let run = xctestrun(cfg);
  if (!run) {
    const w = cfg.ios.wda || {};
    if (!w.team) die("ios.wda.team is empty: set your Apple developer team id in config/mobile.local.yaml");
    const proj = path.join(ROOT, w.project || "tools/ios/WebDriverAgent/WebDriverAgent.xcodeproj");
    if (!fs.existsSync(proj)) die(`WDA source missing at ${proj}: git clone https://github.com/appium/WebDriverAgent ${path.dirname(proj)}`);
    console.log("building WDA once (a few minutes; keep the phone unlocked)…");
    const b = sh("xcodebuild", ["build-for-testing", "-project", proj, "-scheme", "WebDriverAgentRunner", "-destination", `id=${cfg.ios.udid}`, "-allowProvisioningUpdates", "-derivedDataPath", path.join(ROOT, w.derivedData || "tools/ios/wda-build"), `DEVELOPMENT_TEAM=${w.team}`, "CODE_SIGN_STYLE=Automatic", `PRODUCT_BUNDLE_IDENTIFIER=${w.bundleId}`], { env, timeout: 900000, err: true });
    fs.writeFileSync(path.join(logDir, "wda-build.log"), b.out);
    run = xctestrun(cfg);
    if (!run) die(`WDA build failed; see data/mobile/wda-build.log. First time on a phone: Settings > General > VPN & Device Management > trust the developer.`);
  }
  const log = fs.openSync(path.join(logDir, "wda-run.log"), "w");
  const child = spawn("xcodebuild", ["test-without-building", "-xctestrun", run, "-destination", `id=${cfg.ios.udid}`], { env, detached: true, stdio: ["ignore", log, log] });
  child.unref();
  fs.writeFileSync(path.join(logDir, "wda.pid"), String(child.pid));
  fs.rmSync(path.join(logDir, `wda-host-${cfg.ios.udid}`), { force: true });
  console.log(`starting WDA (pid ${child.pid})…`);
  const st = await wdaReady(cfg, 30);
  if (!st) die("WDA did not come up in 90 s; see data/mobile/wda-run.log (phone locked? developer not trusted?)", 1);
  console.log(st);
}

function downIos(cfg) {
  const pidFile = path.join(ROOT, "data", "mobile", "wda.pid");
  let pids = [];
  if (fs.existsSync(pidFile)) pids.push(fs.readFileSync(pidFile, "utf8").trim());
  const ps = sh("pgrep", ["-f", `test-without-building.*${cfg.ios.udid}`]).out.trim().split(/\s+/).filter(Boolean);
  pids = [...new Set([...pids, ...ps])];
  for (const p of pids) spawnSync("kill", [p]);
  fs.rmSync(pidFile, { force: true });
  for (const f of fs.readdirSync(path.join(ROOT, "data", "mobile")).filter((n) => n.startsWith("wda-session-") || n.startsWith("wda-host-"))) fs.rmSync(path.join(ROOT, "data", "mobile", f));
  console.log(pids.length ? `WDA stopped (${pids.join(", ")})` : "WDA was not running");
}

async function upAndroid(cfg) {
  const adb = adbPath(cfg);
  const running = parseAdbDevices(sh(adb, ["devices"]).out).filter((d) => d.state === "device");
  if (running.length) return console.log(`already running: ${running.map((d) => d.serial).join(", ")}`);
  const emu = path.join(cfg.android.sdk, "emulator", "emulator");
  const log = fs.openSync(path.join(ROOT, "data", "mobile", "emulator.log"), "w");
  const child = spawn(emu, ["-avd", cfg.android.avd, "-no-snapshot-save", "-no-audio", "-no-boot-anim"], { detached: true, stdio: ["ignore", log, log] });
  child.unref();
  console.log(`booting ${cfg.android.avd}…`);
  sh(adb, ["wait-for-device"], { timeout: 180000 });
  for (let i = 0; i < 90; i++) {
    if (sh(adb, ["shell", "getprop", "sys.boot_completed"]).out.trim() === "1") return console.log("Android ready");
    await new Promise((r) => setTimeout(r, 2000));
  }
  die("emulator did not finish booting in 3 min; see data/mobile/emulator.log", 1);
}

function appVersions(cfg, platform) {
  const rows = [];
  if (platform === "ios") {
    const apps = devicectlJson(cfg, ["device", "info", "apps", "--device", cfg.ios.udid])?.result?.apps || [];
    for (const [alias, a] of Object.entries(cfg.apps)) {
      if (!a.ios || a.ios.startsWith("com.apple.")) continue;
      const hit = apps.find((x) => x.bundleIdentifier === a.ios);
      rows.push({ alias, name: a.name, id: a.ios, version: hit ? `${hit.version} (${hit.bundleVersion})` : null });
    }
  } else {
    const env = androidEnv(cfg);
    for (const [alias, a] of Object.entries(cfg.apps)) {
      if (!a.android || a.android.startsWith("com.android.")) continue;
      const pkg = a.android.split("/")[0];
      const r = sh("python3", ["-I", PY.android, "version", pkg], { env });
      const v = r.out.trim();
      rows.push({ alias, name: a.name, id: pkg, version: v && v !== "NOT INSTALLED" ? v : null });
    }
  }
  return rows;
}

function deviceInfo(cfg, platform) {
  if (platform === "ios") {
    const d = parseIosDevices(devicectlJson(cfg, ["list", "devices"]) || {}).find((x) => x.udid === cfg.ios.udid);
    return { device: cfg.ios.label || d?.model || "iPhone", os: d?.os ? `iOS ${d.os}` : "iOS ?" };
  }
  const env = androidEnv(cfg);
  const g = (k) => sh(adbPath(cfg), ["shell", "getprop", k], { env }).out.trim();
  const emu = g("ro.kernel.qemu") === "1" || /^emulator-/.test(env.ANDROID_SERIAL || "");
  return { device: emu ? cfg.android.label || "Android emulator" : g("ro.product.model"), os: `Android ${g("ro.build.version.release")}` };
}

function serve(target, port = 8765) {
  const abs = path.resolve(target);
  if (!fs.existsSync(abs)) die(`not found: ${target}`);
  const root = fs.statSync(abs).isDirectory() ? abs : path.dirname(abs);
  const types = { ".csv": "text/csv", ".html": "text/html", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".pdf": "application/pdf", ".txt": "text/plain", ".ics": "text/calendar" };
  const srv = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url || "/").split("?")[0]).replace(/^\/+/, "");
    const f = path.resolve(root, rel || (fs.statSync(abs).isDirectory() ? "index.html" : path.basename(abs)));
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return res.writeHead(404).end("not found");
    const ext = path.extname(f).toLowerCase();
    const headers = { "Content-Type": types[ext] || "application/octet-stream" };
    if (ext === ".csv" || ext === ".ics") headers["Content-Disposition"] = `attachment; filename="${path.basename(f)}"`;
    res.writeHead(200, headers);
    fs.createReadStream(f).pipe(res);
    console.log(`served ${path.basename(f)} to ${req.socket.remoteAddress}`);
  });
  srv.listen(port, "0.0.0.0", () => {
    const base = `http://${lanIp()}:${port}/`;
    console.log(`serving ${root} on ${base}${fs.statSync(abs).isDirectory() ? "" : encodeURIComponent(path.basename(abs))}`);
    console.log("phone and Mac must be on the same Wi-Fi. Ctrl+C to stop.");
  });
  return srv;
}

export async function mobile(argv) {
  const { flags, pos } = parseArgs(argv, ["no-open"]);
  const cfg = loadMobileConfig();
  const [cmd, plat, ...rest] = pos;
  const needPlat = () => {
    if (plat !== "ios" && plat !== "android") die(`say ios or android: npm run mobile ${cmd} ios|android …`);
  };
  switch (cmd) {
    case "doctor":
      return doctor(cfg, plat);
    case "up":
      needPlat();
      fs.mkdirSync(path.join(ROOT, "data", "mobile"), { recursive: true });
      return plat === "ios" ? upIos(cfg) : upAndroid(cfg);
    case "down":
      needPlat();
      if (plat === "ios") return downIos(cfg);
      return console.log("the emulator is left running; close it from Android Studio");
    case "apps": {
      needPlat();
      const rows = appVersions(cfg, plat);
      for (const r of rows) console.log(`${r.alias.padEnd(10)} ${r.id.padEnd(36)} ${r.version || (plat === "ios" ? "not readable (TestFlight/App Store apps are hidden from devicectl: read it in TestFlight)" : "not installed")}`);
      return;
    }
    case "device": {
      needPlat();
      const info = deviceInfo(cfg, plat);
      let app;
      let version;
      if (rest[0]) {
        const a = resolveApp(cfg, rest[0], plat);
        app = a.name;
        version = flags.version || appVersions(cfg, plat).find((r) => r.alias === rest[0])?.version || null;
        if (!version) console.error(`(version of ${app} not readable here: pass --version "1.0 (1)" from TestFlight / the APK name)`);
      }
      return console.log(deviceLine({ device: info.device, os: info.os, app, version }));
    }
    case "open": {
      needPlat();
      const target = rest[0];
      if (!target) die("npm run mobile open ios|android <app alias|url>");
      if (/^[a-z][\w+.-]*:\/\//i.test(target)) return process.exit(runPy(plat, cfg, ["url", target, ...(rest[1] ? [resolveApp(cfg, rest[1], plat).id] : [])]));
      const a = resolveApp(cfg, target, plat);
      return process.exit(runPy(plat, cfg, ["launch", a.id]));
    }
    case "install": {
      if (plat !== "android") die("install is Android only (iPhone builds come from TestFlight: npm run mobile open ios testflight)");
      let apk = rest[0];
      if (apk && !apk.endsWith(".apk")) {
        const a = resolveApp(cfg, apk, "android");
        apk = a.apk ? newestMatching(cfg.android.apkDir, a.apk) : null;
        if (!apk) die(`no APK matching ${a.apk} in ${cfg.android.apkDir}`);
      }
      if (!apk || !fs.existsSync(apk)) die("npm run mobile install android <app alias|file.apk>");
      console.log(`installing ${path.basename(apk)}…`);
      const r = sh(adbPath(cfg), ["install", "-r", "-d", apk], { env: androidEnv(cfg), timeout: 300000, err: true });
      console.log(r.out.trim().split("\n").slice(-2).join("\n"));
      return process.exit(r.code);
    }
    case "push": {
      needPlat();
      const f = rest[0];
      if (!f || !fs.existsSync(f)) die("npm run mobile push ios|android <file>");
      if (plat === "android") {
        return process.exit(runPy("android", cfg, ["push", path.resolve(f)]));
      }
      const port = Number(flags.port || 8765);
      serve(f, port);
      const url = `http://${lanIp()}:${port}/${encodeURIComponent(path.basename(f))}`;
      if (!flags["no-open"]) setTimeout(() => spawn("python3", ["-I", PY.ios, "url", url], { stdio: "inherit", env: iosEnv(cfg) }), 800);
      console.log("on the iPhone: Download, then the file is in Files > Downloads (the web file picker shows it under Browse).");
      return;
    }
    case "serve":
      serve(plat || ".", Number(flags.port || 8765));
      return;
    case "shot": {
      needPlat();
      const name = rest[0];
      if (!name) die("npm run mobile shot ios|android <name> [--out <dir>]");
      const dir = flags.out ?? path.join(ROOT, "data", "mobile", "screens");
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${plat === "ios" ? "ios" : "and"}-${name.replace(/[^\w.-]+/g, "-")}.png`);
      if (plat === "ios") {
        // devicectl gives full resolution without needing WDA; fall back to WDA if it fails.
        const r = sh("xcrun", ["devicectl", "device", "capture", "screenshot", "--device", cfg.ios.udid, "--destination", file], { env: iosEnv(cfg), timeout: 60000 });
        if (r.code !== 0 || !fs.existsSync(file)) runPy("ios", cfg, ["shot", file]);
      } else runPy("android", cfg, ["shot", file]);
      if (!fs.existsSync(file)) die("screenshot failed", 1);
      const prev = file.replace(/\.png$/, ".preview.png");
      sh("sips", ["-Z", "900", file, "--out", prev]);
      return console.log(`${file}\n${prev}`);
    }
    case "ios":
    case "android": {
      const args = argv.slice(argv.indexOf(cmd) + 1);
      return process.exit(runPy(cmd, cfg, args.length ? args : ["help"]));
    }
    default:
      die("npm run mobile -- doctor | up | down | device | apps | open | install | push | serve | shot | ios <cmd> | android <cmd>   (see bin/mobile.mjs)");
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  mobile(process.argv.slice(2)).catch((e) => die(`error: ${e.message}`, 1));
}
