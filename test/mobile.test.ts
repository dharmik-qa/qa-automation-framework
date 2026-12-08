import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  lanIp,
  loadMobileConfig,
  newestMatching,
  parseAdbDevices,
  parseIosDevices,
  resolveApp,
  deviceLine,
  // @ts-expect-error plain .mjs tool module
} from "../bin/mobile.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "qa-mobile-"));

describe("mobile config", () => {
  it("merges mobile.local.yaml over mobile.yaml and env over both", () => {
    const d = tmp();
    fs.writeFileSync(path.join(d, "mobile.yaml"), "ios:\n  udid: A\n  label: iPhone 11\nandroid:\n  avd: X\napps:\n  tenanta: { name: Tenant A, ios: com.x.tenanta, android: com.x.tenanta.rig/.Main }\n");
    fs.writeFileSync(path.join(d, "mobile.local.yaml"), "ios:\n  udid: B\n");
    const cfg = loadMobileConfig(d, { QA_AVD: "Y" });
    expect(cfg.ios.udid).toBe("B");
    expect(cfg.ios.label).toBe("iPhone 11");
    expect(cfg.android.avd).toBe("Y");
    expect(cfg.android.sdk).not.toMatch(/^~/);
  });
  it("the shipped config/mobile.yaml parses and has the demo app on both platforms", () => {
    const cfg = loadMobileConfig(path.resolve("config"), {});
    expect(resolveApp(cfg, "demo", "ios").id).toBe("com.example.demo");
    expect(resolveApp(cfg, "demo", "android").id).toBe("com.example.demo/.MainActivity");
  });
  it("resolveApp: alias, raw id pass-through, missing platform, unknown alias", () => {
    const cfg = { apps: { tenantb: { name: "Tenant B", android: "com.h" } } };
    expect(resolveApp(cfg, "tenantb", "android")).toMatchObject({ name: "Tenant B", id: "com.h" });
    expect(resolveApp(cfg, "com.apple.mobilesafari", "ios").id).toBe("com.apple.mobilesafari");
    expect(() => resolveApp(cfg, "tenantb", "ios")).toThrow(/no ios id/);
    expect(() => resolveApp(cfg, "nope", "ios")).toThrow(/unknown app/);
  });
});

describe("parsers and formatting", () => {
  it("adb devices", () => {
    expect(parseAdbDevices("List of devices attached\nemulator-5554\tdevice\nR58M\tunauthorized\n\n")).toEqual([
      { serial: "emulator-5554", state: "device" },
      { serial: "R58M", state: "unauthorized" },
    ]);
    expect(parseAdbDevices("List of devices attached\n\n")).toEqual([]);
  });
  it("devicectl list devices json", () => {
    const j = { result: { devices: [{ hardwareProperties: { udid: "U1", marketingName: "iPhone 11", reality: "physical" }, deviceProperties: { name: "QA phone", osVersionNumber: "27.2" }, connectionProperties: { tunnelState: "connected" } }] } };
    expect(parseIosDevices(j)).toEqual([{ udid: "U1", name: "QA phone", model: "iPhone 11", os: "27.2", reality: "physical", tunnel: "connected" }]);
    expect(parseIosDevices(null)).toEqual([]);
  });
  it("device line", () => {
    expect(deviceLine({ device: "iPhone 11", os: "iOS 27.2", app: "Tenant A (Staging)", version: "1.0.3 (49)" })).toBe("iPhone 11, iOS 27.2, Tenant A (Staging) 1.0.3 (49)");
    expect(deviceLine({ device: "Android emulator (API 37)", os: "Android 17" })).toBe("Android emulator (API 37), Android 17");
  });
  it("lanIp prefers en0 and skips internal / link-local", () => {
    const ifaces = {
      lo0: [{ family: "IPv4", internal: true, address: "127.0.0.1" }],
      bridge0: [{ family: "IPv4", internal: false, address: "169.254.1.2" }],
      utun3: [{ family: "IPv4", internal: false, address: "10.8.0.2" }],
      en0: [{ family: "IPv4", internal: false, address: "192.168.3.85" }],
    };
    expect(lanIp(ifaces)).toBe("192.168.3.85");
    expect(lanIp({})).toBe("127.0.0.1");
  });
  it("newestMatching picks the newest APK for a glob", () => {
    const d = tmp();
    fs.writeFileSync(path.join(d, "tenanta-staging-apk26.apk"), "");
    fs.writeFileSync(path.join(d, "tenanta-staging-apk27.apk"), "");
    fs.writeFileSync(path.join(d, "tenantb-24.apk"), "");
    fs.utimesSync(path.join(d, "tenanta-staging-apk26.apk"), new Date(2026, 1, 1), new Date(2026, 1, 1));
    expect(path.basename(newestMatching(d, "tenanta-staging*.apk"))).toBe("tenanta-staging-apk27.apk");
    expect(newestMatching(d, "demomobile*.apk")).toBeNull();
    expect(newestMatching(path.join(d, "missing"), "*.apk")).toBeNull();
  });
});
