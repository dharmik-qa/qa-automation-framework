// Sample iPhone test: opens Settings and checks that General shows. Run `npm run mobile -- up ios` first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const mobile = (...args) => {
  const r = spawnSync("node", ["bin/mobile.mjs", ...args], { encoding: "utf8" });
  return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
};

test("Settings opens and shows General", () => {
  mobile("ios", "terminate", "com.apple.Preferences");
  assert.equal(mobile("open", "ios", "settings").code, 0, "Settings opens");
  assert.match(mobile("ios", "tree", "General").out, /General/);
});
