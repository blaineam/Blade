// End-to-end tests of the built site in Chromium, Firefox and WebKit (the engine of Safari).
//   npm run build && npx playwright test                      all three (CI does this, one job per engine)
//   npx playwright test --project=chromium                    one engine
// Locally, Chromium uses the Chrome you have installed; elsewhere Playwright's own browsers are used
// (`npx playwright install firefox webkit`).
import { defineConfig, devices } from '@playwright/test';

const ci = !!process.env.CI;
const url = 'http://localhost:4188/tools/blade/';

export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: true,
  workers: ci ? 2 : undefined,
  retries: ci ? 1 : 0,
  reporter: ci ? [['github'], ['list']] : 'list',
  use: { baseURL: url, trace: 'retain-on-failure', acceptDownloads: true },
  webServer: { command: 'node build/serve.mjs', url, reuseExistingServer: !ci, timeout: 30_000 },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], ...(ci ? {} : { channel: 'chrome' }) } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
