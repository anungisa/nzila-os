/** Platform-only persistence. Canonical producer/lease and governance are reloaded on their own connections. */
import { sql, type SQL } from 'drizzle-orm'
import type { DecisionProofAdapter } from '@nzila/decision-core'
import { platformDb } from '@nzila/db/platform'
import { auditRecords } from '@nzila/db/schema'
import { createNarV2RecordEnvelope, verifyNarV2RecordEnvelope, uploadNarToAzureImmutableBlob, verifyNarAzureObject, type NarV2RecordEnvelope } from '@nzila/nar'
import type { SqlExecutor } from '@/lib/authority/store/executor'
import { assertDecisionProofSigningAdmission, type DecisionProofSigningLease } from './decision-proof-signing-admission'
import { resolveGovernedNarSigningCredential, resolveGovernedNarHistoricalCredential } from './nar-signing-runtime'
import { chainHead, ledgerValues, narChainLockKey } from './platform-nar-proof'
import { preparedNarIntentHash, settlePreparedNar } from './nar-prepared-settlement'

import { preparedNarSettlementEnabled } from './decision-proof-registry-mode'
export async function verifyGovernedPreparedEnvelope(value: unknown): Promise<void> {
  const e=value as NarV2RecordEnvelope
  if(!e?.record?.organizationId||!e.seal?.identity||!e.governanceVersionId||!e.governanceContentSha256||!e.governanceSignature)throw Error('NAR_PREPARED_GOVERNANCE_BINDING_REQUIRED')
  const credential=await resolveGovernedNarHistoricalCredential(e.record.organizationId,e.seal.identity,e.governanceVersionId)
  const signedAt=Date.parse(e.seal.signedAt),approvedAt=Date.parse(credential.governanceApprovedAt),
    notBefore=Date.parse(credential.activationWindow.notBefore),expiresAt=Date.parse(credential.activationWindow.expiresAt)
  if(![signedAt,approvedAt,notBefore,expiresAt].every(Number.isFinite)||signedAt<Math.max(approvedAt,notBefore)||signedAt>=expiresAt||
    credential.governanceContentSha256!==e.governanceContentSha256 || !(await verifyNarV2RecordEnvelope(e,e.seal.identity,credential.secret)).valid)
    throw Error('NAR_PREPARED_SEAL_OR_GOVERNANCE_INVALID')
}
/** Ledger authentication checks BOTH retained original custody and its separately signed storage receipt. */
export async function verifyGovernedPreparedReceipt(value: unknown): Promise<NarV2RecordEnvelope> {
  const final=value as NarV2RecordEnvelope
  await verifyGovernedPreparedEnvelope(final)
  const rows=await platformDb.execute(sql`SELECT original,final,status FROM public.audit_nar_prepared_settlements
    WHERE organization_id=${final.record.organizationId} AND decision_id=${final.record.decisionRecordId}`)
  const row=(Array.isArray(rows)?rows:(rows as unknown as {rows:unknown[]}).rows)[0] as {original?:NarV2RecordEnvelope;final?:unknown;status?:string}|undefined
  if(!row?.original||!['stored','settled'].includes(row.status??'')||preparedNarIntentHash(row.final)!==preparedNarIntentHash(final)||
    preparedNarIntentHash(row.original)!==final.preparedIntentSha256)throw Error('NAR_PREPARED_RECEIPT_CUSTODY_INVALID')
  await verifyGovernedPreparedEnvelope(row.original)
  return row.original
}
export async function verifyGovernedPreparedProvider(final: NarV2RecordEnvelope, original?: NarV2RecordEnvelope) {
  const retained=original??await verifyGovernedPreparedReceipt(final)
  await verifyGovernedPreparedEnvelope(retained)
  const credential=await resolveGovernedNarHistoricalCredential(retained.record.organizationId,retained.seal.identity,retained.governanceVersionId!)
  return verifyNarAzureObject(final.record,{original:retained.record,secret:credential.secret})
}
export function createPreparedPlatformNarAdapter(lease?: DecisionProofSigningLease, additionalAdmission?:()=>Promise<void>): DecisionProofAdapter {
 return {createProof:async(inputDecision,inputContext)=>{
  const decision=structuredClone(inputDecision),context=structuredClone(inputContext)
  if(!preparedNarSettlementEnabled())throw Error('NAR_PREPARED_SETTLEMENT_NOT_ENABLED')
  type Tx=Parameters<Parameters<typeof platformDb.transaction>[0]>[0]
  const handles=new WeakMap<SqlExecutor,Tx>()
  const transaction=async<T>(org:string,work:(tx:SqlExecutor)=>Promise<T>)=>platformDb.transaction(async tx=>{
   await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${narChainLockKey(org)},0))`)
   const exec:SqlExecutor={query:async<Row>(query:string,params:unknown[]=[])=>{
    const chunks:SQL[]=[];let last=0;const pattern=/\$(\d+)/g
    for(let m=pattern.exec(query);m;m=pattern.exec(query)){chunks.push(sql.raw(query.slice(last,m.index)));const i=Number(m[1])-1;if(!(i in params))throw Error('NAR_PREPARED_PARAMETER_MISSING');chunks.push(sql`${params[i]}`);last=m.index+m[0].length}
    chunks.push(sql.raw(query.slice(last)));const result=await tx.execute(sql.join(chunks,sql.raw('')))
    return {rows:(Array.isArray(result)?result:(result as unknown as {rows:Row[]}).rows) as Row[]}
   }}
   handles.set(exec,tx);return work(exec)
  },{isolationLevel:'read committed'})
  return settlePreparedNar(decision,context,{
   transaction,admit:async()=>{await assertDecisionProofSigningAdmission(lease,decision,context);await additionalAdmission?.()},
   head:exec=>chainHead(handles.get(exec)!,decision.organizationId),
   prepare:async previousHash=>{
    const c=await resolveGovernedNarSigningCredential(decision.organizationId)
    return createNarV2RecordEnvelope({decision,decisionType:context.decisionType,actionType:context.actionType,previousHash,isGenesis:!previousHash},c.identity,c.secret,
     {governanceVersionId:c.governanceVersionId,governanceContentSha256:c.governanceContentSha256})
   },
   finalize:async(original,storage)=>{
    const c=await resolveGovernedNarSigningCredential(decision.organizationId)
    // Original custody remains immutable. A rotated, currently authorized signer may issue the storage receipt.
    return createNarV2RecordEnvelope({recordId:original.record.id,createdAt:original.record.createdAt,decision:original.record.payload,
     decisionType:original.record.decisionType,actionType:original.record.actionType,previousHash:original.record.seal.previousHash,isGenesis:!original.record.seal.previousHash,storage},c.identity,c.secret,
     {governanceVersionId:c.governanceVersionId,governanceContentSha256:c.governanceContentSha256,preparedIntentSha256:preparedNarIntentHash(original)},
     {signedAt:new Date().toISOString()})
   },
   upload:record=>uploadNarToAzureImmutableBlob(record,undefined,true),verify:verifyGovernedPreparedEnvelope,
   verifyProvider:(record,original)=>verifyGovernedPreparedProvider({record} as NarV2RecordEnvelope,original),
   persist:async(exec,intent)=>{
    const envelope=intent.final!;await handles.get(exec)!.insert(auditRecords).values({...ledgerValues(envelope.record),narV2Envelope:envelope,narPreparedDecision:decision.id})
   },
  })
 }}
}
