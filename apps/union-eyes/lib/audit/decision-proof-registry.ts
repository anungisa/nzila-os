import { randomUUID } from 'node:crypto'
import type { SqlExecutor } from '@/lib/authority/store/executor'
import { z } from 'zod'
import { sql } from 'drizzle-orm'
import { claims } from '@/db/schema/claims-schema'
import {
  inspectPlatformDecisionProof,
  readPlatformDecisionEnvelope,
  settlePlatformDecisionProof,
  type PlatformDecisionEnvelope,
  type PlatformDecisionSettlement,
} from './platform-decision-obligation'

const DECISIONS = { intake: 'union.grievance.intake.submitted', escalation: 'union.case.escalated' } as const
type Operation = keyof typeof DECISIONS
export type PlatformProofOperation = Operation
type WorkerTransaction = <T>(work: (executor: SqlExecutor) => Promise<T>) => Promise<T>
type Leased = {
  decisionId: string
  organizationId: string
  claimId: string
  operation: Operation
  actorId: string
  envelope: unknown
  digest: string
  attempts: number
  leaseId: string
}

export function boundEnvelope(
  value: unknown,
  expected: { organizationId: string; claimId: string; operation: Operation; actorId: string; decisionId?: string; digest?: string },
): PlatformDecisionEnvelope | null {
  const parsed = readPlatformDecisionEnvelope(value)
  if (parsed.kind !== 'envelope') return null
  const e = parsed.envelope
  return e.decision.organizationId === expected.organizationId && e.decision.resourceId === expected.claimId &&
    e.decision.actor.type === 'user' && e.decision.actor.id === expected.actorId && e.decisionType === DECISIONS[expected.operation] &&
    (expected.decisionId === undefined || expected.decisionId === e.decisionId) &&
    (expected.digest === undefined || expected.digest === e.envelopeDigest) ? e : null
}

/** Call inside the open business transaction, after writing the bound case mutation. */
export async function enqueueDecisionProof(
  tx: SqlExecutor, scope: { organizationId: string; claimId: string; operation: Operation; actorId: string }, value: unknown,
): Promise<void> {
  const envelope = boundEnvelope(value, scope)
  if (!envelope) throw new Error('UE_DECISION_PROOF_OBLIGATION_BINDING_INVALID')
  await tx.query(`INSERT INTO public.ue_decision_proof_obligations
    (decision_id, organization_id, claim_id, operation, actor_id, envelope, envelope_sha256)
    VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::jsonb, $7)`,
  [envelope.decisionId, scope.organizationId, scope.claimId, scope.operation, scope.actorId, JSON.stringify(envelope), envelope.envelopeDigest])
}

type RegisteredProof = Omit<Leased, 'attempts' | 'leaseId'> & {
  status: 'pending' | 'processing' | 'settled' | 'quarantined'
  auditRecordId: string | null
}

async function recoveryInventoryAvailable(tx: SqlExecutor) {
  const { rows: [row] } = await tx.query<{ present: number }>(`SELECT (
    (to_regclass('public.ue_decision_proof_recovery_inventory') IS NOT NULL)::int+
    (to_regclass('public.ue_decision_proof_recovery_requests') IS NOT NULL)::int+
    (to_regclass('public.ue_decision_proof_recovery_attempts') IS NOT NULL)::int+
    (to_regclass('public.ue_decision_proof_attempt_events') IS NOT NULL)::int) AS present`)
  if (!row || ![0,4].includes(row.present)) throw new Error('UE_DECISION_PROOF_RECOVERY_FAMILY_INCOMPLETE')
  return row.present === 4
}

function retryableProofFailure(result: Extract<PlatformDecisionSettlement, { status: 'reconciliation_required' }>) {
  if (result.reason === 'PROVIDER_OBJECT_UNAVAILABLE' || result.reason === 'LEDGER_READ_UNAVAILABLE') return result.reason
  if (result.reason === 'LEDGER_SIGNING_KEY_UNAVAILABLE' ||
      (result.reason === 'NAR_CHAIN_RECONCILIATION_REQUIRED' && result.mismatches?.length === 1 &&
        result.mismatches[0] === 'tip_key_unavailable')) return 'HISTORICAL_SIGNING_KEY_UNAVAILABLE'
  return null
}

