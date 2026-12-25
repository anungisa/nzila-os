import { z } from 'zod'
import { appendCanonicalAuditLog } from './canonical-audit-chain'
import { asRlsTx } from '@/lib/authority/store/audit'
import { assertAllowed, enforceAuthority, type EnforcementDeps } from '@/lib/authority/store/enforce'
import { AuthorityStoreError, bindSessionActor, isUuid, type SqlExecutor } from '@/lib/authority/store/executor'
import { instrumentContentHash } from '@/lib/authority/store/governance-instruments'
import { openApprovalRequest } from '@/lib/authority/store/mutations'
import {
  classifyProofFailure, PROOF_RECOVERY_POLICY_KEY, PROOF_RECOVERY_SUBJECT, proofRecoveryPolicySchema,
  proofRecoveryRequestBody, type ProofRecoveryInput, type ProofRecoveryPolicy,
} from './decision-proof-recovery-contract'

type Actor = { organizationId: string; userId: string }
type Metadata = {
  decisionId: string; organizationId: string; claimId: string; status: 'pending' | 'processing' | 'settled' | 'quarantined'
  envelopeDigest: string; failureCode: string | null; recoveryGeneration: number; lifetimeAttempts: number
  attempts: number; generationBudget: number; activeRecoveryId: string | null
}
type RequestRow = {
  id: string; organization_id: string; decision_id: string; claim_id: string; envelope_sha256: string
  base_generation: number; terminal_recovery_id: string | null; failure_code: string; failure_class: string
  recovery_mode: string; purpose: string; evidence_reference: string; actor_id: string; authority_mandate_id: string
  policy_version_id: string; policy_sha256: string; approval_request_id: string; expires_at: string
}
const metadataColumns = `decision_id AS "decisionId", organization_id AS "organizationId", claim_id AS "claimId", status,
  envelope_sha256 AS "envelopeDigest", failure_code AS "failureCode", recovery_generation AS "recoveryGeneration",
  lifetime_attempts AS "lifetimeAttempts", attempts, generation_budget AS "generationBudget", active_recovery_id AS "activeRecoveryId"`
function refuse(code: string): never { throw new AuthorityStoreError('PRECONDITION', code) }
function invalid(code: string): never { throw new AuthorityStoreError('INVALID_CONTEXT', code) }
/** The database admits an attempt only while the two approvals, the mandate and the policy are all live. That is a refusal, not a fault. */
function notLive(error: unknown): never {
  for (let cause = error; cause instanceof Error; cause = cause.cause)
    if (cause.message.includes('PROOF_RECOVERY_CURRENT_AUTHORITY_REQUIRED')) refuse('PROOF_RECOVERY_CURRENT_APPROVAL_REQUIRED')
  throw error
}

