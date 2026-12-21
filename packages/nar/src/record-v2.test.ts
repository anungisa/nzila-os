import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DecisionRecord } from '@nzila/decision-core'
import { createNarV2RecordEnvelope, verifyNarV2RecordEnvelope } from './record-v2'
import { resolveNarExactCredential } from './secret'
const { getSecret }=vi.hoisted(()=>({getSecret:vi.fn()}))
vi.mock('@nzila/os-core/secrets',()=>({getSecret}))
const secret='0123456789abcdef'.repeat(2)
const identity={provider:'azure_key_vault_secret' as const,vaultOrigin:'https://vector-vault.vault.azure.net',secretName:'nar-signing-secret' as const,providerVersion:'a'.repeat(32),keyId:'a'.repeat(32)}
const binding={governanceVersionId:randomUUID(),governanceContentSha256:'d'.repeat(64)}
const decision=():DecisionRecord=>({id:randomUUID(),organizationId:randomUUID(),domain:'platform',resourceType:'case',resourceId:randomUUID(),actor:{id:'synthetic-actor',type:'user'},input:{synthetic:true},policy:{id:'synthetic',version:'1',domain:'platform'},outcome:{status:'approved'},createdAt:'2026-12-16T12:00:00.000Z'})
const make=()=>createNarV2RecordEnvelope({decision:decision(),decisionType:'synthetic.test',actionType:'test',isGenesis:true,createdAt:'2026-12-16T12:00:00.000Z'},identity,secret,binding)
beforeEach(()=>{vi.resetAllMocks();vi.stubEnv('NODE_ENV','production');vi.stubEnv('KEY_VAULT_URI',identity.vaultOrigin);vi.stubEnv('NAR_SIGNING_SECRET','ignored-environment-value')})
afterEach(()=>vi.unstubAllEnvs())
it('verifies the actual record, exact provider identity and signed governance tuple without resolving a credential',async()=>{
 const envelope=await make();expect(await verifyNarV2RecordEnvelope(envelope,identity,secret)).toMatchObject({valid:true,identityBinding:'transcript_bound',sourceActivated:false})
 expect(getSecret).not.toHaveBeenCalled()
})
it.each(['governanceVersionId','governanceContentSha256','governanceSignature']as const)('rejects %s substitution under the same provider material',async field=>{
 const envelope=await make();envelope[field]=field==='governanceVersionId'?randomUUID():'e'.repeat(64)
 expect(await verifyNarV2RecordEnvelope(envelope,identity,secret)).toMatchObject({valid:false})
})
it.each(['payload','predecessor','timestamp','signature']as const)('refuses a substituted record %s rather than trusting its V2 label',async field=>{
 const e=await make()
 if(field==='payload')e.record.payload.input={forged:true}
 if(field==='predecessor')e.record.seal.previousHash='b'.repeat(64)
 if(field==='timestamp')e.record.seal.signedAt='2026-12-16T13:00:00.000Z'
 if(field==='signature')e.record.seal.signature='b'.repeat(64)
 expect(await verifyNarV2RecordEnvelope(e,identity,secret)).toMatchObject({valid:false})
})
it('reads the exact uncached provider version on every call and refuses an alias/configuration mismatch',async()=>{
 getSecret.mockResolvedValue({value:secret,version:identity.providerVersion})
 await expect(resolveNarExactCredential(identity)).resolves.toMatchObject({identity,providerConfirmed:true})
 await resolveNarExactCredential(identity);expect(getSecret).toHaveBeenCalledTimes(2)
 expect(getSecret).toHaveBeenCalledWith('nar-signing-secret',{version:identity.providerVersion,vaultOrigin:identity.vaultOrigin})
 const retained={...identity,vaultOrigin:'https://other-vault.vault.azure.net'}
 await expect(resolveNarExactCredential(retained)).resolves.toMatchObject({identity:retained,providerConfirmed:true})
 expect(getSecret).toHaveBeenLastCalledWith('nar-signing-secret',{version:identity.providerVersion,vaultOrigin:retained.vaultOrigin})
})
it.each([{value:secret,version:'b'.repeat(32)},{value:'short',version:identity.providerVersion},{value:secret,version:identity.providerVersion,expiresOn:new Date('2020-01-01')}])('refuses mismatched, short or expired provider material without environment fallback',async response=>{
 getSecret.mockResolvedValue(response);await expect(resolveNarExactCredential(identity)).rejects.toThrow('NAR_EXACT_CREDENTIAL_UNAVAILABLE')
})
it('redacts a provider failure containing credential data',async()=>{
 getSecret.mockRejectedValue(Error('untrusted-provider-secret'));await expect(resolveNarExactCredential(identity)).rejects.toThrow(/^NAR_EXACT_CREDENTIAL_UNAVAILABLE$/)
})

it('binds a new current signer receipt to the exact original intent without rewriting its historical record time',async()=>{
 const original=await make(),intent='f'.repeat(64),next={...identity,providerVersion:'c'.repeat(32),keyId:'c'.repeat(32)}
 const receipt=await createNarV2RecordEnvelope({decision:original.record.payload,decisionType:original.record.decisionType,actionType:original.record.actionType,
  createdAt:original.record.createdAt,isGenesis:true},next,secret,{...binding,preparedIntentSha256:intent},{signedAt:'2026-12-16T13:00:00.000Z'})
 expect(receipt.record.createdAt).toBe(original.record.createdAt);expect(receipt.record.seal.signedAt).toBe(original.record.createdAt)
 expect(receipt.seal.signedAt).toBe('2026-12-16T13:00:00.000Z')
 expect(await verifyNarV2RecordEnvelope(receipt,next,secret)).toMatchObject({valid:true})
 receipt.preparedIntentSha256='e'.repeat(64)
 expect(await verifyNarV2RecordEnvelope(receipt,next,secret)).toMatchObject({valid:false})
})

it('refuses unsigned legacy algorithm metadata and extra record fields inside a valid V2 label',async()=>{
 const first=await make();Object.assign(first.record.seal,{algorithm:'untrusted-algorithm'})
 expect(await verifyNarV2RecordEnvelope(first,identity,secret)).toMatchObject({valid:false})
 const second=await make();Object.assign(second.record,{unboundExtra:'forged'})
 expect(await verifyNarV2RecordEnvelope(second,identity,secret)).toMatchObject({valid:false})
})
