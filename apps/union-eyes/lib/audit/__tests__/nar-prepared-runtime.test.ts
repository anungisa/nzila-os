import {beforeEach,expect,it,vi} from 'vitest'
import {randomUUID} from 'node:crypto'
import {createNarV2RecordEnvelope,type NarV2RecordEnvelope} from '@nzila/nar'
import type {DecisionRecord} from '@nzila/decision-core'
const m=vi.hoisted(()=>({historical:vi.fn(),execute:vi.fn()}))
vi.mock('@nzila/db/platform',()=>({platformDb:{execute:m.execute}}))
vi.mock('../nar-signing-runtime',()=>({resolveGovernedNarHistoricalCredential:m.historical,resolveGovernedNarSigningCredential:vi.fn()}))
vi.mock('../platform-nar-proof',()=>({chainHead:vi.fn(),ledgerValues:vi.fn(),narChainLockKey:vi.fn()}))
vi.mock('../decision-proof-signing-admission',()=>({assertDecisionProofSigningAdmission:vi.fn()}))
import {verifyGovernedPreparedEnvelope,verifyGovernedPreparedReceipt} from '../nar-prepared-runtime'
import {preparedNarIntentHash} from '../nar-prepared-settlement'
const identity={provider:'azure_key_vault_secret' as const,vaultOrigin:'https://owned-vault.vault.azure.net',secretName:'nar-signing-secret' as const,providerVersion:'a'.repeat(32),keyId:'a'.repeat(32)}
const key='synthetic-component-exact-secret-at-least-32-bytes',governance={governanceVersionId:randomUUID(),governanceContentSha256:'c'.repeat(64)}
const decision:DecisionRecord={id:randomUUID(),organizationId:randomUUID(),domain:'labour',resourceType:'claim',resourceId:randomUUID(),actor:{type:'user',id:'original-actor'},policy:{id:'synthetic',version:'1',domain:'labour'},input:{original:true},outcome:{status:'approved'},createdAt:'2026-12-16T12:00:00.000Z'}
let original:NarV2RecordEnvelope
beforeEach(async()=>{vi.resetAllMocks();original=await createNarV2RecordEnvelope({decision,decisionType:'synthetic',actionType:'test',isGenesis:true,createdAt:decision.createdAt},identity,key,governance);m.historical.mockResolvedValue({...governance,identity,secret:key,governanceApprovedAt:'2026-12-16T11:00:00.000Z',activationWindow:{notBefore:'2026-12-16T10:00:00.000Z',expiresAt:'2026-12-16T13:00:00.000Z'}})})
it('requires the exact retained governance version and signing instant within its historical authority window',async()=>{
 await expect(verifyGovernedPreparedEnvelope(original)).resolves.toBeUndefined()
 expect(m.historical).toHaveBeenCalledExactlyOnceWith(decision.organizationId,identity,governance.governanceVersionId)
 m.historical.mockResolvedValue({...await m.historical.mock.results[0].value,governanceApprovedAt:'2026-12-16T12:00:01.000Z'})
 await expect(verifyGovernedPreparedEnvelope(original)).rejects.toThrow('SEAL_OR_GOVERNANCE_INVALID')
})
it('rejects a receipt at the exclusive activation expiry even with a valid signature',async()=>{
 const receipt=await createNarV2RecordEnvelope({decision,decisionType:'synthetic',actionType:'test',isGenesis:true,createdAt:decision.createdAt},identity,key,governance,{signedAt:'2026-12-16T13:00:00.000Z'})
 await expect(verifyGovernedPreparedEnvelope(receipt)).rejects.toThrow('SEAL_OR_GOVERNANCE_INVALID')
})
it('authenticates both independently signed identities and the retained original digest on ledger readback',async()=>{
 const rotated={...identity,providerVersion:'b'.repeat(32),keyId:'b'.repeat(32)}
 const final=await createNarV2RecordEnvelope({decision,recordId:original.record.id,createdAt:original.record.createdAt,decisionType:'synthetic',actionType:'test',isGenesis:true,storage:{type:'azure_blob',uri:'https://owned.invalid/object',immutable:true,retentionUntil:'2099-01-01T00:00:00.000Z'}},rotated,key,{...governance,preparedIntentSha256:preparedNarIntentHash(original)},{signedAt:'2026-12-16T12:30:00.000Z'})
 m.execute.mockResolvedValue([{original,final:JSON.parse(JSON.stringify(final)),status:'settled'}])
 expect(await verifyGovernedPreparedReceipt(final)).toEqual(original)
 expect(m.historical.mock.calls.map(c=>c[1])).toEqual([rotated,identity])
 m.execute.mockResolvedValue([{original:{...original,record:{...original.record,id:randomUUID()}},final,status:'settled'}])
 await expect(verifyGovernedPreparedReceipt(final)).rejects.toThrow('RECEIPT_CUSTODY_INVALID')
})
