import {requireQualifiedPhaseConfig} from '../../tooling/scripts/lib/ue-c01-private-run.cjs'
import { defineConfig, devices } from '@playwright/test'

/** Owned canonical accessibility cohort. The spec checks current person/mandate
 * fixtures in both languages and both widths, then every dashboard page a role reaches by clicking. */
process.env.PLAYWRIGHT_TEST_AUTH = 'false'
const qualifiedPrivacy=requireQualifiedPhaseConfig('playwright.accessibility.config.ts')
export default defineConfig({
  build: { external: ['**/e2e/helpers/qualified-private-reporter.mjs','**/tooling/scripts/lib/ue-c01-private-run.mjs','**/tooling/scripts/lib/ue-runtime-canonical-auth.mjs'] },
  testDir: 'e2e/accessibility', testMatch: ['accessibility-journeys.spec.ts', 'accessibility-pages.spec.ts'],
  fullyParallel: false, workers: 1, retries: 0, forbidOnly: !!process.env.CI,
  timeout: 120_000, expect: { timeout: 20_000 },
  projects: [{ name: 'canonical-chromium', use: { ...devices['Desktop Chrome'] } }],
  reporter:qualifiedPrivacy.reporter,outputDir:qualifiedPrivacy.outputDir,
  use:{baseURL:process.env.PLAYWRIGHT_BASE_URL??'http://127.0.0.1:3002',trace:'off',screenshot:'off',video:'off',navigationTimeout:90000,actionTimeout:30000},
})