/** Call with worker authority only for an already-authorized case. No broad tenant read grant is needed. */
export async function readDecisionProofRegistrations(tx: SqlExecutor, organizationId: string, claimId: string, operation?: PlatformProofOperation) {
  const recovery = await recoveryInventoryAvailable(tx)
  const { rows } = await tx.query<RegisteredProof>(`SELECT
    o.decision_id AS "decisionId", o.organization_id AS "organizationId", o.claim_id AS "claimId",
    o.operation, o.actor_id AS "actorId", o.envelope, o.envelope_sha256 AS digest,
    ${recovery ? 'p.status,p.audit_record_id' : 'o.status,o.audit_record_id'} AS "auditRecordId"
    FROM public.ue_decision_proof_obligations o ${recovery ? 'JOIN public.ue_decision_proof_recovery_inventory p ON p.decision_id=o.decision_id AND p.organization_id=o.organization_id' : ''}
    WHERE o.organization_id = $1::uuid AND o.claim_id = $2::uuid
      AND ($3::text IS NULL OR o.operation = $3::text)
    ORDER BY o.operation`, [organizationId, claimId, operation ?? null])
  return rows
}

export async function inspectDecisionProofRegistration(row: RegisteredProof): Promise<PlatformDecisionSettlement> {
  const recon = (reason: string): PlatformDecisionSettlement =>
    ({ status: 'reconciliation_required', decisionId: row.decisionId, reason })
  const envelope = boundEnvelope(row.envelope, row)
  if (!envelope) return recon('OBLIGATION_BINDING_INVALID')
  if (row.status === 'quarantined') return recon('OBLIGATION_QUARANTINED')
  const result = await inspectPlatformDecisionProof(envelope, { requireProviderObject: true })
  if (!result || result.decisionId !== row.decisionId) return recon('OBLIGATION_VERIFICATION_ID_MISMATCH')
  if (result.status === 'reconciliation_required') {
    return retryableProofFailure(result) ? { status: 'pending', decisionId: row.decisionId } : result
  }
  if (row.status === 'settled' && (result.status !== 'already_recorded' || result.auditRecordId !== row.auditRecordId)) {
    return recon('OBLIGATION_SETTLEMENT_RECEIPT_CONFLICT')
  }
  return result
}

/** Remove only registered stages; a claim can still have a different, historically unregistered obligation. */
export function unregisteredDecisionProofMetadata() {
  return sql<Record<string, unknown> | null>`(${claims.metadata} - ARRAY(
    SELECT CASE o.operation WHEN 'intake' THEN 'decision_proof' ELSE 'escalationDecisionProof' END
    FROM public.ue_decision_proof_obligations o
    WHERE o.organization_id = ${claims.organizationId} AND o.claim_id = ${claims.claimId}
  ))`
}

/** Age-independent inventory, not a claim that every legacy envelope is unsettled or trustworthy. */
export async function readLegacyDecisionProofInventory(tx: SqlExecutor) {
  const { rows: [row] } = await tx.query<{ operations: number; oldestClaimCreatedAt: string | null }>(
    `SELECT count(*)::int AS operations, min(c.created_at)::text AS "oldestClaimCreatedAt" ${legacyDecisionProofSource}`)
  if (!row) throw new Error('UE_DECISION_PROOF_LEGACY_INVENTORY_UNAVAILABLE')
  return row
}

/** An exit reviewer needs scoped counts, not authorization histories or decision envelopes. */
export async function readOrganizationDecisionProofExitInventory(tx: SqlExecutor, organizationId: string) {
  const source = await recoveryInventoryAvailable(tx) ? 'ue_decision_proof_recovery_inventory' : 'ue_decision_proof_obligations'
  const { rows: [row] } = await tx.query<{
    registeredPending: number; registeredProcessing: number; registeredQuarantined: number; legacyReferences: number
  }>(`SELECT
      (count(*) FILTER (WHERE status = 'pending'))::int AS "registeredPending",
      (count(*) FILTER (WHERE status = 'processing'))::int AS "registeredProcessing",
      (count(*) FILTER (WHERE status = 'quarantined'))::int AS "registeredQuarantined",
      (SELECT count(*)::int ${legacyDecisionProofSource} AND c.organization_id = $1::uuid) AS "legacyReferences"
    FROM public.${source} WHERE organization_id = $1::uuid AND status <> 'settled'`, [organizationId])
  if (!row) throw new Error('UE_DECISION_PROOF_EXIT_INVENTORY_UNAVAILABLE')
  return row
}

