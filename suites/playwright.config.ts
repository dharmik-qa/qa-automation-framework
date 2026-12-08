import { defineConfig } from "@playwright/test";

const out = process.env.QA_RELEASE_OUT ?? "data/_suites/last";

export default defineConfig({
  testDir: ".",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  retries: 1, // a pass on retry is reported as FLAKY, never as passed
  workers: 2,
  fullyParallel: false,
  outputDir: `../${out}/artifacts`,
  reporter: [
    ["list"],
    ["json", { outputFile: `../${out}/results.json` }],
    ["html", { outputFolder: `../${out}/html`, open: "never" }],
  ],
  // The local demo app. Remove this block once the suites point at your own test environment.
  webServer: {
    command: "node ../demo-app/server.mjs",
    url: `http://127.0.0.1:${process.env.DEMO_PORT ?? 4173}/api/health`,
    reuseExistingServer: true,
  },
  use: {
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
  },
  projects: [
    // main suites
    { name: "demoweb", testDir: "./demoweb", testIgnore: "**/regression/**", use: { product: "demoweb" } as never },
    { name: "demoapi", testDir: "./demoapi", testIgnore: "**/regression/**", use: { product: "demoapi" } as never },
    // regression tests: npm run test:regression. Always traced.
    { name: "demoweb-regression", testDir: "./demoweb/regression", use: { product: "demoweb", trace: "on", screenshot: "on" } as never },
  ],
});
