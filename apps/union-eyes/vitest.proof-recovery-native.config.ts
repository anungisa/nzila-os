/** Exact opt-in manifest. No PGlite fallback and no operator-tested mutation path. */
import path from 'node:path'
import {tmpdir} from 'node:os'
import {defineConfig} from 'vitest/config'
import {sharedResolve,sharedSetupFiles} from './vitest.shared'
if(process.env.UE_PROOF_RECOVERY_NATIVE!=='1')throw Error('UE_PROOF_RECOVERY_NATIVE=1 required for owned native recovery qualification')
export default defineConfig({root:path.resolve(__dirname),resolve:sharedResolve,
 cacheDir:path.join(tmpdir(),'ue-proof-recovery-native-'+process.pid),
 test:{name:'union-eyes-proof-recovery-native',setupFiles:sharedSetupFiles,
 include:['lib/audit/__tests__/decision-proof-recovery.native.test.ts'],
 exclude:['**/node_modules/**','**/.git/**','**/.next/**'],
 testTimeout:180000,hookTimeout:180000,fileParallelism:false,maxWorkers:1},
})