const legacyDecisionProofSource = `
  FROM public.claims c CROSS JOIN (VALUES ('intake', 'decision_proof'), ('escalation', 'escalationDecisionProof')) AS source(operation, key)
  WHERE c.metadata ? source.key AND NOT EXISTS (
    SELECT 1 FROM public.ue_decision_proof_obligations o
    WHERE o.organization_id = c.organization_id AND o.claim_id = c.claim_id AND o.operation = source.operation
  )`
const legacyCommittedValue = `CASE WHEN jsonb_typeof(c.metadata) = 'object' THEN c.metadata->source.key ELSE c.metadata END`
const legacyCursor = z.strictObject({ claimId: z.guid(), operation: z.enum(['intake', 'escalation']) })
type LegacyCursor = z.infer<typeof legacyCursor>
type LegacySource = LegacyCursor & { organizationId: string | null; committed: unknown; inputDigest: string }

/** Recheck the exact still-unregistered source before persisting a historical observation. */
export async function readLegacyDecisionProofSource(tx: SqlExecutor, source: LegacyCursor) {
  const bound = legacyCursor.parse({ claimId: source.claimId, operation: source.operation })
  const { rows } = await tx.query<LegacySource>(`SELECT
    c.claim_id AS "claimId", c.organization_id AS "organizationId", source.operation, ${legacyCommittedValue} AS committed,
    encode(sha256(convert_to((${legacyCommittedValue})::text, 'UTF8')), 'hex') AS "inputDigest"
    ${legacyDecisionProofSource} AND c.claim_id = $1::uuid AND source.operation = $2::text`, [bound.claimId, bound.operation])
  return rows[0] ?? null
}

/** Scan an authorized worker snapshot in fixed case/stage order, including explicit nulls and malformed values. */
export async function readLegacyDecisionProofPage(tx: SqlExecutor, after: LegacyCursor | null, limit: number) {
  const take = WORKER_LIMIT.parse(limit)
  const cursor = legacyCursor.nullable().parse(after)
  const { rows } = await tx.query<LegacySource>(`SELECT
    c.claim_id AS "claimId", c.organization_id AS "organizationId", source.operation, ${legacyCommittedValue} AS committed,
    encode(sha256(convert_to((${legacyCommittedValue})::text, 'UTF8')), 'hex') AS "inputDigest"
    ${legacyDecisionProofSource}
    AND ($1::uuid IS NULL OR (c.claim_id, source.operation) > ($1::uuid, $2::text))
    ORDER BY c.claim_id, source.operation LIMIT $3`, [cursor?.claimId ?? null, cursor?.operation ?? null, take + 1])
  const page = rows.slice(0, take)
  const last = page[page.length - 1]
  return {
    rows: page,
    next: last && rows.length > take ? { claimId: last.claimId, operation: last.operation } : null,
  }
}

type HistoricalEvidenceOutcome =
  | 'verified_existing_settlement'
  | 'missing_original_authorization'
  | 'ledger_record_conflict'
  | 'invalid_envelope'
  | 'verification_material_unavailable'
  | 'provider_verification_unresolved'
  | 'ledger_verification_unresolved'

/** Read-only classification. An unkeyed envelope alone is never evidence of original authorization. */
export async function inspectLegacyDecisionProofEvidence(
  { committed, ...source }: LegacySource, inspect: typeof inspectPlatformDecisionProof = inspectPlatformDecisionProof,
) {
  const parsed = readPlatformDecisionEnvelope(committed)
  const summarize = (outcome: HistoricalEvidenceOutcome, reason: string, decisionId: string | null = null, auditRecordId: string | null = null) =>
    ({ ...source, outcome, reason, decisionId, auditRecordId, admitsEnrollment: false as const })
  if (parsed.kind === 'legacy') {
    return summarize('missing_original_authorization', 'LEGACY_OBLIGATION_WITHOUT_ENVELOPE', parsed.obligation.decisionId)
  }
  if (parsed.kind === 'none') return summarize('invalid_envelope', 'OBLIGATION_NOT_RECOGNIZED')
  if (parsed.kind === 'tampered') return summarize('invalid_envelope', parsed.reason, parsed.decisionId)
  const envelope = parsed.envelope
  if (!source.organizationId || !boundEnvelope(envelope, { ...source, organizationId: source.organizationId, actorId: envelope.decision.actor.id })) {
    return summarize('invalid_envelope', 'OBLIGATION_BINDING_INVALID')
  }
  const evidence = await inspect(envelope, { requireProviderObject: true })
  if (!evidence || evidence.decisionId !== envelope.decisionId || evidence.status === 'recorded') {
    return summarize('ledger_record_conflict', 'OBLIGATION_VERIFICATION_ID_MISMATCH', envelope.decisionId)
  }
  if (evidence.status === 'pending') {
    return summarize('missing_original_authorization', 'UNAUTHENTICATED_METADATA_WITHOUT_LEDGER_RECORD', envelope.decisionId)
  }
  if (evidence.status === 'already_recorded') {
    return z.guid().safeParse(evidence.auditRecordId).success
      ? summarize('verified_existing_settlement', 'LEDGER_AND_PROVIDER_MATCH', envelope.decisionId, evidence.auditRecordId)
      : summarize('ledger_record_conflict', 'PROOF_SETTLEMENT_RECEIPT_INVALID', envelope.decisionId)
  }
  const outcome = evidence.reason === 'LEDGER_SIGNING_KEY_UNAVAILABLE' ? 'verification_material_unavailable'
    : evidence.reason === 'LEDGER_READ_UNAVAILABLE' ? 'ledger_verification_unresolved'
    : evidence.reason.startsWith('PROVIDER_OBJECT_') ? 'provider_verification_unresolved' : 'ledger_record_conflict'
  return summarize(outcome, evidence.reason, envelope.decisionId)
}

