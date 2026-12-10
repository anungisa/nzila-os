import { z } from 'zod'
import { PLACEHOLDER_INSTRUMENT } from '../issuance'
import type { EnforcementDeps } from './enforce'
import { AuthorityStoreError, bindSessionActor, type SqlExecutor } from './executor'
import {
  appendInstrumentVersion,
  instrumentContentHash,
  PARENT_TRUSTEESHIP_PREFIX,
  PARENT_TRUSTEESHIP_SUBJECT,
  readInstrumentHistory,
} from './governance-instruments'
import { requirePrincipals, requireUuids } from './mutations'
import type { AppointmentAudit } from './steward-appointment'
import { MAX_TRUSTEESHIP_DAYS } from './trusteeship'

const uuid = z.guid().transform((value) => value.toLowerCase())
const principal = z.string().min(1).max(255).regex(/^[^\s\u0000-\u001f\u007f]+$/)

const proposal = z.object({
  operationId: uuid,
  trusteeUserId: principal,
  sourceInstrument: z.string().trim().min(3).max(500).refine((value) => value !== PLACEHOLDER_INSTRUMENT),
  evidence: z.array(z.object({ documentId: uuid, sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict()).min(1).max(10),
  reason: z.string().trim().min(10).max(1000),
  powers: z.array(z.enum(['review_governance_recovery', 'coordinate_governance_restoration'])).min(1).max(2),
  effectiveAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }),
  namedApproverIds: z.array(principal).min(2).max(10),
}).strict().superRefine((input, ctx) => {
  for (const [path, values] of [
    ['powers', input.powers],
    ['evidence', input.evidence.map((entry) => entry.documentId)],
    ['namedApproverIds', input.namedApproverIds],
  ] as const) {
    if (new Set(values).size !== values.length) ctx.addIssue({ code: 'custom', path: [path], message: 'Duplicate entries are not allowed' })
  }
})

export const parentTrusteeshipProposalBody = proposal
type ProposalInput = z.input<typeof proposal>
type Actor = { organizationId: string; userId: string }
type ParentOf = (organizationId: string) => Promise<string | undefined>
type Approval = { status: 'open' | 'satisfied' | 'rejected' | 'withdrawn' }

const kind = 'policy' as const
const keyFor = (constituentId: string) => `${PARENT_TRUSTEESHIP_PREFIX}${constituentId.toLowerCase()}`

async function executive(exec: SqlExecutor, deps: EnforcementDeps, actor: Actor) {
  await bindSessionActor(exec, actor.userId)
  const rows = (await deps.memberships(exec, actor.organizationId, [actor.userId]))
    .filter((member) => member.organizationId === actor.organizationId && member.userId === actor.userId)
  if (rows.length !== 1 || rows[0].status !== 'active' || !rows[0].capacities.includes('executive')) {
    throw new AuthorityStoreError('DENIED', 'PARENT_TRUSTEESHIP_EXECUTIVE_REQUIRED')
  }
}

async function approvals(exec: SqlExecutor, organizationId: string, key: string) {
  const { rows } = await exec.query<Approval & { version_id: string }>(
    `SELECT v.id::text AS version_id, a.status FROM public.ue_governance_instrument_versions v
      JOIN public.ue_authority_approval_requests a
        ON a.id = v.approval_request_id AND a.organization_id = v.organization_id
       AND a.subject_id = v.id AND a.subject_type = $3 AND a.risk_class = 'critical' AND a.required_approvals = 2
       AND a.proposed_by = v.authored_by
     WHERE v.organization_id = $1 AND v.instrument_kind = 'policy' AND v.instrument_key = $2`,
    [organizationId, key, PARENT_TRUSTEESHIP_SUBJECT],
  )
  return new Map(rows.map((row) => [row.version_id, row.status]))
}

export async function readParentTrusteeshipProposals(exec: SqlExecutor, deps: EnforcementDeps, actor: Actor, constituentId: string) {
  requireUuids(actor.organizationId, constituentId)
  await executive(exec, deps, actor)
  const key = keyFor(constituentId)
  const history = await readInstrumentHistory(exec, { organizationId: actor.organizationId, kind, key })
  const states = await approvals(exec, actor.organizationId, key)
  return history.versions.map(({ approvedBy: _approvedBy, approvedAt: _approvedAt, ...version }) => ({
    ...version, approvalStatus: states.get(version.id) ?? 'reconciliation_required', grantsAuthority: false as const,
  }))
}

