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

function boundEnvelope(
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

/** Call with worker authority only for an already-authorized case. No broad tenant read grant is needed. */
export async function readDecisionProofRegistrations(tx: SqlExecutor, organizationId: string, claimId: string, operation?: PlatformProofOperation) {
  const { rows } = await tx.query<RegisteredProof>(`SELECT
    decision_id AS "decisionId", organization_id AS "organizationId", claim_id AS "claimId",
    operation, actor_id AS "actorId", envelope, envelope_sha256 AS digest, status, audit_record_id AS "auditRecordId"
    FROM public.ue_decision_proof_obligations WHERE organization_id = $1::uuid AND claim_id = $2::uuid
      AND ($3::text IS NULL OR operation = $3::text)
    ORDER BY operation`, [organizationId, claimId, operation ?? null])
  return rows
}

export async function inspectDecisionProofRegistration(row: RegisteredProof): Promise<PlatformDecisionSettlement> {
  const recon = (reason: string): PlatformDecisionSettlement =>
    ({ status: 'reconciliation_required', decisionId: row.decisionId, reason })
  const envelope = boundEnvelope(row.envelope, row)
  if (!envelope) return recon('OBLIGATION_BINDING_INVALID')
  if (row.status === 'quarantined') return recon('OBLIGATION_QUARANTINED')
  const result = await inspectPlatformDecisionProof(envelope)
  if (!result || result.decisionId !== row.decisionId) return recon('OBLIGATION_VERIFICATION_ID_MISMATCH')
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
    `SELECT count(*)::int AS operations, min(c.created_at)::text AS "oldestClaimCreatedAt"
    FROM public.claims c CROSS JOIN (VALUES ('intake', 'decision_proof'), ('escalation', 'escalationDecisionProof')) AS source(operation, key)
    WHERE c.metadata ? source.key AND NOT EXISTS (
      SELECT 1 FROM public.ue_decision_proof_obligations o
      WHERE o.organization_id = c.organization_id AND o.claim_id = c.claim_id AND o.operation = source.operation
    )`)
  if (!row) throw new Error('UE_DECISION_PROOF_LEGACY_INVENTORY_UNAVAILABLE')
  return row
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
const defaultPorts: ProofPorts = { inspect: inspectPlatformDecisionProof, settle: settlePlatformDecisionProof }

async function processLeased(row: Leased, ports: ProofPorts): Promise<Outcome> {
  const envelope = boundEnvelope(row.envelope, row)
  if (!envelope) return { status: 'quarantined', code: 'OBLIGATION_BINDING_INVALID' }
  let checked = await ports.inspect(envelope)
  if (checked?.status === 'pending') {
    const result = await ports.settle(envelope)
    checked = result?.status === 'recorded' ? await ports.inspect(envelope) : result
  }
  if (checked?.status === 'already_recorded') {
    if (checked.decisionId === row.decisionId && z.guid().safeParse(checked.auditRecordId).success) {
      return { status: 'settled', auditRecordId: checked.auditRecordId }
    }
    return { status: 'quarantined', code: 'PROOF_SETTLEMENT_RECEIPT_INVALID' }
  }
  if (checked?.status === 'reconciliation_required') {
    return { status: 'quarantined', code: failureCode.safeParse(checked.reason).data ?? 'PROOF_RECONCILIATION_REQUIRED' }
  }
  if (!checked || checked.decisionId !== row.decisionId) return { status: 'quarantined', code: 'PROOF_SETTLEMENT_RECEIPT_INVALID' }
  return row.attempts >= MAX_ATTEMPTS
    ? { status: 'quarantined', code: 'PROOF_RETRY_EXHAUSTED' }
    : { status: 'pending', code: 'PROOF_PENDING' }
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
  const { rows: [row] } = await tx.query<Backlog>(`SELECT
    (count(*) FILTER (WHERE status = 'pending'))::int AS pending,
    (count(*) FILTER (WHERE status = 'processing'))::int AS processing,
    (count(*) FILTER (WHERE status = 'quarantined'))::int AS quarantined,
    min(created_at) FILTER (WHERE status <> 'settled')::text AS "oldestUnresolvedAt"
    FROM public.ue_decision_proof_obligations WHERE status <> 'settled'`)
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