async function requireStore(exec: SqlExecutor) {
  const { rows: [row] } = await exec.query<{ present: boolean }>(`SELECT
    to_regclass('public.ue_decision_proof_recovery_inventory') IS NOT NULL
    AND to_regclass('public.ue_decision_proof_recovery_requests') IS NOT NULL
    AND to_regclass('public.ue_decision_proof_recovery_attempts') IS NOT NULL AS present`)
  if (row?.present !== true) refuse('PROOF_RECOVERY_STORAGE_UNAVAILABLE')
}
async function actorIn(exec: SqlExecutor, actor: Actor) {
  if (!isUuid(actor.organizationId)) invalid('PROOF_RECOVERY_CANONICAL_ORGANIZATION_REQUIRED')
  await bindSessionActor(exec, actor.userId)
  await requireStore(exec)
}
async function metadataIn(exec: SqlExecutor, actor: Actor, decisionId: string) {
  if (!isUuid(decisionId)) invalid('PROOF_RECOVERY_DECISION_ID_REQUIRED')
  const { rows: [row] } = await exec.query<Metadata>(`SELECT ${metadataColumns}
    FROM public.ue_decision_proof_recovery_inventory WHERE organization_id=$1::uuid AND decision_id=$2::uuid`, [actor.organizationId, decisionId])
  if (!row) throw new AuthorityStoreError('NOT_FOUND', 'PROOF_RECOVERY_OBLIGATION_NOT_FOUND')
  return row
}
async function admission(exec: SqlExecutor, deps: EnforcementDeps, actor: Actor, decisionId: string, action: 'proof:inspect' | 'proof:recover') {
  return assertAllowed(await enforceAuthority(exec, deps, { principalUserId: actor.userId, organizationId: actor.organizationId,
    action, resource: { type: 'proof_obligation', id: decisionId, organizationId: actor.organizationId } }, { authenticated: true }))
}
function present(row: Metadata, policy: ProofRecoveryPolicy | null) {
  const failure = classifyProofFailure(row.failureCode)
  return { ...row, failureClass: failure.classification,
    eligible: row.status === 'quarantined' && failure.eligible && !!policy && row.recoveryGeneration < policy.maxRecoveryGenerations
      && policy.allowedFailureClasses.some(value => value === failure.classification),
    requiredPurpose: failure.requiredPurpose, recoveryMode: failure.mode }
}
async function lockIn(exec: SqlExecutor, actor: Actor, decisionId: string) {
  await exec.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`ue.proof-recovery:${actor.organizationId}:${decisionId}`])
}
async function auditIn(exec: SqlExecutor, actor: Actor, action: string, resourceType: string, resourceId: string, details: Record<string, unknown>) {
  await appendCanonicalAuditLog(asRlsTx(exec), { organizationId: actor.organizationId, userId: actor.userId,
    action, resourceType, resourceId, details })
}

/** Latest adopted policy only; a newer invalid policy never falls back to an earlier one. */
async function policyIn(exec: SqlExecutor, actor: Actor) {
  const { rows: [row] } = await exec.query<{ id: string; content: unknown; content_sha256: string; authored_by: string; approved_by: string }>(`SELECT
    v.id, v.content, v.content_sha256, v.authored_by, v.approved_by FROM public.ue_governance_instrument_versions v
    WHERE v.organization_id=$1::uuid AND v.instrument_kind='policy' AND v.instrument_key=$2
      AND v.approved_at IS NOT NULL AND isfinite(v.approved_at) AND v.approved_at<=clock_timestamp()
      AND v.version=(SELECT max(n.version) FROM public.ue_governance_instrument_versions n
        WHERE n.organization_id=v.organization_id AND n.instrument_kind=v.instrument_kind AND n.instrument_key=v.instrument_key AND n.approved_at IS NOT NULL)
      AND v.authored_by<>v.approved_by
      AND EXISTS (SELECT FROM public.ue_authority_approval_requests q
        WHERE q.id=v.approval_request_id AND q.organization_id=v.organization_id AND q.subject_type='instrument_version'
          AND q.subject_id=v.id AND q.status='satisfied' AND EXISTS (SELECT FROM public.ue_authority_approval_decisions d
            WHERE d.organization_id=q.organization_id AND d.approval_request_id=q.id AND d.decision='approved'
              AND d.authority_line_user_id=v.approved_by AND d.approver_user_id<>v.authored_by))
    ORDER BY v.version DESC LIMIT 1`, [actor.organizationId, PROOF_RECOVERY_POLICY_KEY])
  if (!row) return null
  const parsed = proofRecoveryPolicySchema.safeParse(row.content)
  if (!parsed.success || parsed.data.organizationId !== actor.organizationId || instrumentContentHash(row.content) !== row.content_sha256) return null
  return { ...parsed.data, versionId: row.id, contentDigest: row.content_sha256 }
}

