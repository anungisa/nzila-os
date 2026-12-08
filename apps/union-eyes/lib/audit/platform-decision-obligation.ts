/**
 * Platform NAR decision proofs live in a separate database from the case transaction, so they cannot commit
 * atomically with it. Each governed mutation instead records a proof obligation (a deterministic decision id) in its
 * own transaction; the proof is then settled idempotently: the platform ledger's unique decision_record_id admits
 * one record per obligation, and a failed or interrupted settlement is repaired by any later settlement attempt.
 */
import { createHash } from 'node:crypto'
import { enforceDecision, type DecisionEvaluationResult, type EnforceDecisionRequest } from '@nzila/decision-core'
import { platformDb } from '@nzila/db/platform'
import { auditRecords } from '@nzila/db/schema'
import { eq } from 'drizzle-orm'
import { logger } from '@/lib/logger'
import { createPlatformNarProofAdapter } from './platform-nar-proof'

export const PLATFORM_DECISION_PROOF_SYSTEM = 'platform-nar'

export type PlatformDecisionObligation = { system: typeof PLATFORM_DECISION_PROOF_SYSTEM; decisionId: string }

/** A stable UUID-shaped decision id for one governed act; the same act always yields the same id. */
export function platformDecisionId(decisionType: string, identity: string): string {
  const h = createHash('sha256').update(`ue.platform-decision.v1|${decisionType}|${identity}`).digest('hex')
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

export function platformDecisionObligation(decisionType: string, identity: string): PlatformDecisionObligation {
  return { system: PLATFORM_DECISION_PROOF_SYSTEM, decisionId: platformDecisionId(decisionType, identity) }
}

export function readPlatformDecisionObligation(value: unknown): PlatformDecisionObligation | null {
  const candidate = value as Partial<PlatformDecisionObligation> | null | undefined
  return candidate?.system === PLATFORM_DECISION_PROOF_SYSTEM && typeof candidate.decisionId === 'string'
    ? { system: PLATFORM_DECISION_PROOF_SYSTEM, decisionId: candidate.decisionId } : null
}

export type PlatformDecisionSettlement =
  | { status: 'recorded'; decisionId: string; result: DecisionEvaluationResult }
  | { status: 'already_recorded'; decisionId: string; auditRecordId: string }
  | { status: 'pending'; decisionId: string }

type SettlementRequest = Omit<EnforceDecisionRequest, 'proofAdapter' | 'decisionId' | 'emitAuditPayload'>

async function recordedProof(decisionId: string): Promise<string | null> {
  const [row] = await platformDb.select({ id: auditRecords.id }).from(auditRecords)
    .where(eq(auditRecords.decisionRecordId, decisionId)).limit(1)
  return row?.id ?? null
}

function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: unknown; cause?: { code?: unknown } } | null
  return e?.code === '23505' || e?.cause?.code === '23505'
}

/** Record the obligation's proof at most once. Throws when the proof cannot be recorded. */
export async function ensurePlatformDecisionProof(
  obligation: PlatformDecisionObligation, request: SettlementRequest,
): Promise<Exclude<PlatformDecisionSettlement, { status: 'pending' }>> {
  const { decisionId } = obligation
  const existing = await recordedProof(decisionId)
  if (existing) return { status: 'already_recorded', decisionId, auditRecordId: existing }
  try {
    const result = await enforceDecision({ ...request, decisionId, proofAdapter: createPlatformNarProofAdapter(), emitAuditPayload: true })
    return { status: 'recorded', decisionId, result }
  } catch (error) {
    // A concurrent settlement of the same obligation won the ledger's unique decision id.
    if (!isUniqueViolation(error)) throw error
    const winner = await recordedProof(decisionId)
    if (!winner) throw error
    return { status: 'already_recorded', decisionId, auditRecordId: winner }
  }
}

/** Settle after the business commit: a failure leaves the durable obligation pending for a later settlement. */
export async function settlePlatformDecisionProof(
  obligation: PlatformDecisionObligation, request: SettlementRequest,
): Promise<PlatformDecisionSettlement> {
  try {
    return await ensurePlatformDecisionProof(obligation, request)
  } catch (error) {
    logger.error('Platform decision proof pending after commit', error as Error, {
      decisionId: obligation.decisionId, decisionType: request.decisionType, resourceId: request.resourceId,
    })
    return { status: 'pending', decisionId: obligation.decisionId }
  }
}

/** The client-facing settlement state; a pending obligation is retryable by resubmitting the same act. */
export function proofSettlementStatus(settlement: PlatformDecisionSettlement) {
  return { status: settlement.status === 'pending' ? 'pending' as const : 'recorded' as const, decisionId: settlement.decisionId,
    ...(settlement.status === 'pending' ? { retryable: true } : {}) }
}