const MAX_ATTEMPTS = 12
const leaseSeconds = 300
const WORKER_LIMIT = z.number().int().min(1).max(200)
const failureCode = z.string().regex(/^[A-Z0-9_]{1,96}$/)

async function claimDue(tx: SqlExecutor): Promise<Leased | null> {
  const leaseId = randomUUID()
  const { rows } = await tx.query<Leased>(`WITH candidate AS (
    SELECT decision_id FROM public.ue_decision_proof_obligations
    WHERE (status = 'pending' AND next_attempt_at <= statement_timestamp())
       OR (status = 'processing' AND attempts < 12 AND lease_expires_at <= statement_timestamp())
    ORDER BY CASE WHEN status = 'pending' THEN next_attempt_at ELSE lease_expires_at END, created_at, decision_id
    FOR UPDATE SKIP LOCKED LIMIT 1
  ) UPDATE public.ue_decision_proof_obligations o
    SET status = 'processing', attempts = o.attempts + 1, lease_id = $1::uuid,
        lease_expires_at = statement_timestamp() + make_interval(secs => $2), failure_code = NULL
    FROM candidate WHERE o.decision_id = candidate.decision_id
    RETURNING o.decision_id AS "decisionId", o.organization_id AS "organizationId", o.claim_id AS "claimId",
      o.operation, o.actor_id AS "actorId", o.envelope, o.envelope_sha256 AS digest, o.attempts, o.lease_id AS "leaseId"`,
  [leaseId, leaseSeconds])
  return rows[0] ?? null
}

async function quarantineSpentLeases(tx: SqlExecutor, limit: number) {
  const { rows } = await tx.query(`WITH exhausted AS (
    SELECT decision_id FROM public.ue_decision_proof_obligations
    WHERE status = 'processing' AND attempts = 12 AND lease_expires_at <= statement_timestamp()
    ORDER BY lease_expires_at, decision_id FOR UPDATE SKIP LOCKED LIMIT $1
  ) UPDATE public.ue_decision_proof_obligations o SET status = 'quarantined', lease_id = NULL, lease_expires_at = NULL,
    failure_code = 'LEASE_RETRY_EXHAUSTED', finished_at = statement_timestamp()
    FROM exhausted WHERE o.decision_id = exhausted.decision_id RETURNING o.decision_id`, [limit])
  return rows.length
}

type Outcome =
  | { status: 'settled'; auditRecordId: string }
  | { status: 'pending' | 'quarantined'; code: string }

type ProofPorts = { inspect: typeof inspectPlatformDecisionProof; settle: typeof settlePlatformDecisionProof }
const defaultPorts: ProofPorts = {
  inspect: (envelope) => inspectPlatformDecisionProof(envelope, { requireProviderObject: true }),
  settle: settlePlatformDecisionProof,
}

function retryOutcome(attempts: number, code: string): Outcome {
  return attempts >= MAX_ATTEMPTS
    ? { status: 'quarantined', code: code === 'PROOF_PENDING' ? 'PROOF_RETRY_EXHAUSTED' : `${code}_RETRY_EXHAUSTED` }
    : { status: 'pending', code }
}

