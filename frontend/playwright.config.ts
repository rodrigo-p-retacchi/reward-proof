import { defineConfig, devices } from "@playwright/test";

const preprod = process.env.E2E_PREPROD === "1";

export default defineConfig({
  testDir: "./e2e",
  testIgnore: preprod ? [] : ["**/preprod/**"],
  timeout: preprod ? 10 * 60_000 : 30_000,
  retries: 0,
  expect: { timeout: 15_000 },
  workers: preprod ? 1 : undefined,
  reporter: [["list"]],
  outputDir: "e2e-results",
  use: {
    baseURL: "http://localhost:5181",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: {
    command: "npx vite --port 5181 --strictPort",
    url: "http://localhost:5181",
    reuseExistingServer: !process.env.CI,
    env: preprod ? {} : { VITE_MOCK_CHAIN: "1" },
    timeout: 120_000,
  },
});
