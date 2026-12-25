import {requireQualifiedPhaseConfig} from '../../tooling/scripts/lib/ue-c01-private-run.cjs'
import { defineConfig, devices } from '@playwright/test'

/**
 * Runtime convergence acceptance: the real Next.js application over HTTP, backed by native PostgreSQL.
 *
 * No web server is started here. Start the stack first (tooling/scripts/ue-runtime-up.mjs, or see
 * docs/union-eyes/convergence/RUNTIME-ACCEPTANCE.md); PLAYWRIGHT_BASE_URL selects the target.
 *
 * Projects run every acceptance spec at desktop, tablet and mobile sizes.
 */
process.env.PLAYWRIGHT_TEST_AUTH ??= 'false'

const qualifiedPrivacy=requireQualifiedPhaseConfig('playwright.runtime.config.ts')
export default defineConfig({
  // This source-owned .mjs is already native ESM; preserve its module format.
  build: { external: ['**/e2e/helpers/qualified-private-reporter.mjs','**/tooling/scripts/lib/ue-c01-private-run.mjs','**/tooling/scripts/lib/ue-runtime-canonical-auth.mjs'] },
  // Keep generated .next/standalone copies out of discovery: duplicate tests can run
  // against the same disposable state and invalidate restart-persistence evidence.
  testDir: 'e2e/runtime',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'tablet', use: { ...devices['iPad (gen 7)'], browserName: 'chromium' } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  reporter:qualifiedPrivacy.reporter,outputDir:qualifiedPrivacy.outputDir,
  use:{baseURL:process.env.PLAYWRIGHT_BASE_URL??'http://127.0.0.1:3002',trace:'off',screenshot:'off',video:'off',navigationTimeout:90000,actionTimeout:30000},
})
