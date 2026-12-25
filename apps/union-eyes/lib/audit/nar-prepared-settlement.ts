/** Durable provider-before-ledger custody. Both database phases commit separately;
 * retries reuse the original object identity and never replay the business action.
 */
import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import type { DecisionRecord, DecisionProofAdapterRequest } from '@nzila/decision-core'
import { canonicalStringify, type NarRecord, type NarStorageRef, type NarV2RecordEnvelope } from '@nzila/nar'
import type { SqlExecutor } from '@/lib/authority/store/executor'

type Envelope = NarV2RecordEnvelope
export interface PreparedNarIntent { organization_id: string; decision_id: string; original: Envelope; final: Envelope | null; status: 'prepared' | 'stored' | 'settled'; intent_sha256: string }
export interface PreparedNarTransactions { <T>(organizationId: string, work: (tx: SqlExecutor) => Promise<T>): Promise<T> }
export interface PreparedNarDependencies {
  transaction: PreparedNarTransactions
  admit(): Promise<void>
  prepare(previousHash: string | undefined): Promise<Envelope>
  finalize(original: Envelope, storage: NarStorageRef): Promise<Envelope>
  head(tx: SqlExecutor): Promise<string | undefined>
  upload(record: NarRecord): Promise<NarStorageRef>
  verify(envelope: Envelope): Promise<void>
  verifyProvider(record: NarRecord, original: Envelope): Promise<{ status: string; reason?: string }>
  persist(tx: SqlExecutor, intent: PreparedNarIntent): Promise<void>
}
export class NarPreparedSettlementError extends Error {
  constructor(readonly code: string) { super(code); this.name='NarPreparedSettlementError' }
}
async function providerVerified(deps: PreparedNarDependencies, record: NarRecord, original: Envelope) {
  const result=await deps.verifyProvider(record,original)
  if(result.status!=='verified') throw new NarPreparedSettlementError(result.status==='unavailable'?'PROVIDER_OBJECT_UNAVAILABLE':result.reason??'PROVIDER_OBJECT_CONTENT_MISMATCH')
}
export const preparedNarIntentHash = (v: unknown) => createHash('sha256').update(canonicalStringify(v)).digest('hex')
const hash=preparedNarIntentHash
const read = async (tx: SqlExecutor, org: string, decision: string) => (await tx.query<PreparedNarIntent>(
  'SELECT organization_id,decision_id,original,final,status,intent_sha256 FROM public.audit_nar_prepared_settlements WHERE organization_id=$1 AND decision_id=$2', [org, decision])).rows[0]
function bound(i: PreparedNarIntent, d: DecisionRecord, c: DecisionProofAdapterRequest) {
  const r = i.original.record
  if (i.organization_id !== d.organizationId || i.decision_id !== d.id || i.intent_sha256 !== hash(i.original) ||
      !isDeepStrictEqual(r.payload, d) || r.decisionRecordId !== d.id || r.organizationId !== d.organizationId ||
      r.decisionType !== c.decisionType || r.actionType !== c.actionType || r.storage !== undefined)
    throw Error('NAR_PREPARED_INTENT_BINDING_CONFLICT')
}
function finalBound(original: Envelope, final: Envelope) {
  const {storage:_beforeStorage,seal:beforeSeal,...before}=original.record
  const {storage,seal:afterSeal,...after}=final.record
  if(!storage||storage.type!=='azure_blob'||storage.immutable!==true||!isDeepStrictEqual(before,after)||
     beforeSeal.previousHash!==afterSeal.previousHash||beforeSeal.signedAt!==afterSeal.signedAt||
     final.preparedIntentSha256!==hash(original))throw Error('NAR_PREPARED_FINAL_BINDING_CONFLICT')
}
/** A pending intent occupies the chain partition across crashes, even after a lost provider acknowledgement. */
export async function settlePreparedNar(decision: DecisionRecord, context: DecisionProofAdapterRequest, deps: PreparedNarDependencies) {
  await deps.admit()
  const original = await deps.transaction(decision.organizationId, async tx => {
    const existing = await read(tx, decision.organizationId, decision.id)
    if (existing) { bound(existing, decision, context); await deps.verify(existing.original); return existing }
    const blocked=await tx.query('SELECT decision_id FROM public.audit_nar_prepared_settlements WHERE organization_id=$1 AND status<>\'settled\' LIMIT 1',[decision.organizationId])
    if(blocked.rows.length)throw new NarPreparedSettlementError('LEDGER_READ_UNAVAILABLE')
    const head = await deps.head(tx), envelope = await deps.prepare(head)
    const intent: PreparedNarIntent = { organization_id: decision.organizationId, decision_id: decision.id, original: envelope, final: null, status: 'prepared', intent_sha256: hash(envelope) }
    bound(intent, decision, context); await deps.verify(envelope); await deps.admit()
    await tx.query(`INSERT INTO public.audit_nar_prepared_settlements(organization_id,decision_id,original,intent_sha256)
      VALUES($1,$2,$3::jsonb,$4)`, [decision.organizationId, decision.id, JSON.stringify(envelope), intent.intent_sha256])
    return intent
  })
  // This boundary is essential: custody is durable BEFORE any provider write.
  await deps.admit()
  let final = original.final
  if (!final) {
    const storage = await deps.upload(original.original.record)
    if (storage.type !== 'azure_blob' || storage.immutable !== true) throw Error('NAR_PREPARED_IMMUTABLE_PROVIDER_REQUIRED')
    await deps.admit()
    final = await deps.finalize(original.original, storage)
    finalBound(original.original,final)
    await deps.verify(final)
    await providerVerified(deps,final.record,original.original)
    const preparedFinal = final
    final = await deps.transaction(decision.organizationId, async tx => {
      const current = await read(tx, decision.organizationId, decision.id)
      if (!current) throw Error('NAR_PREPARED_CUSTODY_LOST')
      bound(current, decision, context)
      if (current.final) { await deps.verify(current.final); return current.final }
      await deps.admit()
      await tx.query(`UPDATE public.audit_nar_prepared_settlements SET final=$3::jsonb,status='stored'
        WHERE organization_id=$1 AND decision_id=$2 AND status='prepared'`, [decision.organizationId, decision.id, JSON.stringify(preparedFinal)])
      return preparedFinal
    })
  }
  finalBound(original.original,final)
  await deps.verify(final)
  // A retained stored receipt does not bypass current provider policy or the original/recovery lease.
  await providerVerified(deps,final.record,original.original)
  await deps.admit()
  const expected = final
  await deps.transaction(decision.organizationId, async tx => {
    const current = await read(tx, decision.organizationId, decision.id)
    // JSONB drops optional undefined members. Compare the authenticated wire form.
    if (!current || !current.final || hash(current.final) !== hash(expected)) throw Error('NAR_PREPARED_FINAL_CONFLICT')
    bound(current, decision, context); await deps.verify(current.final)
    await deps.admit()
    if (current.status === 'settled') return
    if ((await deps.head(tx)) !== current.original.record.seal.previousHash) throw Error('NAR_PREPARED_PREDECESSOR_CHANGED')
    await tx.query("SELECT set_config('nzila.nar_prepared_decision',$1,true)", [decision.id])
    await deps.persist(tx, current)
    await tx.query("UPDATE public.audit_nar_prepared_settlements SET status='settled' WHERE organization_id=$1 AND decision_id=$2 AND status='stored'", [decision.organizationId, decision.id])
  })
  return { auditRecordId: expected.record.id, hash: expected.record.seal.hash, signature: expected.record.seal.signature,
    previousHash: expected.record.seal.previousHash, verified: true as const }
}
