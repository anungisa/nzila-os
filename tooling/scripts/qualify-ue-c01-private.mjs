/** Fixed C01 entrypoint delegates to the same private qualified phase boundary. */
import assert from 'node:assert/strict'
import {runPrivateQualifiedPhase} from './lib/ue-c01-private-run.mjs'
try{
 assert.equal(process.argv.length,2);assert.equal(process.env.UE_MESSAGE_CLASS_C01_ENABLED,'1')
 const result=await runPrivateQualifiedPhase({state:process.env.UE_RUNTIME_STATE_DIR,candidate:process.env.GITHUB_SHA,phaseId:'message-class-c01'})
 process.stdout.write(result.valid?'C01_PRIVATE_EXECUTION_PASSED\n':'C01_PRIVATE_EXECUTION_FAILED_DIAGNOSTICS_RETAINED\n');process.exitCode=result.valid?0:1
}catch{process.stderr.write('C01_PRIVATE_EXECUTION_REFUSED\n');process.exitCode=1}
