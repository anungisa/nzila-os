import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { SqlExecutor } from '@/lib/authority/store/executor'
import { inspectLegacyDecisionProofEvidence, readLegacyDecisionProofPage, readLegacyDecisionProofSource } from './decision-proof-registry'

type Transaction = <T>(work: (tx: SqlExecutor) => Promise<T>) => Promise<T>
type Cursor = NonNullable<Parameters<typeof readLegacyDecisionProofPage>[1]>
type Lease = { leaseId: string; cycle: number; afterClaimId: string | null; afterOperation: Cursor['operation'] | null; retainedUnresolvedObservations: string }
type Source = Awaited<ReturnType<typeof readLegacyDecisionProofPage>>['rows'][number]
type Observation = Awaited<ReturnType<typeof inspectLegacyDecisionProofEvidence>> | (Omit<Source, 'committed'> & {
  outcome: 'verification_execution_unavailable' | 'source_changed'; reason: string;
  decisionId: null; auditRecordId: null; admitsEnrollment: false;
})

/** One bounded page per invocation. Database leases commit before any ledger/provider read.
 * Outcomes and cursor advance commit together; an interruption repeats the page after lease expiry.
 * Every observation consumes budget, including verified receipts and unavailable providers. Failed
 * verification never enrolls or signs. A completed cycle means a scan boundary, never acceptance;
 * later cycles revisit earlier UUIDs, changed metadata and unresolved provider evidence.
 */
export async function processHistoricalProofCensus(
  transaction: Transaction, limit: number, inspect = inspectLegacyDecisionProofEvidence,
) {
  const take = z.number().int().min(1).max(200).parse(limit)
  const acquired = await transaction(async (tx) => {
    await tx.query(`INSERT INTO public.ue_historical_proof_census_state (id) VALUES ('historical-v1') ON CONFLICT (id) DO NOTHING`)
    const { rows: [lease] } = await tx.query<Lease>(`UPDATE public.ue_historical_proof_census_state
      SET lease_id = $1::uuid, lease_expires_at = clock_timestamp() + interval '5 minutes'
      WHERE id = 'historical-v1' AND (lease_id IS NULL OR lease_expires_at <= clock_timestamp())
      RETURNING lease_id AS "leaseId", cycle, after_claim_id AS "afterClaimId", after_operation AS "afterOperation",
        unresolved_observations::text AS "retainedUnresolvedObservations"`, [randomUUID()])
    if (!lease) return null
    const after = lease.afterClaimId && lease.afterOperation ? { claimId: lease.afterClaimId, operation: lease.afterOperation } : null
    return { lease, page: await readLegacyDecisionProofPage(tx, after, take) }
  })
  if (!acquired) return { skipped: true, inspected: 0, persisted: 0, verified: 0, unresolved: 0, sourceChanged: 0, leaseLost: false, cycleCompleted: false }
  const { lease, page } = acquired
  const observations: Observation[] = []
  for (const row of page.rows) {
    try { observations.push(await inspect(row)) } catch {
      // Arbitrary provider errors may contain credentials or payloads; retain only this stable code.
      const { committed: _committed, ...source } = row
      observations.push({ ...source, outcome: 'verification_execution_unavailable', reason: 'VERIFICATION_EXECUTION_UNAVAILABLE',
        decisionId: null, auditRecordId: null, admitsEnrollment: false })
    }
  }
  const persisted = await transaction(async (tx) => {
    const { rows } = await tx.query(`SELECT id FROM public.ue_historical_proof_census_state
      WHERE id = 'historical-v1' AND lease_id = $1::uuid AND lease_expires_at > clock_timestamp() FOR UPDATE`, [lease.leaseId])
    if (rows.length !== 1) return null
    const outcomes: Observation[] = []
    for (let index = 0; index < observations.length; index++) {
      const original = page.rows[index]
      const current = await readLegacyDecisionProofSource(tx, original)
      let observed = observations[index]
      if (!current || current.inputDigest !== original.inputDigest || current.organizationId !== original.organizationId) {
        const { committed: _committed, ...source } = original
        observed = { ...source, outcome: 'source_changed', reason: 'HISTORICAL_SOURCE_CHANGED_DURING_VERIFICATION',
          decisionId: null, auditRecordId: null, admitsEnrollment: false }
      }
      await tx.query(`INSERT INTO public.ue_historical_proof_observations
        (id, lease_id, cycle, claim_id, operation, organization_id, input_sha256, outcome, reason, decision_id, audit_record_id)
        VALUES ($1::uuid,$2::uuid,$3,$4::uuid,$5,$6::uuid,$7,$8,$9,$10::uuid,$11::uuid)`,
      [randomUUID(), lease.leaseId, lease.cycle, original.claimId, original.operation, original.organizationId, original.inputDigest,
        observed.outcome, observed.reason, observed.decisionId, observed.auditRecordId])
      outcomes.push(observed)
    }
    const { rows: advanced } = await tx.query<{ retainedUnresolvedObservations: string }>(`UPDATE public.ue_historical_proof_census_state
      SET after_claim_id=$1::uuid, after_operation=$2, cycle=cycle+$3, completed_pages=completed_pages+1,
        last_page_count=$4, lease_id=NULL, lease_expires_at=NULL, unresolved_observations=unresolved_observations+$6
      WHERE id='historical-v1' AND lease_id=$5::uuid AND lease_expires_at > clock_timestamp()
      RETURNING unresolved_observations::text AS "retainedUnresolvedObservations"`,
    [page.next?.claimId ?? null, page.next?.operation ?? null, page.next ? 0 : 1, outcomes.length, lease.leaseId,
      outcomes.filter(row => row.outcome !== 'verified_existing_settlement').length])
    // Roll back the observations as well if a lease expired during persistence.
    if (advanced.length !== 1) throw new Error('UE_HISTORICAL_CENSUS_LEASE_EXPIRED_DURING_PERSISTENCE')
    return { outcomes, retainedUnresolvedObservations: advanced[0].retainedUnresolvedObservations }
  })
  const verified = persisted?.outcomes.filter(row => row.outcome === 'verified_existing_settlement').length ?? 0
  return { skipped: false, cycle: lease.cycle, inspected: observations.length, persisted: persisted?.outcomes.length ?? 0,
    verified, unresolved: (persisted?.outcomes.length ?? 0) - verified,
    sourceChanged: persisted?.outcomes.filter(row => row.outcome === 'source_changed').length ?? 0,
    // Monotonic evidence count, not a distinct-current backlog or authorization to clear it.
    // A later clean page/cycle cannot silently clear a retained reconciliation requirement (CR-25).
    retainedUnresolvedObservations: persisted?.retainedUnresolvedObservations ?? lease.retainedUnresolvedObservations,
    leaseLost: persisted === null, cycleCompleted: persisted !== null && page.next === null }
}