export async function listProofRecoveryObligations(exec: SqlExecutor, deps: EnforcementDeps, actor: Actor,
  input: { limit?: number; afterDecisionId?: string } = {}) {
  await actorIn(exec, actor)
  const limit = input.limit ?? 25
  if (!Number.isInteger(limit) || limit < 1 || limit > 50 || (input.afterDecisionId !== undefined && !isUuid(input.afterDecisionId))) invalid('PROOF_RECOVERY_LIST_BOUNDS_INVALID')
  const { rows } = await exec.query<Metadata>(`SELECT ${metadataColumns} FROM public.ue_decision_proof_recovery_inventory
    WHERE organization_id=$1::uuid AND ($2::uuid IS NULL OR decision_id>$2::uuid) ORDER BY decision_id LIMIT $3`,
  [actor.organizationId, input.afterDecisionId ?? null, limit + 1])
  const page = rows.slice(0, limit), obligations = []
  const policy = await policyIn(exec, actor)
  for (const row of page) {
    const decision = await enforceAuthority(exec, deps, { principalUserId: actor.userId, organizationId: actor.organizationId,
      action: 'proof:inspect', resource: { type: 'proof_obligation', id: row.decisionId, organizationId: actor.organizationId } }, { authenticated: true })
    if (decision.effect === 'allow') obligations.push(present(row, policy))
  }
  return { obligations, next: rows.length > limit ? page[page.length - 1].decisionId : null }
}

export async function readProofRecoveryDetails(exec: SqlExecutor, deps: EnforcementDeps, actor: Actor, decisionId: string) {
  await actorIn(exec, actor); await admission(exec, deps, actor, decisionId, 'proof:inspect')
  const policy = await policyIn(exec, actor)
  const obligation = present(await metadataIn(exec, actor, decisionId), policy)
  const { rows: requests } = await exec.query(`SELECT r.id, r.id AS "requestId", r.approval_request_id AS "approvalRequestId", r.base_generation AS "baseGeneration",
    r.failure_class AS "failureClass", r.recovery_mode AS "recoveryMode", r.purpose, r.evidence_reference AS "evidenceReference",
    r.actor_id AS "actorId", r.policy_version_id AS "policyVersionId", r.created_at AS "createdAt", r.expires_at AS "expiresAt",
    CASE WHEN a.id IS NOT NULL THEN 'admitted' WHEN q.status IN ('rejected','withdrawn') THEN 'rejected'
      WHEN r.expires_at<=clock_timestamp() THEN 'expired' WHEN q.status='satisfied' THEN 'approved' ELSE 'awaiting_approval' END AS state
    FROM public.ue_decision_proof_recovery_requests r
    JOIN public.ue_authority_approval_requests q ON q.organization_id=r.organization_id AND q.id=r.approval_request_id
    LEFT JOIN public.ue_decision_proof_recovery_attempts a ON a.id=r.id AND a.organization_id=r.organization_id
    WHERE r.organization_id=$1::uuid AND r.decision_id=$2::uuid
    ORDER BY r.created_at DESC,r.id DESC LIMIT 50`, [actor.organizationId, decisionId])
  const { rows: history } = await exec.query(`SELECT id, recovery_id AS "recoveryAttemptId", generation, event, status, attempts,
    failure_code AS "failureCode", audit_record_id AS "auditRecordId", recorded_at AS "recordedAt"
    FROM public.ue_decision_proof_attempt_events WHERE organization_id=$1::uuid AND decision_id=$2::uuid
    ORDER BY recorded_at DESC,id DESC LIMIT 200`, [actor.organizationId, decisionId])
  return { obligation, requests, history, policy,
    outstandingVerification: ['current_recovery_authority', 'original_immutable_producer', 'signature_and_chain', 'exact_provider_content_and_policy'],
    historyLimit: 200, requestLimit: 50,
    historicalAttemptDetail: 'Pre-installation attempts are retained as an original aggregate snapshot; individual missing historical events are not fabricated.' }
}

