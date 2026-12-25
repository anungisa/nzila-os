/** Separate12-cell supplement; leaves the frozen24 phases/372 population intact.
 * The private runner owns execution/source binding and encrypted receipt custody. */
import {defineConfig} from '@playwright/test'
import {requireQualifiedPhaseConfig} from '../../tooling/scripts/lib/ue-c01-private-run.cjs'
process.env.PLAYWRIGHT_TEST_AUTH??='false'
const privacy=requireQualifiedPhaseConfig('playwright.frozen-demo-rehearsal.config.ts')
export default defineConfig({
 build:{external:['**/e2e/helpers/qualified-private-reporter.mjs','**/tooling/scripts/lib/ue-c01-private-run.mjs','**/tooling/scripts/lib/ue-runtime-canonical-auth.mjs']},
 testDir:'e2e/frozen-demo-rehearsal',testMatch:'qualified-joins.spec.ts',fullyParallel:false,workers:1,retries:0,repeatEach:1,
 forbidOnly:true,timeout:360000,expect:{timeout:20000},
 projects:[{name:'desktop',use:{browserName:'chromium',viewport:{width:1440,height:900}}},{name:'mobile',use:{browserName:'chromium',viewport:{width:390,height:844},isMobile:true,hasTouch:true}}],
 reporter:privacy.reporter,outputDir:privacy.outputDir,
 use:{baseURL:process.env.PLAYWRIGHT_BASE_URL??'http://127.0.0.1:3002',trace:'off',screenshot:'off',video:'off',navigationTimeout:90000,actionTimeout:30000},
})
