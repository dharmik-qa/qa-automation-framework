# Web and API tests

Playwright tests live in `suites/`. Each test is named by its id in `testcases/`.

| Path | What |
|---|---|
| `suites/playwright.config.ts` | Browsers, retries, reports |
| `suites/lib/products.ts` | Addresses under test and saved sign-ins |
| `suites/lib/fixtures.ts` | `session(role)`, `publicPage()`, health checks, the safety guard |
| `suites/demoweb`, `suites/demoapi` | Sample tests |
| `suites/scripts/login.ts` | Saves a sign-in for a role |
| `suites/scripts/release.ts` | Runs everything and writes a report |

**Safety:** tests refuse to start on an address that isn't a test environment, production requests are blocked, and nothing is written unless `QA_ALLOW_WRITES=1` is set.

**Add a test:** add the case to `testcases/`, then write `test("<ID> <title>", ...)` in `suites/<product>/`, tagged `@smoke`, `@regression`, `@isolation` or `@responsive`.
