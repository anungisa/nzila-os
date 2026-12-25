import {requireQualifiedPhaseConfig} from '../../tooling/scripts/lib/ue-c01-private-run.cjs'
/** Deliberately separate from default-off runtime discovery. Does not start a
 * server, mutate environment flags, provision a database or activate a scheduler.
 */
import {defineConfig,devices} from '@playwright/test'
import {requireViewportProfile} from './e2e/proof-recovery-enabled/viewport-profile'
const profile=requireViewportProfile(process.env.UE_PROOF_RECOVERY_VIEWPORT_PROFILE)
// Existing experience matrix desktop and existing runtime tablet/mobile targets.
const profiles={desktop:{...devices['Desktop Chrome'],viewport:{width:1440,height:1000}},
 tablet:{...devices['iPad (gen 7)'],browserName:'chromium' as const},mobile:{...devices['Pixel 7']}}
const qualifiedPrivacy=requireQualifiedPhaseConfig('playwright.proof-recovery-enabled.config.ts')
export default defineConfig({
 build:{external:['**/e2e/helpers/qualified-private-reporter.mjs','**/tooling/scripts/lib/ue-c01-private-run.mjs','**/tooling/scripts/lib/ue-runtime-canonical-auth.mjs','**/tooling/scripts/lib/ue-disposable-container-ownership.mjs']},
 testDir:'e2e/proof-recovery-enabled',testMatch:'authorized-recovery.spec.ts',fullyParallel:false,workers:1,retries:0,
 forbidOnly:!!process.env.CI,timeout:180000,expect:{timeout:20000},
 projects:[{name:`enabled-${profile}`,use:profiles[profile]}],
  reporter:qualifiedPrivacy.reporter,outputDir:qualifiedPrivacy.outputDir,
  use:{baseURL:process.env.PLAYWRIGHT_BASE_URL??'http://127.0.0.1:3002',trace:'off',screenshot:'off',video:'off',navigationTimeout:90000,actionTimeout:30000},
})
