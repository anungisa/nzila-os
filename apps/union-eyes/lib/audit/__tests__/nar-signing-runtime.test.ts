import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { instrumentContentHash } from '@/lib/authority/store/governance-instruments'
import type { NarSigningIdentityLifecycle } from '../nar-signing-identity-contract'
import { reconcileNarSigningMaterial, resolveGovernedNarHistoricalCredential, resolveGovernedNarSigningCredential } from '../nar-signing-runtime'
const { execute, credential, active } = vi.hoisted(() => ({execute:vi.fn(),credential:vi.fn(),active:vi.fn()}))
vi.mock('@/lib/db/system-transaction-scope',()=>({withSystemContext:(operation:(tx:unknown)=>unknown)=>operation({execute})}))
vi.mock('@/db/system-context-storage',()=>({getActiveSystemDb:active}))
vi.mock('@nzila/nar',()=>({resolveNarExactCredential:credential}))
const org=randomUUID(),identityId=randomUUID(),secret='synthetic-test-key-material-32-bytes'
const evidence={reference:'private:synthetic-evidence',sha256:'a'.repeat(64)}
const identity={provider:'azure_key_vault_secret' as const,vaultOrigin:'https://vector-vault.vault.azure.net',secretName:'nar-signing-secret' as const,providerVersion:'b'.repeat(32),keyId:'b'.repeat(32)}
function material(current=true) {
 const versions:{id:string;content:NarSigningIdentityLifecycle;contentSha256:string;authoredBy:string;approvedBy:string;approvedAt:string;approvalValid:true}[]=[]
 for(const [index,state] of (['enrolled','qualified','activation_approved'] as const).entries()){
  const previous=versions.at(-1)
  const content:NarSigningIdentityLifecycle={schema:'ue.nar-signing-identity.v1',organizationId:org,identityId,domain:'union-eyes-decision-proof',
   identity:{...identity,signatureAlgorithm:'hmac-sha256'},identitySha256:instrumentContentHash({...identity,signatureAlgorithm:'hmac-sha256'}),state,sequence:index+1,
   predecessor:previous?{versionId:previous.id,contentSha256:previous.contentSha256}:null,reason:'Synthetic exact credential identity',governingInstrument:evidence,
   qualification:state==='enrolled'?null:{providerIdentity:evidence,historicalVerification:evidence,rollback:evidence},
   activationWindow:state==='activation_approved'?{notBefore:'2026-12-16T00:00:00.000Z',expiresAt:'2026-12-16T01:00:00.000Z'}:null}
  versions.push({id:randomUUID(),content,contentSha256:instrumentContentHash(content),authoredBy:'independent-author',approvedBy:'independent-reviewer',approvedAt:'2026-12-16T00:00:00.000Z',approvalValid:true})
 }
 return {organizationId:org,versionId:versions.at(-1)!.id,contentSha256:versions.at(-1)!.contentSha256,executionCurrent:current,versions}
}
beforeEach(()=>{vi.resetAllMocks();vi.stubEnv('UE_NAR_V2_SIGNING_ENABLED','false');active.mockReturnValue(undefined);credential.mockResolvedValue({identity,secret,providerConfirmed:true})})
afterEach(()=>vi.unstubAllEnvs())
it('keeps new signing default off before reading governance or provider material',async()=>{
 await expect(resolveGovernedNarSigningCredential(org)).rejects.toThrow('NAR_SIGNING_V2_NOT_ENABLED')
 expect(execute).not.toHaveBeenCalled();expect(credential).not.toHaveBeenCalled()
})
it('uses the exact retained identity and double-checks current governance around the provider call',async()=>{
 vi.stubEnv('UE_NAR_V2_SIGNING_ENABLED','true');const snapshot=material();execute.mockResolvedValue([{material:snapshot}])
 await expect(resolveGovernedNarSigningCredential(org)).resolves.toMatchObject({identity,secret,governanceVersionId:snapshot.versionId,governanceContentSha256:snapshot.contentSha256})
 expect(credential).toHaveBeenCalledExactlyOnceWith(identity);expect(execute).toHaveBeenCalledTimes(2)
})
it('refuses a governance change during credential resolution rather than signing a stale identity',async()=>{
 vi.stubEnv('UE_NAR_V2_SIGNING_ENABLED','true');execute.mockResolvedValueOnce([{material:material()}]).mockResolvedValueOnce([{material:material()}])
 await expect(resolveGovernedNarSigningCredential(org)).rejects.toThrow('NAR_SIGNING_GOVERNANCE_CHANGED')
})
it('retained historical verification works with signing disabled, never authorizes new signing, and refuses a tuple substitution',async()=>{
 const snapshot=material(false);execute.mockResolvedValue([{material:snapshot}])
 await expect(resolveGovernedNarHistoricalCredential(org,identity,snapshot.versionId)).resolves.toMatchObject({identity,signingAuthorized:false,governanceVersionId:snapshot.versionId})
 await expect(resolveGovernedNarHistoricalCredential(org,{...identity,providerVersion:'c'.repeat(32),keyId:'c'.repeat(32)},snapshot.versionId)).rejects.toThrow('NAR_HISTORICAL_SIGNING_IDENTITY_MISMATCH')
 expect(credential).toHaveBeenCalledTimes(1)
})
it.each(['digest','predecessor','rebind','self-approval']as const)('refuses retained %s corruption before any credential call',field=>{
 const snapshot=material(),last=snapshot.versions.at(-1)!
 if(field==='digest')last.contentSha256='c'.repeat(64)
 if(field==='predecessor')last.content.predecessor!.versionId=randomUUID()
 if(field==='rebind')last.content.identity.vaultOrigin='https://other-vault.vault.azure.net'
 if(field==='self-approval')last.approvedBy=last.authoredBy
 if(field==='predecessor'||field==='rebind'){last.contentSha256=instrumentContentHash(last.content);snapshot.contentSha256=last.contentSha256}
 expect(()=>reconcileNarSigningMaterial(snapshot,org,true)).toThrow()
 expect(credential).not.toHaveBeenCalled()
})
it('refuses provider I/O while an ambient system transaction holds database locks',async()=>{
 vi.stubEnv('UE_NAR_V2_SIGNING_ENABLED','true');active.mockReturnValue({synthetic:true})
 await expect(resolveGovernedNarSigningCredential(org)).rejects.toThrow('NAR_SIGNING_PROVIDER_IO_REQUIRES_SEPARATE_TRANSACTION')
 await expect(resolveGovernedNarHistoricalCredential(org,identity,randomUUID())).rejects.toThrow('NAR_SIGNING_PROVIDER_IO_REQUIRES_SEPARATE_TRANSACTION')
 expect(execute).not.toHaveBeenCalled();expect(credential).not.toHaveBeenCalled()
})

it('refuses a historical source response for a different retained version',async()=>{
 execute.mockResolvedValue([{material:material(false)}])
 await expect(resolveGovernedNarHistoricalCredential(org,identity,randomUUID())).rejects.toThrow('NAR_SIGNING_GOVERNANCE_BINDING_INVALID')
 expect(credential).not.toHaveBeenCalled()
})
it('does not treat adopted enrollment or qualification as past signing authority',()=>{
 const snapshot=material(false);snapshot.versions.pop();snapshot.versionId=snapshot.versions.at(-1)!.id;snapshot.contentSha256=snapshot.versions.at(-1)!.contentSha256
 expect(()=>reconcileNarSigningMaterial(snapshot,org,false)).toThrow('NAR_SIGNING_GOVERNANCE_BINDING_INVALID')
})
