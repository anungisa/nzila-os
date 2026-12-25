import {requireQualifiedPhaseConfig} from '../../tooling/scripts/lib/ue-c01-private-run.cjs'
/** Explicit provider qualification only; default browser suites never select
 * this directory. Starts no server and activates no provider or feature flag. */
import {defineConfig,devices} from '@playwright/test'
import assert from 'node:assert/strict'
import {lstatSync,mkdirSync,realpathSync} from 'node:fs'
import path from 'node:path'
process.env.PLAYWRIGHT_TEST_AUTH??='false'
const state=process.env.UE_RUNTIME_STATE_DIR
if(process.env.UE_MESSAGE_CLASS_C01_ENABLED==='1'){
 assert.ok(state&&path.isAbsolute(state)&&realpathSync(state)===state,'EXPLICIT_PRIVATE_OWNED_STATE_REQUIRED')
 assert.ok(lstatSync(state).isDirectory()&&!(lstatSync(state).mode&0o077),'PRIVATE_OWNED_STATE_REQUIRED')
}
const evidence=state?path.join(state,'evidence','message-class-c01'):path.resolve('test-results','message-class-c01')
if(state)mkdirSync(evidence,{recursive:true,mode:0o700})
const qualifiedPrivacy=requireQualifiedPhaseConfig('playwright.message-class-c01.config.ts')
export default defineConfig({
 build:{external:['**/e2e/helpers/qualified-private-reporter.mjs','**/tooling/scripts/lib/ue-c01-private-run.mjs','**/tooling/scripts/lib/ue-runtime-canonical-auth.mjs','**/tooling/scripts/lib/ue-served-runtime-admission.mjs']},
 testDir:'e2e/message-class-c01',testMatch:'qualified-invitation.spec.ts',fullyParallel:false,workers:1,retries:0,repeatEach:1,
 forbidOnly:!!process.env.CI,timeout:300000,expect:{timeout:20000},
 // URLs and page state carry invitation credentials. Only explicit redacted
 // evidence is retained; no trace, screenshot or video captures that bearer.
 projects:[{name:'qualified-invitation-chromium',use:{...devices['Desktop Chrome']}}],
  reporter:qualifiedPrivacy.reporter,outputDir:qualifiedPrivacy.outputDir,
  use:{baseURL:process.env.PLAYWRIGHT_BASE_URL??'http://127.0.0.1:3002',trace:'off',screenshot:'off',video:'off',navigationTimeout:90000,actionTimeout:30000},
})
