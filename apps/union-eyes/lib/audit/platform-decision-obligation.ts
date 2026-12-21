/**
 * Platform NAR decision proofs live in a separate database from the case transaction, so they cannot commit
 * atomically with it. Each governed mutation instead commits, in its own transaction, an immutable decision envelope:
 * the exact decision authorized at business-transaction time, bound by digest. Settlement seals that envelope into the
 * platform ledger; it never re-evaluates the decision against the policy, authority or registry current at settlement
 * time (CR-12). The ledger's unique decision_record_id admits one record per envelope, and an existing record counts as
 * settlement only when it matches the envelope field for field and the full stored record verifies under a resolved
 * signing key. This verifies the ledger seal; it does not read back or attest the external storage receipt.
 */
import type { DecisionProofSigningLease } from './decision-proof-signing-admission'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { DECISION_DOMAINS, evaluateDecision, getDecisionType, type DecisionEvaluationResult, type DecisionRecord, type EvaluateDecisionRequest } from '@nzila/decision-core'
import { canonicalStringify, verifyNarAzureObject } from '@nzila/nar'
import { platformDb } from '@nzila/db/platform'
import { auditRecords } from '@nzila/db/schema'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { logger } from '@/lib/logger'
import { createPlatformNarProofAdapter, NarChainReconciliationRequiredError } from './platform-nar-proof'
import { authenticatePlatformNarRow, type PlatformLedgerRow } from './platform-nar-record'

export const PLATFORM_DECISION_PROOF_SYSTEM = 'platform-nar'
export const PLATFORM_DECISION_ENVELOPE_VERSION = 'ue.platform-decision-envelope.v1'

export type PlatformDecisionObligation = { system: typeof PLATFORM_DECISION_PROOF_SYSTEM; decisionId: string }

export type PlatformDecisionEnvelope = PlatformDecisionObligation & {
  version: typeof PLATFORM_DECISION_ENVELOPE_VERSION
  decisionType: string
  actionType: string
  /** The authorized decision exactly as evaluated inside the business transaction; carries no proof. */
  decision: DecisionRecord
  /** sha256(canonicalStringify(decision.input)) — identical to the NAR record's inputHash. */
  inputDigest: string
  /** sha256(canonicalStringify(decision.outcome)) — identical to the NAR record's outcomeHash. */
  outcomeDigest: string
  provenance: { operation: string; identity: string }
  envelopeDigest: string
}

