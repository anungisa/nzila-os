/** Deliberately separate from default-off runtime discovery. Does not start a
 * server, mutate environment flags, provision a database or activate a scheduler.
 */
import {defineConfig,devices} from '@playwright/test'
import {requireViewportProfile} from './e2e/proof-recovery-enabled/viewport-profile'
const profile=requireViewportProfile(process.env.UE_PROOF_RECOVERY_VIEWPORT_PROFILE)
// Existing experience matrix desktop and existing runtime tablet/mobile targets.
const profiles={desktop:{...devices['Desktop Chrome'],viewport:{width:1440,height:1000}},
 tablet:{...devices['iPad (gen 7)'],browserName:'chromium' as const},mobile:{...devices['Pixel 7']}}
export default defineConfig({
 build:{external:['**/tooling/scripts/lib/ue-runtime-canonical-auth.mjs','**/tooling/scripts/lib/ue-disposable-container-ownership.mjs']},
 testDir:'e2e/proof-recovery-enabled',testMatch:'authorized-recovery.spec.ts',fullyParallel:false,workers:1,retries:0,
 forbidOnly:!!process.env.CI,timeout:180000,expect:{timeout:20000},
 reporter:[['list'],['json',{outputFile:process.env.UE_PROOF_RECOVERY_SERVED_REPORT??`test-results/proof-recovery-enabled-${profile}.json`}]],
 outputDir:process.env.UE_PROOF_RECOVERY_SERVED_ARTIFACTS??`test-results/proof-recovery-enabled-${profile}`,
 use:{baseURL:process.env.PLAYWRIGHT_BASE_URL??'http://127.0.0.1:3002',trace:'retain-on-failure',screenshot:'on',video:'off',navigationTimeout:90000,actionTimeout:30000},
 projects:[{name:`enabled-${profile}`,use:profiles[profile]}],
})