/** Caller supplies the already-open verified tenant transaction. No business mutation or provider call occurs. */
export async function proposeProofRecovery(exec: SqlExecutor, deps: EnforcementDeps, actor: Actor, decisionId: string, body: ProofRecoveryInput) {
  await actorIn(exec, actor)
  const input = proofRecoveryRequestBody.parse(body)
  await lockIn(exec, actor, decisionId)
  await admission(exec, deps, actor, decisionId, 'proof:inspect')
  const { rows: [existing] } = await exec.query<RequestRow>(`SELECT id,organization_id,decision_id,claim_id,envelope_sha256,base_generation,
    terminal_recovery_id,failure_code,failure_class,recovery_mode,purpose,evidence_reference,actor_id,authority_mandate_id,
    policy_version_id,policy_sha256,approval_request_id,expires_at FROM public.ue_decision_proof_recovery_requests
    WHERE organization_id=$1::uuid AND id=$2::uuid`, [actor.organizationId, input.operationId])
  if (existing) {
    if (existing.decision_id !== decisionId || existing.actor_id !== actor.userId || existing.envelope_sha256 !== input.envelopeDigest ||
      existing.base_generation !== input.baseGeneration || existing.failure_code !== input.expectedFailureCode ||
      existing.policy_version_id !== input.policyVersionId || existing.purpose !== input.purpose || existing.evidence_reference !== input.evidenceReference) refuse('PROOF_RECOVERY_IDEMPOTENCY_CONFLICT')
    const { rows: [current] } = await exec.query<{ state: string }>(`SELECT CASE
      WHEN a.id IS NOT NULL THEN 'admitted' WHEN q.status IN ('rejected','withdrawn') THEN 'rejected'
      WHEN r.expires_at<=clock_timestamp() THEN 'expired' WHEN q.status='satisfied' THEN 'approved' ELSE 'awaiting_approval' END AS state
      FROM public.ue_decision_proof_recovery_requests r
      JOIN public.ue_authority_approval_requests q ON q.organization_id=r.organization_id AND q.id=r.approval_request_id
      LEFT JOIN public.ue_decision_proof_recovery_attempts a ON a.organization_id=r.organization_id AND a.id=r.id
      WHERE r.organization_id=$1::uuid AND r.id=$2::uuid`,[actor.organizationId,existing.id])
    if(!current) refuse('PROOF_RECOVERY_REQUEST_READBACK_UNAVAILABLE')
    const state=z.enum(['awaiting_approval','approved','admitted','rejected','expired']).parse(current.state)
    return { requestId: existing.id, approvalRequestId: existing.approval_request_id, state, replayed: true }
  }
  const authorized = await admission(exec, deps, actor, decisionId, 'proof:recover')
  const current = await metadataIn(exec, actor, decisionId), failure = classifyProofFailure(current.failureCode)
  if (!failure.eligible || !failure.mode || failure.requiredPurpose !== input.purpose) refuse('PROOF_RECOVERY_FAILURE_PROHIBITED')
  if (current.envelopeDigest !== input.envelopeDigest || current.recoveryGeneration !== input.baseGeneration || current.failureCode !== input.expectedFailureCode) refuse('PROOF_RECOVERY_TERMINAL_SNAPSHOT_STALE')
  const policy = await policyIn(exec, actor)
  if (!policy || policy.versionId !== input.policyVersionId || !policy.allowedFailureClasses.includes(failure.classification as typeof policy.allowedFailureClasses[number]) || current.recoveryGeneration >= policy.maxRecoveryGenerations) refuse('PROOF_RECOVERY_ADOPTED_POLICY_REQUIRED')
  if (policy.approverIds.includes(actor.userId)) refuse('PROOF_RECOVERY_ACTOR_CANNOT_APPROVE')
  const mandateId = authorized.authority.find(source => source.kind === 'mandate')?.id
  if (!mandateId) refuse('PROOF_RECOVERY_EXACT_MANDATE_REQUIRED')
  const { rows: [clock] } = await exec.query<{ expiresAt: string }>("SELECT (clock_timestamp()+make_interval(mins=>$1))::text AS \"expiresAt\"", [policy.authorizationMinutes])
  if (!clock) refuse('PROOF_RECOVERY_DATABASE_CLOCK_UNAVAILABLE')
  const approvalRequestId = await openApprovalRequest(exec, { organizationId: actor.organizationId, subjectType: PROOF_RECOVERY_SUBJECT,
    subjectId: input.operationId, proposedBy: actor.userId, subjectAuthorId: actor.userId, requiredApprovals: 2, riskClass: 'critical',
    namedApproverIds: [...policy.approverIds].sort(), eligibleCapacities: ['executive'] })
  await exec.query(`INSERT INTO public.ue_decision_proof_recovery_requests
    (id,organization_id,decision_id,claim_id,envelope_sha256,base_generation,terminal_recovery_id,failure_code,failure_class,recovery_mode,
      purpose,evidence_reference,actor_id,authority_mandate_id,policy_version_id,policy_sha256,approval_request_id,expires_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::timestamptz)`,
  [input.operationId, actor.organizationId, decisionId, current.claimId, current.envelopeDigest, current.recoveryGeneration,
    current.activeRecoveryId, current.failureCode, failure.classification, failure.mode, input.purpose, input.evidenceReference,
    actor.userId, mandateId, policy.versionId, policy.contentDigest, approvalRequestId, clock.expiresAt])
  await auditIn(exec, actor, 'decision_proof.recovery.propose', 'ue_decision_proof_recovery_requests', input.operationId,
    { decisionId, envelopeDigest: current.envelopeDigest, baseGeneration: current.recoveryGeneration, failureClass: failure.classification,
      policyVersionId: policy.versionId, approvalRequestId, authorityMandateId: mandateId })
  return { requestId: input.operationId, approvalRequestId, state: 'awaiting_approval' as const, replayed: false }
}

