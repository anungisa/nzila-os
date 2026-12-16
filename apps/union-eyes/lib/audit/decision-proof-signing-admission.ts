import { isDeepStrictEqual } from 'node:util'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { getDecisionType, type DecisionProofAdapterRequest, type DecisionRecord } from '@nzila/decision-core'
import { withSystemContext } from '@/lib/db/system-transaction-scope'
import { getActiveSystemDb } from '@/db/system-context-storage'
import { databaseResultRows } from '@/lib/db/result-rows'
import { readPlatformDecisionEnvelope } from './platform-decision-obligation'

export type DecisionProofSigningLease = { decisionId: string; leaseId: string }
export class DecisionProofSigningAdmissionError extends Error {
  constructor(code: string) { super(code); this.name = 'DecisionProofSigningAdmissionError' }
}
const leaseShape = z.strictObject({ decisionId: z.guid(), leaseId: z.guid() })

/** Independently read the immutable producer record through the dedicated worker connection; no caller envelope grants admission. */
export async function assertDecisionProofSigningAdmission(
  lease: DecisionProofSigningLease | undefined, decision: DecisionRecord, context: DecisionProofAdapterRequest,
): Promise<void> {
  const identity = leaseShape.safeParse(lease)
  if (!identity.success || identity.data.decisionId !== decision.id) throw new DecisionProofSigningAdmissionError('UE_DECISION_PROOF_SIGNING_LEASE_REQUIRED')
  if (getActiveSystemDb()) throw new DecisionProofSigningAdmissionError('UE_DECISION_PROOF_SIGNING_REQUIRES_COMMITTED_LEASE')
  const rows = await withSystemContext(async tx => databaseResultRows<{
    organizationId: string; claimId: string; operation: string; actorId: string; envelope: unknown; digest: string
  }>(await tx.execute(sql`SELECT organization_id AS "organizationId", claim_id AS "claimId", operation,
    actor_id AS "actorId", envelope, envelope_sha256 AS digest
    FROM public.ue_decision_proof_obligations
    WHERE decision_id = ${identity.data.decisionId}::uuid AND lease_id = ${identity.data.leaseId}::uuid
      AND status = 'processing' AND lease_expires_at > statement_timestamp()`)))
  if (rows.length !== 1) throw new DecisionProofSigningAdmissionError('UE_DECISION_PROOF_SIGNING_LEASE_NOT_CURRENT')
  const row = rows[0]
  const parsed = readPlatformDecisionEnvelope(row.envelope)
  const expected = row.operation === 'intake' ? 'union.grievance.intake.submitted'
    : row.operation === 'escalation' ? 'union.case.escalated' : null
  if (parsed.kind !== 'envelope' || !expected) throw new DecisionProofSigningAdmissionError('UE_DECISION_PROOF_SIGNING_BINDING_INVALID')
  const e = parsed.envelope
  if (e.decisionId !== identity.data.decisionId || e.envelopeDigest !== row.digest || e.decisionType !== expected ||
      e.decision.organizationId !== row.organizationId || e.decision.resourceId !== row.claimId ||
      e.decision.actor.type !== 'user' || e.decision.actor.id !== row.actorId ||
      !isDeepStrictEqual(e.decision, decision) || context.decisionType !== e.decisionType || context.actionType !== e.actionType ||
      !isDeepStrictEqual(context.entry, getDecisionType(e.decisionType))) {
    throw new DecisionProofSigningAdmissionError('UE_DECISION_PROOF_SIGNING_BINDING_INVALID')
  }
}
