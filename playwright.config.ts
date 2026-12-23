import { defineConfig, devices } from "@playwright/test";

const PREVIEW = 4173;
const DEV = 5174;
const PREVIEW_JA = 4175;
const browser = { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } };

export default defineConfig({
  testDir: "tests/e2e",
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { trace: "retain-on-failure" },
  projects: [
    // Production build, as deployed.
    { name: "build", testIgnore: /dev-diagnostics|locale-ja/, use: { ...browser, baseURL: `http://127.0.0.1:${PREVIEW}` } },
    // Japanese build (VITE_LOCALE=ja).
    { name: "ja", testMatch: /locale-ja/, use: { ...browser, baseURL: `http://127.0.0.1:${PREVIEW_JA}` } },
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
      command: `npx vite build --outDir dist-ja && npx vite preview --outDir dist-ja --host 127.0.0.1 --port ${PREVIEW_JA} --strictPort --bypass-lock`,
      env: { VITE_LOCALE: "ja" },
      url: `http://127.0.0.1:${PREVIEW_JA}/`,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `npx vite --host 127.0.0.1 --port ${DEV} --strictPort`,
      url: `http://127.0.0.1:${DEV}/`,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
