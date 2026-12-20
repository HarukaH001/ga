// Playwright config for ga-hangar. One scratch Go server (tests/e2e/run-server.sh) backs the whole
// run: fresh HOME state, the fixture match-history DB, fake provider keys — nothing real is touched.
// Two projects: desktop and a 390×844 phone (the layout-regression specs run on both; the phone one
// is where the overflow rules bite).
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false, // one shared server, shared fixture DB — keep the run serial
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:8111",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "bash tests/e2e/run-server.sh",
    url: "http://127.0.0.1:8111/healthz",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } },
    { name: "mobile", use: { ...devices["Pixel 7"] } }, // 412×915, touch, DPR 2.625
  ],
});
