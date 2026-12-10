import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { verifyNarRecord, type NarRecord } from '@nzila/nar'
import { databaseResultRows } from '@/lib/db/result-rows'
import type { RLSTx } from '@/lib/db/with-rls-context'

export const ESCALATION_RECEIPT_VERSION = 'ue.case.escalation-receipt.v1'
const operation = z.object({
  auditId: z.guid(),
  actorId: z.string().min(1),
  recordedAt: z.iso.datetime({ offset: true }),
  decisionId: z.guid(),
  receiptVersion: z.literal(ESCALATION_RECEIPT_VERSION),
  grievanceId: z.guid(),
  grievanceNumber: z.string().min(1),
  formalStatus: z.enum(['draft', 'filed']),
})

/** Call only after current case-internal authority and the real governed same-ID mirror are established. */
export async function readCanonicalEscalationReceiptIn(tx: RLSTx, scope: { organizationId: string; claimId: string }) {
  const { organizationId, claimId } = scope
  const rows = databaseResultRows<Record<string, unknown>>(await tx.execute(sql`SELECT
      id::text AS "auditId", user_id AS "actorId", to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "recordedAt",
      details->>'escalationDecisionId' AS "decisionId", details->>'receiptVersion' AS "receiptVersion",
      details->>'grievanceId' AS "grievanceId", details->>'grievanceNumber' AS "grievanceNumber",
      details->>'formalStatus' AS "formalStatus"
    FROM public.audit_logs WHERE organization_id = ${organizationId}::uuid AND resource_type = 'claims'
      AND resource_id = ${claimId} AND action = 'case.escalate_to_grievance' LIMIT 2`))
  if (rows.length !== 1) return null
  const receipt = operation.safeParse(rows[0])
  if (!receipt.success || receipt.data.grievanceId !== claimId) return null

  const proofs = databaseResultRows<{ id: string; record: NarRecord | null }>(await tx.execute(sql`SELECT id::text, details->'narRecord' AS record
    FROM public.audit_logs WHERE organization_id = ${organizationId}::uuid AND action = 'nar.decision.proof'
      AND resource_id = ${claimId} AND user_id = ${receipt.data.actorId}
      AND details->'narRecord'->>'decisionRecordId' = ${receipt.data.decisionId} LIMIT 2`))
  if (proofs.length !== 1) return null
  const [proof] = proofs
  return { scope, receipt: receipt.data, proof }
}

type ReceiptReadback = Awaited<ReturnType<typeof readCanonicalEscalationReceiptIn>>

/** Authenticate the selected immutable proof; do not return its potentially sensitive payload to the caller. */
export async function verifyCanonicalEscalationReceipt(readback: ReceiptReadback) {
  if (!readback) return null
  const { scope, receipt, proof } = readback
  const record = proof.record
  if (!record || record.organizationId !== scope.organizationId || record.resourceId !== scope.claimId ||
      record.actorId !== receipt.actorId || record.decisionType !== 'union.case.escalated' ||
      record.actionType !== 'case:escalate' || record.policyId !== 'labour.case.escalation' ||
      record.decisionRecordId !== receipt.decisionId || record.payload?.id !== receipt.decisionId ||
      record.payload?.actor?.id !== receipt.actorId || record.payload?.organizationId !== scope.organizationId ||
      record.payload?.resourceId !== scope.claimId || record.payload?.policy?.id !== record.policyId ||
      record.payload?.outcome?.status !== 'approved' || typeof record.seal?.keyId !== 'string' ||
      typeof record.seal?.hash !== 'string' || typeof record.seal?.signature !== 'string' ||
      !z.guid().safeParse(proof.id).success) return null
  const input = z.object({
    caseId: z.literal(scope.claimId), grievanceId: z.literal(receipt.grievanceId),
    grievanceNumber: z.literal(receipt.grievanceNumber), formalStatus: z.literal(receipt.formalStatus),
  }).safeParse(record.payload.input)
  if (!input.success || !(await verifyNarRecord(record)).valid) return null
  return {
    auditId: receipt.auditId, decisionId: receipt.decisionId, proofAuditId: proof.id,
    grievanceId: receipt.grievanceId, grievanceNumber: receipt.grievanceNumber,
    formalStatus: receipt.formalStatus, recordedAt: receipt.recordedAt,
  }
}
