import { defineConfig, devices } from '@playwright/test'

/** Owned canonical accessibility cohort. The spec checks current person/mandate
 * fixtures in both languages and both widths; no server or fixture is created. */
process.env.PLAYWRIGHT_TEST_AUTH = 'false'
export default defineConfig({
  build: { external: ['**/tooling/scripts/lib/ue-runtime-canonical-auth.mjs'] },
  testDir: 'e2e/accessibility', testMatch: 'accessibility-journeys.spec.ts',
  fullyParallel: false, workers: 1, retries: 0, forbidOnly: !!process.env.CI,
  timeout: 120_000, expect: { timeout: 20_000 },
  reporter: [['list'], ['json', { outputFile: process.env.UE_RUNTIME_REPORT ?? 'test-results/accessibility-canonical.json' }]],
  outputDir: process.env.UE_RUNTIME_ARTIFACTS ?? 'test-results/accessibility-canonical',
  use: { baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3002', trace: 'retain-on-failure', screenshot: 'on', video: 'off' },
  projects: [{ name: 'canonical-chromium', use: { ...devices['Desktop Chrome'] } }],
})
