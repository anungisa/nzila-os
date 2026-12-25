import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { SqlExecutor } from '@/lib/authority/store/executor'
import { boundEnvelope } from './decision-proof-registry'
import { inspectPlatformDecisionProof, settlePlatformDecisionProof, type PlatformDecisionSettlement } from './platform-decision-obligation'

type Transaction = <T>(work: (tx: SqlExecutor) => Promise<T>) => Promise<T>
type RecoveryLease = {
  recoveryAttemptId: string; organizationId: string; decisionId: string; claimId: string; generation: number
  attemptBudget: number; attempts: number; leaseId: string; recoveryMode: 'resettle' | 'verify_existing'
  envelope: unknown; digest: string; actorId: string; operation: 'intake' | 'escalation'
}
type Ports = { inspect: typeof inspectPlatformDecisionProof; settle: typeof settlePlatformDecisionProof }
const ports: Ports = { inspect: value => inspectPlatformDecisionProof(value, { requireProviderObject: true }), settle: settlePlatformDecisionProof }
const failureCode = z.string().regex(/^[A-Z0-9_]{1,96}$/)
const retryCodes = new Set(['PROVIDER_OBJECT_UNAVAILABLE','LEDGER_SIGNING_KEY_UNAVAILABLE','HISTORICAL_SIGNING_KEY_UNAVAILABLE','LEDGER_READ_UNAVAILABLE'])
const exactSelection=z.strictObject({organizationId:z.uuid(),decisionId:z.uuid(),recoveryAttemptId:z.uuid(),generation:z.number().int().min(1).max(3)})
export type ExactProofRecoverySelection=z.infer<typeof exactSelection>

async function claim(tx: SqlExecutor,only?:ExactProofRecoverySelection) {
  const { rows: [candidate] } = await tx.query<{ id: string; attempts: number; attemptBudget: number; status: string }>(`SELECT
    id,attempts,attempt_budget AS "attemptBudget",status FROM public.ue_decision_proof_recovery_attempts
    WHERE ((status='pending' AND next_attempt_at<=clock_timestamp()) OR (status='processing' AND lease_expires_at<=clock_timestamp()))
    ${only?'AND organization_id=$1::uuid AND decision_id=$2::uuid AND id=$3::uuid AND generation=$4':''}
    ORDER BY CASE WHEN status='pending' THEN next_attempt_at ELSE lease_expires_at END,created_at,id FOR UPDATE SKIP LOCKED LIMIT 1`,only?[only.organizationId,only.decisionId,only.recoveryAttemptId,only.generation]:[])
  if (!candidate) return null
  const { rows: [authority] } = await tx.query<{ live: boolean }>('SELECT public.ue_decision_proof_recovery_live($1::uuid) AS live', [candidate.id])
  if (authority?.live !== true || candidate.attempts >= candidate.attemptBudget) {
    await tx.query(`UPDATE public.ue_decision_proof_recovery_attempts SET status='quarantined',lease_id=NULL,lease_expires_at=NULL,
      finished_at=clock_timestamp(),failure_code=$2 WHERE id=$1::uuid`,
    [candidate.id, authority?.live !== true ? 'PROOF_RECOVERY_AUTHORITY_NOT_CURRENT' : 'RECOVERY_RETRY_EXHAUSTED'])
    return { kind: 'quarantined' as const }
  }
  const { rows: [row] } = await tx.query<RecoveryLease>(`UPDATE public.ue_decision_proof_recovery_attempts a
    SET status='processing',attempts=a.attempts+1,lease_id=$2::uuid,lease_expires_at=clock_timestamp()+interval '5 minutes',failure_code=NULL
    FROM public.ue_decision_proof_obligations o WHERE a.id=$1::uuid AND o.decision_id=a.decision_id AND o.organization_id=a.organization_id
      AND o.status='quarantined' AND o.envelope_sha256=a.envelope_sha256
    RETURNING a.id AS "recoveryAttemptId",a.organization_id AS "organizationId",a.decision_id AS "decisionId",a.claim_id AS "claimId",
      a.generation,a.attempt_budget AS "attemptBudget",a.attempts,a.lease_id AS "leaseId",a.recovery_mode AS "recoveryMode",
      o.envelope,o.envelope_sha256 AS digest,o.actor_id AS "actorId",o.operation`, [candidate.id, randomUUID()])
  if (!row) throw new Error('PROOF_RECOVERY_IMMUTABLE_PRODUCER_UNAVAILABLE')
  return { kind: 'leased' as const, row }
}

