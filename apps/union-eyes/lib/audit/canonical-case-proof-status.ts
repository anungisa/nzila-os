import { sql } from 'drizzle-orm'
import { verifyNarRecord, type NarRecord } from '@nzila/nar'
import { z } from 'zod'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { databaseResultRows } from '@/lib/db/result-rows'

export const CASE_PROOF_STAGES = ['intake', 'escalation'] as const
type Stage = (typeof CASE_PROOF_STAGES)[number]
export const CASE_PROOF_TYPES = {
  intake: 'union.grievance.intake.submitted',
  escalation: 'union.case.escalated',
} as const
const proofSpec = {
  intake: { action: 'claim:intake', resource: 'grievance', policy: 'labour.grievance.intake' },
  escalation: { action: 'case:escalate', resource: 'case', policy: 'labour.case.escalation' },
} as const

type StoredCaseProof = {
  stage: Stage
  auditRecordId: string
  actorId: string | null
  resourceType: string
  record: NarRecord | null
}

/** Capture only proof rows for the case already admitted by the caller. This does not extend audit RLS. */
export async function readCanonicalCaseProofsIn(tx: RLSTx, scope: { organizationId: string; claimId: string }) {
  const { organizationId, claimId } = scope
  return databaseResultRows<StoredCaseProof>(await tx.execute(sql`
    SELECT expected.stage, proof.*
    FROM (VALUES
      ('intake', ${CASE_PROOF_TYPES.intake}::text, ${proofSpec.intake.action}::text),
      ('escalation', ${CASE_PROOF_TYPES.escalation}::text, ${proofSpec.escalation.action}::text)
    ) AS expected(stage, decision_type, action_type)
    CROSS JOIN LATERAL (
      SELECT a.id::text AS "auditRecordId", a.user_id AS "actorId", a.resource_type AS "resourceType",
        to_jsonb(a)->'details'->'narRecord' AS record
      FROM public.audit_logs a
      WHERE a.organization_id = ${organizationId}::uuid AND a.resource_id::text = ${claimId}
        AND a.action = 'nar.decision.proof'
        AND (to_jsonb(a)->'details'->'narRecord'->>'decisionType' = expected.decision_type
          OR to_jsonb(a)->'details'->'narRecord'->>'actionType' = expected.action_type)
      LIMIT 2
    ) AS proof
  `))
}

export async function inspectCanonicalCaseProof(rows: StoredCaseProof[], stage: Stage, scope: { organizationId: string; claimId: string }) {
  const matching = rows.filter((row) => row.stage === stage)
  if (!matching.length) return null
  const unverified = {
    state: 'reconciliation_required', status: 'reconciliation_required', decisionId: null, resubmissionRequired: false,
  } as const
  if (matching.length !== 1) return unverified
  const [{ record, auditRecordId, actorId, resourceType }] = matching
  const spec = proofSpec[stage]
  if (!record || resourceType !== spec.resource || record.resourceType !== spec.resource ||
      record.organizationId !== scope.organizationId || record.resourceId !== scope.claimId ||
      record.decisionType !== CASE_PROOF_TYPES[stage] || record.actionType !== spec.action || record.policyId !== spec.policy ||
      !actorId || record.actorId !== actorId || record.actorType !== 'user' ||
      record.payload?.actor?.id !== actorId || record.payload.actor.type !== 'user' ||
      record.payload.organizationId !== scope.organizationId || record.payload.resourceId !== scope.claimId ||
      record.payload.resourceType !== spec.resource || record.payload.policy?.id !== spec.policy ||
      record.payload.outcome?.status !== 'approved' || record.payload.id !== record.decisionRecordId ||
      !z.guid().safeParse(record.decisionRecordId).success || !z.guid().safeParse(auditRecordId).success ||
      typeof record.seal?.keyId !== 'string' || typeof record.seal?.hash !== 'string' ||
      typeof record.seal?.signature !== 'string' || !(await verifyNarRecord(record)).valid) return unverified
  return { state: 'verified', status: 'recorded', decisionId: record.decisionRecordId, auditRecordId } as const
}