/** A stable UUID-shaped decision id for one governed act; the same act always yields the same id. */
export function platformDecisionId(decisionType: string, identity: string): string {
  const h = createHash('sha256').update(`ue.platform-decision.v1|${decisionType}|${identity}`).digest('hex')
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

export function platformDecisionObligation(decisionType: string, identity: string): PlatformDecisionObligation {
  return { system: PLATFORM_DECISION_PROOF_SYSTEM, decisionId: platformDecisionId(decisionType, identity) }
}

const sha256 = (value: unknown) => createHash('sha256').update(canonicalStringify(value)).digest('hex')

function envelopeDigest(envelope: Omit<PlatformDecisionEnvelope, 'envelopeDigest'>): string {
  return createHash('sha256').update(`${PLATFORM_DECISION_ENVELOPE_VERSION}|${canonicalStringify(envelope)}`).digest('hex')
}

export class PlatformDecisionNotAuthorized extends Error {
  constructor(readonly evaluation: ReturnType<typeof evaluateDecision>) { super('UE_PLATFORM_DECISION_NOT_AUTHORIZED') }
}

/**
 * Evaluate the governed act with the authority the caller's transaction has verified and, only when approved, freeze
 * the resulting decision into an envelope the caller commits with its business mutation. A refusal throws with the
 * non-finalized evaluation so the caller can roll back and record the refusal under its own semantics.
 */
export function authorizePlatformDecision(
  decisionType: string,
  identity: string,
  request: Omit<EvaluateDecisionRequest, 'decisionId' | 'decisionType'> & { actionType: string },
  provenance: { operation: string },
): PlatformDecisionEnvelope {
  const obligation = platformDecisionObligation(decisionType, identity)
  const evaluation = evaluateDecision({ ...request, decisionType, decisionId: obligation.decisionId })
  if (!evaluation.allowed || evaluation.decision.outcome.status !== 'approved') throw new PlatformDecisionNotAuthorized(evaluation)
  const decision = JSON.parse(JSON.stringify(evaluation.decision)) as DecisionRecord
  const body: Omit<PlatformDecisionEnvelope, 'envelopeDigest'> = {
    ...obligation, version: PLATFORM_DECISION_ENVELOPE_VERSION, decisionType: evaluation.decisionType,
    actionType: request.actionType, decision, inputDigest: sha256(decision.input), outcomeDigest: sha256(decision.outcome),
    provenance: { operation: provenance.operation, identity },
  }
  return { ...body, envelopeDigest: envelopeDigest(body) }
}

export type EnvelopeRead =
  | { kind: 'envelope'; envelope: PlatformDecisionEnvelope }
  | { kind: 'legacy'; obligation: PlatformDecisionObligation }
  | { kind: 'tampered'; decisionId: string | null; reason: string }
  | { kind: 'none' }

const digest = z.string().regex(/^[0-9a-f]{64}$/)
const identifier = z.string().min(1)
const obligationShape = z.strictObject({ system: z.literal(PLATFORM_DECISION_PROOF_SYSTEM), decisionId: z.guid() })
const envelopeShape = obligationShape.extend({
  version: z.literal(PLATFORM_DECISION_ENVELOPE_VERSION), decisionType: identifier, actionType: identifier,
  decision: z.strictObject({
    id: z.guid(), organizationId: identifier, domain: z.enum(DECISION_DOMAINS), resourceType: identifier,
    resourceId: identifier, createdAt: z.iso.datetime({ offset: true }),
    actor: z.strictObject({ id: identifier, type: z.enum(['user', 'system', 'api']), role: identifier.optional(), authorityScope: z.array(identifier).optional() }),
    input: z.record(z.string(), z.json()),
    policy: z.strictObject({ id: identifier, version: identifier, domain: identifier }),
    outcome: z.strictObject({
      status: z.enum(['approved', 'rejected', 'pending', 'escalated']),
      reasonCode: z.string().optional(), explanationTrace: z.array(z.string()).optional(),
    }),
  }),
  inputDigest: digest, outcomeDigest: digest, envelopeDigest: digest,
  provenance: z.strictObject({ operation: identifier, identity: identifier }),
})

/** Read a committed envelope and verify every digest; a mismatch is reported, never repaired or re-derived. */
export function readPlatformDecisionEnvelope(value: unknown): EnvelopeRead {
  if (!value || typeof value !== 'object' || !('system' in value) || value.system !== PLATFORM_DECISION_PROOF_SYSTEM) return { kind: 'none' }
  const legacy = obligationShape.safeParse(value)
  if (legacy.success) return { kind: 'legacy', obligation: legacy.data }
  const decisionId = 'decisionId' in value && z.guid().safeParse(value.decisionId).success ? String(value.decisionId) : null
  if ('version' in value && value.version !== PLATFORM_DECISION_ENVELOPE_VERSION) return { kind: 'tampered', decisionId, reason: 'ENVELOPE_VERSION_UNKNOWN' }
  const parsed = envelopeShape.safeParse(value)
  if (!parsed.success) return { kind: 'tampered', decisionId, reason: 'ENVELOPE_SCHEMA_INVALID' }
  const { envelopeDigest: recorded, ...body } = parsed.data
  if (body.decision.id !== decisionId || platformDecisionId(body.decisionType, body.provenance.identity) !== decisionId) {
    return { kind: 'tampered', decisionId, reason: 'DECISION_ID_MISMATCH' }
  }
  if (body.inputDigest !== sha256(body.decision.input)) return { kind: 'tampered', decisionId, reason: 'INPUT_DIGEST_MISMATCH' }
  if (body.outcomeDigest !== sha256(body.decision.outcome)) return { kind: 'tampered', decisionId, reason: 'OUTCOME_DIGEST_MISMATCH' }
  if (body.decision.outcome.status !== 'approved') return { kind: 'tampered', decisionId, reason: 'OUTCOME_NOT_APPROVED' }
  if (recorded !== envelopeDigest(body)) return { kind: 'tampered', decisionId, reason: 'ENVELOPE_DIGEST_MISMATCH' }
  return { kind: 'envelope', envelope: parsed.data }
}

export type PlatformDecisionSettlement =
  | { status: 'recorded'; decisionId: string; result: Pick<DecisionEvaluationResult, 'decision'> }
  | { status: 'already_recorded'; decisionId: string; auditRecordId: string; decision: DecisionRecord; sealVerification: 'current_key' | 'historical_key' }
  | { status: 'pending'; decisionId: string }
  | { status: 'reconciliation_required'; decisionId: string | null; reason: string; mismatches?: readonly string[] }

/** Refuse a valid-looking envelope copied into another action, case, or tenant's metadata. */
export function platformDecisionCaseConflict(value: unknown, scope: {
  organizationId: string; claimId: string; decisionType: string
}): PlatformDecisionSettlement | null {
  const read = readPlatformDecisionEnvelope(value)
  if (read.kind !== 'envelope') return null
  const e = read.envelope
  if (e.decision.organizationId === scope.organizationId && e.decision.resourceId === scope.claimId && e.decisionType === scope.decisionType) return null
  return { status: 'reconciliation_required', decisionId: null, reason: 'CASE_ENVELOPE_BINDING_MISMATCH' }
}

async function recordedProof(decisionId: string): Promise<PlatformLedgerRow | null> {
  const [row] = await platformDb.select().from(auditRecords).where(eq(auditRecords.decisionRecordId, decisionId)).limit(1)
  return row ?? null
}

/** Compare the exact committed decision, then authenticate the full canonical ledger record. */
export async function ledgerRecordMismatches(
  row: PlatformLedgerRow, envelope: PlatformDecisionEnvelope,
): ReturnType<typeof authenticatePlatformNarRow> {
  const d = envelope.decision
  const expected: Record<string, unknown> = {
    decisionRecordId: envelope.decisionId, organizationId: d.organizationId, resourceType: d.resourceType,
    resourceId: d.resourceId, actorId: d.actor.id, actorType: d.actor.type, decisionType: envelope.decisionType,
    actionType: envelope.actionType, policyId: d.policy.id, policyVersion: d.policy.version,
    inputHash: envelope.inputDigest, outcomeHash: envelope.outcomeDigest,
  }
  const mismatches = Object.entries(expected)
    .filter(([key, value]) => (row as Record<string, unknown>)[key] !== value).map(([key]) => key)
  if (!isDeepStrictEqual(row.payload, d)) mismatches.push('payload')
  return mismatches.length ? { mismatches } : authenticatePlatformNarRow(row)
}

async function verifiedExisting(
  row: PlatformLedgerRow, envelope: PlatformDecisionEnvelope, requireProviderObject = false,
): Promise<Exclude<PlatformDecisionSettlement, { status: 'pending' }>> {
  const { mismatches, keyStatus, record } = await ledgerRecordMismatches(row, envelope)
  if (mismatches.length > 0 || !keyStatus || keyStatus === 'unavailable') {
    logger.error('Platform decision ledger record conflicts with its committed envelope', undefined, {
      decisionId: envelope.decisionId, mismatches,
    })
    const reason = keyStatus === 'unavailable' && mismatches.every((field) => field === 'keyId')
      ? 'LEDGER_SIGNING_KEY_UNAVAILABLE' : 'LEDGER_RECORD_CONFLICT'
    return { status: 'reconciliation_required', decisionId: envelope.decisionId, reason, mismatches }
  }
  if (requireProviderObject) {
    if (!record) throw new Error('UE_NAR_AUTHENTICATED_RECORD_REQUIRED')
    const storage = row.narV2Envelope
      ? await (await import('./nar-prepared-runtime')).verifyGovernedPreparedProvider(row.narV2Envelope as import('@nzila/nar').NarV2RecordEnvelope)
      : await verifyNarAzureObject(record)
    if (storage.status !== 'verified') {
      logger.error('Registered proof provider verification did not pass', undefined, { decisionId: envelope.decisionId, reason: storage.reason })
      const reason = storage.status === 'unavailable' && storage.reason !== 'LEDGER_SIGNING_KEY_UNAVAILABLE'
        ? 'PROVIDER_OBJECT_UNAVAILABLE' : storage.reason
      return { status: 'reconciliation_required', decisionId: envelope.decisionId, reason }
    }
  }
  return { status: 'already_recorded', decisionId: envelope.decisionId, auditRecordId: row.id, decision: envelope.decision, sealVerification: keyStatus }
}

function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: unknown; cause?: { code?: unknown } } | null
  return e?.code === '23505' || e?.cause?.code === '23505'
}