type Outcome = { status: 'settled'; auditRecordId: string } | { status: 'pending' | 'quarantined'; code: string }
function unresolved(row: RecoveryLease, code: string, retryable: boolean): Outcome {
  if (!retryable) return { status: 'quarantined', code }
  return row.attempts >= row.attemptBudget
    ? { status: 'quarantined', code: `${code}_RETRY_EXHAUSTED`.slice(0, 96) }
    : { status: 'pending', code }
}
async function inspectAndSettle(row: RecoveryLease, provider: Ports): Promise<Outcome> {
  const envelope = boundEnvelope(row.envelope, row)
  if (!envelope) return { status: 'quarantined', code: 'OBLIGATION_BINDING_INVALID' }
  let checked: PlatformDecisionSettlement | null
  try {
    checked = await provider.inspect(envelope, { requireProviderObject: true })
    if (checked?.status === 'pending' && checked.decisionId === row.decisionId) {
      if (row.recoveryMode === 'verify_existing') return { status: 'quarantined', code: 'RECOVERY_EXISTING_RECEIPT_NOT_FOUND' }
      checked = await provider.settle(envelope, { decisionId: row.decisionId, leaseId: row.leaseId,
        recoveryAttemptId: row.recoveryAttemptId, recoveryGeneration: row.generation })
      if (checked?.status === 'recorded' || checked?.status === 'already_recorded') {
        // A provider or ledger acknowledgement is insufficient; independently verify exact signature/chain/object.
        checked = await provider.inspect(envelope, { requireProviderObject: true })
      }
    }
  } catch {
    // No arbitrary provider/authentication/configuration exception becomes an administratively retryable outage.
    return { status: 'quarantined', code: 'RECOVERY_VERIFICATION_EXCEPTION' }
  }
  if (!checked || checked.decisionId !== row.decisionId) return { status: 'quarantined', code: 'PROOF_SETTLEMENT_RECEIPT_INVALID' }
  if (checked.status === 'already_recorded') return z.guid().safeParse(checked.auditRecordId).success
    ? { status: 'settled', auditRecordId: checked.auditRecordId } : { status: 'quarantined', code: 'PROOF_SETTLEMENT_RECEIPT_INVALID' }
  if (checked.status === 'pending') return unresolved(row, 'PROOF_PENDING', true)
  if (checked.status === 'recorded') return { status: 'quarantined', code: 'RECOVERY_READBACK_REQUIRED' }
  if (checked.reason === 'NAR_CHAIN_RECONCILIATION_REQUIRED' && checked.mismatches?.length === 1 && checked.mismatches[0] === 'tip_key_unavailable') {
    return unresolved(row, 'HISTORICAL_SIGNING_KEY_UNAVAILABLE', true)
  }
  const code = failureCode.safeParse(checked.reason).data ?? 'RECOVERY_VERIFICATION_UNRESOLVED'
  const normalized = code === 'LEDGER_SIGNING_KEY_UNAVAILABLE' ? 'HISTORICAL_SIGNING_KEY_UNAVAILABLE' : code
  return unresolved(row, normalized, retryCodes.has(code))
}

async function finish(tx: SqlExecutor, row: RecoveryLease, outcome: Outcome) {
  const { rows: [current] } = await tx.query<{ live: boolean }>('SELECT public.ue_decision_proof_recovery_live($1::uuid) AS live', [row.recoveryAttemptId])
  const checked: Outcome = current?.live === true ? outcome : { status: 'quarantined', code: 'PROOF_RECOVERY_AUTHORITY_NOT_CURRENT' }
  const { rows } = await tx.query(`UPDATE public.ue_decision_proof_recovery_attempts
    SET status=$1,lease_id=NULL,lease_expires_at=NULL,
      finished_at=CASE WHEN $1='pending' THEN NULL ELSE clock_timestamp() END,
      next_attempt_at=CASE WHEN $1='pending' THEN clock_timestamp()+make_interval(secs=>$2) ELSE next_attempt_at END,
      audit_record_id=$3::uuid,failure_code=$4
    WHERE id=$5::uuid AND organization_id=$6::uuid AND generation=$7 AND status='processing' AND lease_id=$8::uuid
      AND lease_expires_at>clock_timestamp() RETURNING id`,
  [checked.status, Math.min(3600, 30 * 2 ** (row.attempts - 1)), checked.status === 'settled' ? checked.auditRecordId : null,
    checked.status === 'settled' ? null : checked.code, row.recoveryAttemptId, row.organizationId, row.generation, row.leaseId])
  return rows.length === 1 ? checked.status : null
}

/** Separate bounded recovery budget; every selected obligation consumes one slot.
 * Leases and observations commit before/after provider I/O. No original case mutation,
 * source enrollment or terminal-row reset is performed by this worker.
 */
async function processRecovery(transaction: Transaction, limit: number, provider: Ports,only?:ExactProofRecoverySelection) {
  const cap = z.number().int().min(1).max(100).parse(limit)
  const report = { attempted: 0, settled: 0, pending: 0, quarantined: 0, leaseLost: 0 }
  while (report.attempted < cap) {
    const next = await transaction(tx=>claim(tx,only))
    if (!next) break
    report.attempted++
    if (next.kind === 'quarantined') { report.quarantined++; continue }
    const outcome = await inspectAndSettle(next.row, provider)
    const result = await transaction(tx => finish(tx, next.row, outcome))
    if (result) report[result]++
    else report.leaseLost++
  }
  const { rows: [backlog] } = await transaction(tx => tx.query<{ pending: number; processing: number; quarantined: number }>(`SELECT
    count(*) FILTER(WHERE status='pending')::int AS pending,count(*) FILTER(WHERE status='processing')::int AS processing,
    count(*) FILTER(WHERE status='quarantined')::int AS quarantined FROM public.ue_decision_proof_recovery_attempts a
    WHERE status<>'settled' AND NOT EXISTS(SELECT FROM public.ue_decision_proof_recovery_attempts newer
      WHERE newer.organization_id=a.organization_id AND newer.decision_id=a.decision_id AND newer.generation>a.generation)
      ${only?'AND organization_id=$1::uuid AND decision_id=$2::uuid AND id=$3::uuid AND generation=$4':''}`,only?[only.organizationId,only.decisionId,only.recoveryAttemptId,only.generation]:[]))
  if (!backlog) throw new Error('PROOF_RECOVERY_BACKLOG_UNAVAILABLE')
  return { ...report, backlog }
}
export function processDecisionProofRecovery(transaction:Transaction,limit:number,provider:Ports=ports){return processRecovery(transaction,limit,provider)}
/** Explicit single-attempt operator/qualification entry. Uses the REAL provider ports and all existing current lease/authority guards. */
export function processExactDecisionProofRecovery(transaction:Transaction,selection:ExactProofRecoverySelection){return processRecovery(transaction,1,ports,exactSelection.parse(selection))}
