import { defineConfig, devices } from "@playwright/test";
import os from "node:os";
import path from "node:path";

// Independent, disposable agencies. Never touches data/agencies/058, local dev
// snapshots, Render production, or confidential HM/106J reference files.
process.env.PLAYWRIGHT_SYNTHETIC_API_PORT = "4388";
process.env.PLAYWRIGHT_SYNTHETIC_WEB_PORT = "5388";
const dataDir = path.join(os.tmpdir(), `stef-v2-synthetic-${process.pid}`);
const agencies = ["058", "059", "060", "01K", "P01", "P02", "P03", "P04"].map(code => ({
  code, name: `Agence synthétique ${code}`, accessCode: `CI-ONLY-${code}`, canImport: true,
}));
export default defineConfig({
  testDir: "./tests",
  testMatch: /.*\.spec\.ts/,
  timeout: 60_000,
  expect: { timeout: 12_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["line"], ["html", { outputFolder: "artifacts/p1-playwright-report", open: "never" }]],
  use: { baseURL: "http://127.0.0.1:5388", trace: "retain-on-failure",
    screenshot: "only-on-failure", video: "retain-on-failure", acceptDownloads: true },
  projects: [
    { name: "desktop", testIgnore: /responsive\.spec\.ts/, use: { ...devices["Desktop Chrome"], viewport: { width: 1536, height: 864 } } },
    { name: "tablet", testIgnore: /responsive\.spec\.ts/, use: { ...devices["Desktop Chrome"], viewport: { width: 1024, height: 768 } } },
    { name: "mobile", testIgnore: /responsive\.spec\.ts/, use: { ...devices["Desktop Chrome"], viewport: { width: 390, height: 844 } } },
    {name:"responsive", testMatch:/responsive\.spec\.ts/, use:{...devices["Desktop Chrome"],viewport:{width:1366,height:768},reducedMotion:"reduce"}},
  ],
  webServer: {
    command: "pnpm dev",
    url: "http://127.0.0.1:5388",
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      PORT: "4388", VITE_PORT: "5388", STEF_BIND_HOST: "127.0.0.1",
      STEF_DATA_DIR: dataDir, NODE_ENV: "test",
      STEF_AGENCIES_JSON: JSON.stringify(agencies),
    },
  },
});