/** Structured provider/driver signals only. Error text is neither authority nor
 * proof of a transport outage. A fatal nested cause wins over an outer outage.
 */
function settlementFailureReason(error: unknown): string {
  const seen = new Set<unknown>()
  let cursor = error, providerUnavailable = false, ledgerUnavailable = false
  const transientSql = new Set(['08000','08001','08003','08006','08007','40001','40P01','53300','53400','55P03','57P01','57P02','57P03'])
  for (let depth = 0; cursor && typeof cursor === 'object'; depth++) {
    if (depth >= 5 || seen.has(cursor)) return 'PROOF_SETTLEMENT_FAILURE_UNCLASSIFIED'
    seen.add(cursor)
    const current = cursor as { code?: unknown; statusCode?: unknown; cause?: unknown; name?: unknown }
    if(current.name==='NarExactCredentialError' && current.code==='NAR_EXACT_CREDENTIAL_UNAVAILABLE')return 'LEDGER_SIGNING_KEY_UNAVAILABLE'
    if(current.name==='NarPreparedSettlementError' && typeof current.code==='string' && /^(PROVIDER_OBJECT_[A-Z_]+|LEDGER_SIGNING_KEY_UNAVAILABLE|LEDGER_READ_UNAVAILABLE)$/.test(current.code)) return current.code
    if (current.name === 'DecisionProofSigningAdmissionError') return 'PROOF_SETTLEMENT_AUTHORITY_REFUSED'
    if (typeof current.statusCode === 'number') {
      if ([408,429,500,502,503,504].includes(current.statusCode)) providerUnavailable = true
      else return 'PROOF_SETTLEMENT_PROVIDER_REFUSED'
    }
    if (typeof current.code === 'string' && /^[0-9A-Z]{5}$/.test(current.code)) {
      if (!transientSql.has(current.code)) return 'PROOF_SETTLEMENT_LEDGER_REFUSED'
      ledgerUnavailable = true
    }
    cursor = current.cause
  }
  return providerUnavailable ? 'PROVIDER_OBJECT_UNAVAILABLE'
    : ledgerUnavailable ? 'LEDGER_READ_UNAVAILABLE' : 'PROOF_SETTLEMENT_FAILURE_UNCLASSIFIED'
}

