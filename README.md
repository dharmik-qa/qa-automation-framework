# QA automation framework

Web, API and mobile test automation.

```
suites/       web and API tests (Playwright)
tools/mobile/ iPhone and Android drivers, with sample tests
tools/ios/    WebDriverAgent, the open-source iPhone driver
bin/          the mobile command
config/       phones and apps
testcases/    test case lists
demo-app/     a small local app the sample tests run against
docs/         WEB.md and MOBILE.md
test/         the framework's own tests
```

## Start
You need Node.js 20 or newer. The sample web tests need no accounts.

```bash
npm run setup             # once
npm run test:web          # web and API tests
npm run test:smoke        # quick check
npm run test:regression   # regression tests
npm run report            # all tests plus an HTML report in data/release/
```

## Mobile
```bash
npm run mobile -- doctor
npm run test:android      # sample test on a running Android device or emulator
npm run test:ios          # sample test on an iPhone
```
Setup: `docs/MOBILE.md`.

## Use it for your own product
1. Set your test addresses in `suites/lib/products.ts`, and remove the `webServer` block in `suites/playwright.config.ts`.
2. Sign in once per role: `npm run login -- <product> <role>`.
3. Replace the sample tests in `suites/` and the lists in `testcases/`.
4. Put your phones and apps in `config/mobile.yaml`.