export async function admitProofRecovery(exec: SqlExecutor, deps: EnforcementDeps, actor: Actor, decisionId: string, requestId: string) {
  await actorIn(exec, actor)
  if (!isUuid(requestId) || !isUuid(decisionId)) invalid('PROOF_RECOVERY_ID_REQUIRED')
  await lockIn(exec, actor, decisionId)
  await admission(exec, deps, actor, decisionId, 'proof:inspect')
  const { rows: [request] } = await exec.query<RequestRow>(`SELECT id,organization_id,decision_id,claim_id,envelope_sha256,base_generation,
    terminal_recovery_id,failure_code,failure_class,recovery_mode,purpose,evidence_reference,actor_id,authority_mandate_id,
    policy_version_id,policy_sha256,approval_request_id,expires_at FROM public.ue_decision_proof_recovery_requests
    WHERE organization_id=$1::uuid AND id=$2::uuid`, [actor.organizationId, requestId])
  if (!request || request.decision_id !== decisionId || request.actor_id !== actor.userId) refuse('PROOF_RECOVERY_EXACT_REQUEST_REQUIRED')
  const { rows: [existing] } = await exec.query<{ id: string; generation: number; status: string }>(
    'SELECT id,generation,status FROM public.ue_decision_proof_recovery_attempts WHERE organization_id=$1::uuid AND id=$2::uuid', [actor.organizationId, requestId])
  if (existing) return { recoveryAttemptId: existing.id, decisionId, generation: existing.generation, status: existing.status, replayed: true }
  await admission(exec, deps, actor, decisionId, 'proof:recover')
  const current = await metadataIn(exec, actor, decisionId), policy = await policyIn(exec, actor)
  if (!policy || policy.versionId !== request.policy_version_id || policy.contentDigest !== request.policy_sha256) refuse('PROOF_RECOVERY_POLICY_SUPERSEDED')
  if (current.recoveryGeneration !== request.base_generation || current.activeRecoveryId !== request.terminal_recovery_id ||
    current.envelopeDigest !== request.envelope_sha256 || current.failureCode !== request.failure_code) refuse('PROOF_RECOVERY_TERMINAL_SNAPSHOT_STALE')
  const { rows: [attempt] } = await exec.query<{ id: string; generation: number; status: string }>(`INSERT INTO public.ue_decision_proof_recovery_attempts
    (id,organization_id,decision_id,claim_id,envelope_sha256,generation,attempt_budget,recovery_mode)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,generation,status`,
  [requestId, actor.organizationId, decisionId, current.claimId, current.envelopeDigest, request.base_generation + 1, policy.maxAttemptsPerRecovery, request.recovery_mode]).catch(notLive)
  if (!attempt) refuse('PROOF_RECOVERY_ADMISSION_NOT_PERSISTED')
  await auditIn(exec, actor, 'decision_proof.recovery.admit', 'ue_decision_proof_recovery_attempts', requestId,
    { decisionId, envelopeDigest: current.envelopeDigest, generation: attempt.generation, approvalRequestId: request.approval_request_id,
      policyVersionId: request.policy_version_id, authorityMandateId: request.authority_mandate_id })
  return { recoveryAttemptId: attempt.id, decisionId, generation: attempt.generation, status: attempt.status, replayed: false }
}
