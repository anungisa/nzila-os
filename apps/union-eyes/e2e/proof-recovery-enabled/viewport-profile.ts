import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {statSync,writeFileSync} from 'node:fs'
import path from 'node:path'

export const VIEWPORT_PROFILES=['desktop','tablet','mobile']as const
export type ViewportProfile=(typeof VIEWPORT_PROFILES)[number]
export function requireViewportProfile(value:unknown):ViewportProfile{
 switch(value){case'desktop':case'tablet':case'mobile':return value
  default:throw Error('UE_PROOF_RECOVERY_VIEWPORT_PROFILE must explicitly select exactly one of desktop, tablet or mobile')}
}
/** One immutable claim for the whole owned clone, independent of selected
 * profile. Never overwrite/remove this marker or reset its recovery namespace.
 */
export function claimFreshProfileNamespace(input:{stateDirectory:string;viewportProfile:ViewportProfile;containerId:string;databaseFingerprint:string;manifestSha256:string}){
 requireViewportProfile(input.viewportProfile)
 assert.ok(path.isAbsolute(input.stateDirectory));assert.equal(statSync(input.stateDirectory).mode&0o077,0,'PRIVATE_EXISTING_RUNTIME_STATE_REQUIRED')
 for(const value of [input.containerId,input.databaseFingerprint,input.manifestSha256])assert.match(value,/^[a-f0-9]{64}$/)
 const key=createHash('sha256').update(`${input.containerId}:${input.databaseFingerprint}`).digest('hex')
 const file=path.join(input.stateDirectory,`proof-recovery-enabled-consumed-${key}.json`)
 writeFileSync(file,JSON.stringify({schema:'ue.proof-recovery-profile-consumption.v1',...input,
  executionStatus:'STARTED_NOT_A_PASS_RECEIPT',claimedAt:new Date().toISOString()},null,2)+'\n',{mode:0o600,flag:'wx'})
 assert.equal(statSync(file).mode&0o077,0)
 return file
}