/** Parent approval records the proposed scope; no constituent session or mandate is issued here. */
export async function proposeParentTrusteeship(
  exec: SqlExecutor, deps: EnforcementDeps, actor: Actor, constituentId: string, supplied: ProposalInput,
  parentOf: ParentOf, audit: AppointmentAudit,
) {
  requireUuids(actor.organizationId, constituentId)
  requirePrincipals(actor.userId)
  const input = proposal.parse(supplied)
  await executive(exec, deps, actor)
  const target = constituentId.toLowerCase()
  const parent = actor.organizationId.toLowerCase()
  if (target === parent || (await parentOf(target))?.toLowerCase() !== parent) {
    throw new AuthorityStoreError('NOT_FOUND', 'PARENT_TRUSTEESHIP_CONSTITUENT_NOT_FOUND')
  }
  if (input.trusteeUserId === actor.userId || input.namedApproverIds.some((id) => id === actor.userId || id === input.trusteeUserId)) {
    throw new AuthorityStoreError('DENIED', 'PARENT_TRUSTEESHIP_CONFLICT_OF_INTEREST')
  }

  const effectiveAt = new Date(input.effectiveAt)
  const expiresAt = new Date(input.expiresAt)
  const content = {
    schema: 'ue.parent-trusteeship.proposal.v1', parentOrganizationId: parent, constituentOrganizationId: target,
    operationId: input.operationId, trusteeUserId: input.trusteeUserId, sourceInstrument: input.sourceInstrument,
    evidenceReferences: [...input.evidence].sort((a, b) => a.documentId.localeCompare(b.documentId)), reason: input.reason,
    effectiveAt: effectiveAt.toISOString(), expiresAt: expiresAt.toISOString(), requestedPowers: [...input.powers].sort(),
    namedApproverIds: [...input.namedApproverIds].sort(), delegation: 'prohibited',
  }
  const key = keyFor(target)
  await exec.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`ue_instrument:${actor.organizationId}:${kind}:${key}`])
  const history = await readInstrumentHistory(exec, { organizationId: actor.organizationId, kind, key })
  const states = await approvals(exec, actor.organizationId, key)
  const existing = history.versions.find((version) => (version.content as Partial<typeof content> | null)?.operationId === input.operationId)
  if (existing) {
    if (existing.authoredBy !== actor.userId || existing.contentSha256 !== instrumentContentHash(content)) {
      throw new AuthorityStoreError('IDEMPOTENCY_CONFLICT', 'PARENT_TRUSTEESHIP_PROPOSAL_MISMATCH')
    }
    if (!states.has(existing.id)) throw new AuthorityStoreError('PRECONDITION', 'PARENT_TRUSTEESHIP_RECONCILIATION_REQUIRED')
    return { versionId: existing.id, version: existing.version, approvalRequestId: existing.approvalRequestId, replayed: true, grantsAuthority: false }
  }
  if (history.versions.some((version) => !['rejected', 'withdrawn'].includes(states.get(version.id) ?? ''))) {
    throw new AuthorityStoreError('PRECONDITION', 'PARENT_TRUSTEESHIP_LIVE_PROPOSAL_EXISTS')
  }

  const term = expiresAt.getTime() - effectiveAt.getTime()
  if (!(term > 0 && term <= MAX_TRUSTEESHIP_DAYS * 86_400_000) || expiresAt <= (deps.now?.() ?? new Date())) {
    throw new AuthorityStoreError('PRECONDITION', 'PARENT_TRUSTEESHIP_TERM_INVALID')
  }
  const users = [input.trusteeUserId, ...input.namedApproverIds]
  const members = await deps.memberships(exec, actor.organizationId, users)
  for (const id of users) {
    const matches = members.filter((member) => member.organizationId === parent && member.userId === id)
    if (matches.length !== 1 || matches[0].status !== 'active' || (id !== input.trusteeUserId && !matches[0].capacities.includes('executive'))) {
      throw new AuthorityStoreError('DENIED', 'PARENT_TRUSTEESHIP_INELIGIBLE_PARTICIPANT')
    }
  }

  const version = await appendInstrumentVersion(exec, deps, {
    organizationId: actor.organizationId, authorUserId: actor.userId, kind, key, content,
    sourceInstrument: input.sourceInstrument, approval: PARENT_TRUSTEESHIP_SUBJECT, subjectAuthorId: input.trusteeUserId,
    namedApproverIds: input.namedApproverIds,
  }, audit)
  return { ...version, replayed: false, grantsAuthority: false }
}