async function processLeased(row: Leased, ports: ProofPorts): Promise<Outcome> {
  const envelope = boundEnvelope(row.envelope, row)
  if (!envelope) return { status: 'quarantined', code: 'OBLIGATION_BINDING_INVALID' }
  let checked = await ports.inspect(envelope)
  if (checked?.status === 'pending' && checked.decisionId === row.decisionId) {
    const result = await ports.settle(envelope, { decisionId: row.decisionId, leaseId: row.leaseId })
    if (result?.decisionId !== row.decisionId) return { status: 'quarantined', code: 'PROOF_SETTLEMENT_RECEIPT_INVALID' }
    checked = result.status === 'recorded' || result.status === 'already_recorded'
      ? await ports.inspect(envelope) : result
  }
  if (!checked || checked.decisionId !== row.decisionId) return { status: 'quarantined', code: 'PROOF_SETTLEMENT_RECEIPT_INVALID' }
  if (checked.status === 'already_recorded') {
    if (z.guid().safeParse(checked.auditRecordId).success) {
      return { status: 'settled', auditRecordId: checked.auditRecordId }
    }
    return { status: 'quarantined', code: 'PROOF_SETTLEMENT_RECEIPT_INVALID' }
  }
  if (checked.status === 'reconciliation_required') {
    const retryReason = retryableProofFailure(checked)
    if (retryReason) return retryOutcome(row.attempts, retryReason)
    return { status: 'quarantined', code: failureCode.safeParse(checked.reason).data ?? 'PROOF_RECONCILIATION_REQUIRED' }
  }
  return retryOutcome(row.attempts, 'PROOF_PENDING')
}

async function finishLease(tx: SqlExecutor, row: Leased, outcome: Outcome) {
  const delaySeconds = Math.min(3600, 30 * 2 ** (row.attempts - 1))
  const { rows } = await tx.query(`UPDATE public.ue_decision_proof_obligations
    SET status = $1, lease_id = NULL, lease_expires_at = NULL,
        finished_at = CASE WHEN $1 = 'pending' THEN NULL ELSE statement_timestamp() END,
        next_attempt_at = CASE WHEN $1 = 'pending' THEN statement_timestamp() + make_interval(secs => $2) ELSE next_attempt_at END,
        audit_record_id = $3::uuid, failure_code = $4
    WHERE decision_id = $5::uuid AND organization_id = $6::uuid AND status = 'processing' AND lease_id = $7::uuid
      AND lease_expires_at > statement_timestamp() RETURNING decision_id`,
  [outcome.status, delaySeconds, outcome.status === 'settled' ? outcome.auditRecordId : null,
    outcome.status === 'settled' ? null : outcome.code, row.decisionId, row.organizationId, row.leaseId])
  return rows.length === 1
}

type Backlog = { pending: number; processing: number; quarantined: number; oldestUnresolvedAt: string | null }

async function readBacklog(tx: SqlExecutor): Promise<Backlog> {
  const source = await recoveryInventoryAvailable(tx) ? 'ue_decision_proof_recovery_inventory' : 'ue_decision_proof_obligations'
  const { rows: [row] } = await tx.query<Backlog>(`SELECT
    (count(*) FILTER (WHERE status = 'pending'))::int AS pending,
    (count(*) FILTER (WHERE status = 'processing'))::int AS processing,
    (count(*) FILTER (WHERE status = 'quarantined'))::int AS quarantined,
    min(created_at) FILTER (WHERE status <> 'settled')::text AS "oldestUnresolvedAt"
    FROM public.${source} WHERE status <> 'settled'`)
  if (!row) throw new Error('UE_DECISION_PROOF_OBLIGATION_BACKLOG_UNAVAILABLE')
  return row
}

/** The transaction port must commit its lease before returning. No app-db transaction surrounds platform I/O. */
export async function processDecisionProofRegistry(
  systemTransaction: WorkerTransaction, limit: number, ports: ProofPorts = defaultPorts,
) {
  const cap = WORKER_LIMIT.parse(limit)
  const expired = await systemTransaction((tx) => quarantineSpentLeases(tx, cap))
  const report = { attempted: 0, pending: 0, settled: 0, quarantined: expired, leaseLost: 0 }
  for (; report.attempted < cap; report.attempted++) {
    const leased = await systemTransaction(claimDue)
    if (!leased) break
    const outcome = await processLeased(leased, ports)
    if (await systemTransaction((tx) => finishLease(tx, leased, outcome))) report[outcome.status]++
    else report.leaseLost++
  }
  return { ...report, backlog: await systemTransaction(readBacklog) }
}