/** Private signing path; the adapter independently verifies the immutable producer row and current worker lease. */
async function ensurePlatformDecisionProof(envelope: PlatformDecisionEnvelope, lease?: DecisionProofSigningLease): Promise<Exclude<PlatformDecisionSettlement, { status: 'pending' }>> {
  const existing = await recordedProof(envelope.decisionId)
  if (existing) return verifiedExisting(existing, envelope, true)
  const entry = getDecisionType(envelope.decisionType)
  if (!entry) return { status: 'reconciliation_required', decisionId: envelope.decisionId, reason: 'DECISION_TYPE_UNREGISTERED' }
  const decision = JSON.parse(JSON.stringify(envelope.decision)) as DecisionRecord
  try {
    decision.proof = await createPlatformNarProofAdapter(lease).createProof(decision, {
      decisionType: envelope.decisionType, actionType: envelope.actionType, entry,
    })
    return { status: 'recorded', decisionId: envelope.decisionId, result: { decision } }
  } catch (error) {
    if (error instanceof NarChainReconciliationRequiredError) {
      return { status: 'reconciliation_required', decisionId: envelope.decisionId, reason: error.code, mismatches: [error.issue] }
    }
    // A concurrent settlement of the same envelope won the ledger's unique decision id; verify what it wrote.
    if (!isUniqueViolation(error)) throw error
    const winner = await recordedProof(envelope.decisionId)
    if (!winner) throw error
    return verifiedExisting(winner, envelope, true)
  }
}

