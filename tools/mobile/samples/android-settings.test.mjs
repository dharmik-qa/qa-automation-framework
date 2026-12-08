// Sample Android test: opens Settings and checks that the list shows. Copy it for your own app.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const mobile = (...args) => {
  const r = spawnSync("node", ["bin/mobile.mjs", ...args], { encoding: "utf8" });
  return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
};

test("Settings opens and shows its list", () => {
  mobile("android", "stop", "com.android.settings");
  assert.equal(mobile("open", "android", "settings").code, 0, "Settings opens");
  const seen = mobile("android", "wait", "Network", "20");
  assert.equal(seen.code, 0, seen.out);
});
