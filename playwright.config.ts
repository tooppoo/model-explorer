import { defineConfig, devices } from "@playwright/test";

const PREVIEW = 4173;
const DEV = 5174;
const browser = { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } };

export default defineConfig({
  testDir: "tests/e2e",
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { trace: "retain-on-failure" },
  projects: [
    // Production build, as deployed.
    { name: "build", testIgnore: /dev-diagnostics/, use: { ...browser, baseURL: `http://127.0.0.1:${PREVIEW}` } },
    // Dev server, where Solid prints its diagnostics.
    { name: "dev", testMatch: /dev-diagnostics/, use: { ...browser, baseURL: `http://127.0.0.1:${DEV}` } },
  ],
  webServer: [
    {
      command: `npm run build && npx vite preview --host 127.0.0.1 --port ${PREVIEW} --strictPort`,
      url: `http://127.0.0.1:${PREVIEW}/`,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `npx vite --host 127.0.0.1 --port ${DEV} --strictPort`,
      url: `http://127.0.0.1:${DEV}/`,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
