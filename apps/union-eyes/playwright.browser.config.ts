import {requireQualifiedPhaseConfig} from '../../tooling/scripts/lib/ue-c01-private-run.cjs'
import { defineConfig, devices } from '@playwright/test'

/**
 * Real-browser journeys against the owned production-build runtime (tooling/scripts/ue-runtime-up.mjs up --prod).
 * Desktop Chromium, a mobile Chromium viewport and mobile WebKit, each in English and French (the spec loops over both).
 */
process.env.PLAYWRIGHT_TEST_AUTH ??= 'false'

const qualifiedPrivacy=requireQualifiedPhaseConfig('playwright.browser.config.ts')
export default defineConfig({
  // Keep source-owned native ESM helpers out of Playwright's CJS transform.
  build: { external: ['**/e2e/helpers/qualified-private-reporter.mjs','**/tooling/scripts/lib/ue-c01-private-run.mjs','**/tooling/scripts/lib/ue-runtime-canonical-auth.mjs'] },
  testDir: 'e2e/runtime-browser',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'] } },
    { name: 'mobile-webkit', use: { ...devices['iPhone 14'] } },
  ],
  reporter:qualifiedPrivacy.reporter,outputDir:qualifiedPrivacy.outputDir,
  use:{baseURL:process.env.PLAYWRIGHT_BASE_URL??'http://127.0.0.1:3002',trace:'off',screenshot:'off',video:'off',navigationTimeout:90000,actionTimeout:30000},
})