/**
 * Settle a committed obligation. Structured outages remain bounded worker retries;
 * unknown, integrity and authority failures require reconciliation. Historical
 * metadata never supplies new authorization.
 */
export async function settlePlatformDecisionProof(committed: unknown, lease?: DecisionProofSigningLease): Promise<PlatformDecisionSettlement | null> {
  const read = readPlatformDecisionEnvelope(committed)
  if (read.kind === 'none') return null
  if (read.kind === 'legacy') return { status: 'reconciliation_required', decisionId: read.obligation.decisionId, reason: 'LEGACY_OBLIGATION_WITHOUT_ENVELOPE' }
  if (read.kind === 'tampered') {
    logger.error('Committed platform decision envelope failed verification', undefined, { decisionId: read.decisionId, reason: read.reason })
    return { status: 'reconciliation_required', decisionId: read.decisionId, reason: read.reason }
  }
  if (!lease) {
    const observed = await inspectPlatformDecisionProof(committed, { requireProviderObject: true })
    return observed?.status === 'pending'
      ? { status: 'reconciliation_required', decisionId: read.envelope.decisionId, reason: 'UNAUTHENTICATED_METADATA_WITHOUT_LEDGER_RECORD' }
      : observed
  }
  try {
    return await ensurePlatformDecisionProof(read.envelope, lease)
  } catch (error) {
    if (error instanceof Error && error.name === 'DecisionProofSigningAdmissionError') {
      return { status: 'reconciliation_required', decisionId: read.envelope.decisionId, reason: error.message }
    }
    const reason = settlementFailureReason(error)
    logger.error('Platform decision proof settlement requires reconciliation', undefined, {
      decisionId: read.envelope.decisionId, reason,
    })
    return { status: 'reconciliation_required', decisionId: read.envelope.decisionId, reason }
  }
}

export type EvidenceState = 'verified' | 'pending' | 'reconciliation_required'

/** The client-facing evidence state. Neither non-verified state ever asks the member to resubmit. */
export function proofSettlementStatus(settlement: PlatformDecisionSettlement) {
  const state: EvidenceState = settlement.status === 'recorded' || settlement.status === 'already_recorded' ? 'verified'
    : settlement.status === 'pending' ? 'pending' : 'reconciliation_required'
  return {
    state, status: state === 'verified' ? 'recorded' as const : state, decisionId: settlement.decisionId,
    ...(settlement.status === 'already_recorded' ? { auditRecordId: settlement.auditRecordId } : {}),
    ...(state === 'verified' ? {} : { resubmissionRequired: false }),
  }
}

/** The authorized decision behind a settlement, whichever settlement attempt wrote the ledger record. */
export function settledDecision(settlement: PlatformDecisionSettlement): DecisionRecord | null {
  if (settlement.status === 'recorded') return settlement.result.decision
  if (settlement.status === 'already_recorded') return settlement.decision
  return null
}

/**
 * Read-only evidence status of a committed envelope: never seals, never re-authorizes. A ledger record found for the
 * decision is still verified against the envelope. Durable registry readback additionally requires the provider object.
 */
export async function inspectPlatformDecisionProof(
  committed: unknown, options?: { requireProviderObject: boolean },
): Promise<PlatformDecisionSettlement | null> {
  const read = readPlatformDecisionEnvelope(committed)
  if (read.kind === 'none') return null
  if (read.kind === 'legacy') return { status: 'reconciliation_required', decisionId: read.obligation.decisionId, reason: 'LEGACY_OBLIGATION_WITHOUT_ENVELOPE' }
  if (read.kind === 'tampered') return { status: 'reconciliation_required', decisionId: read.decisionId, reason: read.reason }
  const { decisionId } = read.envelope
  let row: PlatformLedgerRow | null
  try {
    row = await recordedProof(decisionId)
  } catch (error) {
    const reason = settlementFailureReason(error)
    logger.error('Platform decision ledger inspection requires reconciliation', undefined, { decisionId, reason })
    return reason === 'LEDGER_READ_UNAVAILABLE' && !options?.requireProviderObject
      ? { status: 'pending', decisionId }
      : { status: 'reconciliation_required', decisionId, reason }
  }
  return row ? verifiedExisting(row, read.envelope, options?.requireProviderObject) : { status: 'pending', decisionId }
}
