import { z } from 'zod'
import { interventionInstrumentKey, interventionScopeProblem, type InterventionProposalScope } from '@/lib/governance/institutional-intervention-contract'
import { ACTIVE_RECUSAL_SQL } from '../common'
import { PLACEHOLDER_INSTRUMENT } from '../issuance'
import type { EnforcementDeps } from './enforce'
import { AuthorityStoreError, bindSessionActor, type SqlExecutor } from './executor'
import {
  appendInstrumentVersion,
  instrumentContentHash,
  PARENT_TRUSTEESHIP_ACCEPTANCE,
  PARENT_TRUSTEESHIP_ACCEPTANCE_PREFIX,
  PARENT_TRUSTEESHIP_PREFIX,
  PARENT_TRUSTEESHIP_SUBJECT,
  type InstrumentVersionView,
  readInstrumentHistory,
} from './governance-instruments'
import { loadIssuanceApproval } from './facts'
import { requirePrincipals, requireUuids } from './mutations'
import { lockAuthorityReadSet } from './read-lock'
import type { AppointmentAudit } from './steward-appointment'
import { MAX_TRUSTEESHIP_DAYS } from './trusteeship'

const uuid = z.guid().transform((value) => value.toLowerCase())
const principal = z.string().min(1).max(255).regex(/^[^\s\u0000-\u001f\u007f]+$/)
const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
const sourceInstrument = z.string().trim().min(3).max(500).refine((value) => value !== PLACEHOLDER_INSTRUMENT)
const unique = (entries: string[]) => new Set(entries).size === entries.length
const duplicateMessage = 'Duplicate entries are not allowed'
const evidenceReferences = z.array(z.object({ documentId: uuid, sha256 }).strict()).min(1).max(10)
  .refine((entries) => unique(entries.map(({ documentId }) => documentId)), duplicateMessage)
const reason = z.string().trim().min(10).max(1000)
const powers = z.array(z.enum(['review_governance_recovery', 'coordinate_governance_restoration'])).min(1).max(2).refine(unique, duplicateMessage)
const approvers = z.array(principal).min(2).max(10).refine(unique, duplicateMessage)
const approvalStatus = z.enum(['open', 'satisfied', 'rejected', 'withdrawn'])

const proposal = z.object({
  operationId: uuid,
  trusteeUserId: principal,
  sourceInstrument,
  evidence: evidenceReferences,
  reason,
  powers,
  effectiveAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }),
  namedApproverIds: approvers,
}).strict()

export const parentTrusteeshipProposalBody = proposal
export const parentTrusteeshipAcceptanceBody = z.strictObject({
  proposalId: uuid,
  proposalContentSha256: sha256,
})
const storedProposal = z.strictObject({
  schema: z.literal('ue.parent-trusteeship.proposal.v1'),
  parentOrganizationId: uuid,
  constituentOrganizationId: uuid,
  operationId: uuid,
  trusteeUserId: principal,
  sourceInstrument,
  evidenceReferences,
  reason,
  effectiveAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  requestedPowers: powers,
  namedApproverIds: approvers,
  delegation: z.literal('prohibited'),
})

type ProposalInput = z.input<typeof proposal>
type Actor = { organizationId: string; userId: string }
type ParentOf = (organizationId: string) => Promise<string | undefined>
type Approval = {
  status: z.infer<typeof approvalStatus>
  nominee: string | null
  named_approver_ids: string[]
}

const kind = 'policy' as const
const keyFor = (constituentId: string) => `${PARENT_TRUSTEESHIP_PREFIX}${constituentId.toLowerCase()}`
const acceptanceKeyFor = (proposalId: string) => `${PARENT_TRUSTEESHIP_ACCEPTANCE_PREFIX}${proposalId}`
const clock = (deps: EnforcementDeps) => {
  const value = (deps.now?.() ?? new Date()).getTime()
  if (!Number.isFinite(value)) throw new AuthorityStoreError('PRECONDITION', 'PARENT_TRUSTEESHIP_CLOCK_INVALID')
  return value
}
const validTerm = (effectiveAt: number, expiresAt: number) =>
  expiresAt > effectiveAt && expiresAt - effectiveAt <= MAX_TRUSTEESHIP_DAYS * 86_400_000
const conflict = (author: string, nominee: string, reviewers: string[]) =>
  author === nominee || reviewers.some((id) => id === author || id === nominee)
const reconcile = () => new AuthorityStoreError('PRECONDITION', 'PARENT_TRUSTEESHIP_RECONCILIATION_REQUIRED')

async function lockProposals(exec: SqlExecutor, parent: string, key: string) {
  await exec.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`ue_instrument:${parent}:${kind}:${key}`])
}

async function lockParticipants(exec: SqlExecutor, actor: Actor, relatedPrincipalIds: readonly string[]) {
  const { rows: [row] } = await exec.query<{ isolation: string }>("SELECT current_setting('transaction_isolation') AS isolation")
  if (row?.isolation !== 'read committed') {
    throw new AuthorityStoreError('PRECONDITION', 'PARENT_TRUSTEESHIP_REQUIRES_READ_COMMITTED')
  }
  await lockAuthorityReadSet(exec, {
    organizationId: actor.organizationId, principalUserId: actor.userId, relatedPrincipalIds, resourceIds: [],
  })
}

async function member(exec: SqlExecutor, deps: EnforcementDeps, actor: Actor) {
  await bindSessionActor(exec, actor.userId)
  const rows = (await deps.memberships(exec, actor.organizationId, [actor.userId]))
    .filter((member) => member.organizationId === actor.organizationId && member.userId === actor.userId)
  if (rows.length !== 1 || rows[0].status !== 'active') {
    throw new AuthorityStoreError('DENIED', 'PARENT_TRUSTEESHIP_MEMBERSHIP_REQUIRED')
  }
  return rows[0]
}

async function executive(exec: SqlExecutor, deps: EnforcementDeps, actor: Actor) {
  if (!(await member(exec, deps, actor)).capacities.includes('executive')) {
    throw new AuthorityStoreError('DENIED', 'PARENT_TRUSTEESHIP_EXECUTIVE_REQUIRED')
  }
}

async function approvals(exec: SqlExecutor, organizationId: string, key: string) {
  const { rows } = await exec.query<Approval & { version_id: string }>(
    `SELECT v.id::text AS version_id, a.status, a.subject_author_id::text AS nominee,
            a.named_approver_ids::text[] AS named_approver_ids
       FROM public.ue_governance_instrument_versions v
      JOIN public.ue_authority_approval_requests a
        ON a.id = v.approval_request_id AND a.organization_id = v.organization_id
       AND a.subject_id = v.id AND a.subject_type = $3 AND a.risk_class = 'critical' AND a.required_approvals = 2
       AND a.proposed_by = v.authored_by
       AND a.eligible_capacities = ARRAY['executive']::text[] AND cardinality(a.adverse_user_ids) = 0
     WHERE v.organization_id = $1 AND v.instrument_kind = 'policy' AND v.instrument_key = $2`,
    [organizationId, key, PARENT_TRUSTEESHIP_SUBJECT],
  )
  return new Map(rows.map((row) => [row.version_id, row]))
}

function boundProposal(version: InstrumentVersionView, parent: string, constituent: string, approval?: Approval) {
  const parsed = storedProposal.safeParse(version.content)
  if (!parsed.success || !approval || !approvalStatus.safeParse(approval.status).success) return null
  const content = parsed.data
  if (content.parentOrganizationId !== parent || content.constituentOrganizationId !== constituent ||
      content.sourceInstrument !== version.sourceInstrument || version.approvedBy !== null || version.approvedAt !== null ||
      approval.nominee !== content.trusteeUserId || conflict(version.authoredBy, content.trusteeUserId, content.namedApproverIds) ||
      !validTerm(Date.parse(content.effectiveAt), Date.parse(content.expiresAt)) ||
      JSON.stringify([...approval.named_approver_ids].sort()) !== JSON.stringify([...content.namedApproverIds].sort()) ||
      instrumentContentHash(version.content) !== version.contentSha256) return null
  return { content, approval }
}

function acceptanceContent(version: InstrumentVersionView, parentOrganizationId: string, constituentOrganizationId: string, nominee: string) {
  return {
    schema: 'ue.parent-trusteeship.acceptance.v1',
    proposalId: version.id,
    proposalContentSha256: version.contentSha256,
    approvalRequestId: version.approvalRequestId,
    parentOrganizationId,
    constituentOrganizationId,
    nominee,
  }
}

async function readAcceptance(exec: SqlExecutor, version: InstrumentVersionView, parent: string, constituent: string, nominee: string) {
  const history = await readInstrumentHistory(exec, { organizationId: parent, kind, key: acceptanceKeyFor(version.id) })
  if (!history.versions.length) return null
  const [record] = history.versions
  if (history.versions.length !== 1 || record.version !== 1 || record.authoredBy !== nominee || record.approvalRequestId !== null ||
      record.approvedBy !== null || record.approvedAt !== null || record.sourceInstrument !== null ||
      record.contentSha256 !== instrumentContentHash(record.content) ||
      record.contentSha256 !== instrumentContentHash(acceptanceContent(version, parent, constituent, nominee))) {
    throw new AuthorityStoreError('PRECONDITION', 'PARENT_TRUSTEESHIP_ACCEPTANCE_RECONCILIATION_REQUIRED')
  }
  return { id: record.id, acceptedAt: record.authoredAt }
}

async function loadProposals(exec: SqlExecutor, parent: string, constituent: string) {
  const key = keyFor(constituent)
  const history = await readInstrumentHistory(exec, { organizationId: parent, kind, key })
  const states = await approvals(exec, parent, key)
  return history.versions.map((version) => ({
    version, bound: boundProposal(version, parent, constituent, states.get(version.id)),
  }))
}

type ProposalRecord = Awaited<ReturnType<typeof loadProposals>>[number]

function lifecycle(record: ProposalRecord, now: number) {
  if (!record.bound) return 'reconciliation_required'
  if (record.bound.approval.status === 'rejected' || record.bound.approval.status === 'withdrawn') return 'closed'
  return Date.parse(record.bound.content.expiresAt) <= now ? 'expired' : 'current'
}

function reconciled(records: ProposalRecord[], now: number) {
  const ids = new Set<string>()
  return records.every((record, index) => {
    const id = record.bound?.content.operationId
    if (!id || ids.has(id) || (lifecycle(record, now) === 'current' && index !== records.length - 1)) return false
    ids.add(id)
    return true
  })
}

/** Existing kernel recusals remain effective after a vote; acceptance grants no exemption. */
async function recusedParticipants(exec: SqlExecutor, organizationId: string, approvalRequestId: string, principals: string[]) {
  const { rows } = await exec.query<{ principal_user_id: string }>(`SELECT principal_user_id
    FROM public.ue_authority_recusals WHERE organization_id=$1 AND principal_user_id=ANY($2::text[])
      AND resource_type='approval_request' AND resource_id=$3 AND ${ACTIVE_RECUSAL_SQL}`,
  [organizationId, principals, approvalRequestId])
  return new Set(rows.map(row => row.principal_user_id))
}

async function readBoundAcceptance(exec: SqlExecutor, record: ProposalRecord, parent: string, constituent: string) {
  if (!record.bound) return null
  const receipt = await readAcceptance(exec, record.version, parent, constituent, record.bound.content.trusteeUserId)
  if (receipt && record.bound.approval.status !== 'satisfied') throw reconcile()
  return receipt
}

/** Parent-owned scope evidence only. A constituent must independently admit every actual mandate. */
export async function inspectAdoptedInterventionScope(exec: SqlExecutor, proposal: InterventionProposalScope, now: number, recordOrganizationId = proposal.parentOrganizationId) {
  const blocked = (reason: string) => ({ state: 'blocked' as const, reason, governingVersionId: null as string | null,
    constituentAuthorityIssued: false as const, providerVerification: 'not_established' as const })
  let history: Awaited<ReturnType<typeof readInstrumentHistory>>
  try {
    history = await readInstrumentHistory(exec, { organizationId: recordOrganizationId, kind,
      key: interventionInstrumentKey(proposal.constituentOrganizationId) })
  } catch (error) {
    // An unrelated/private namespace is not a reason to hide the nominee's own proposal or acceptance.
    // Neither unavailable history nor an older visible version may confer governing authority.
    if (error instanceof AuthorityStoreError && error.message === 'PRIVATE_GOVERNANCE_CURRENT_VERSION_UNAVAILABLE')
      return blocked('GOVERNING_INSTRUMENT_UNAVAILABLE')
    throw error
  }
  // Latest adopted version wins; an invalid adopted version never falls back to an older one.
  const version = history.versions.filter(row => row.approvedAt !== null).sort((a, b) => b.version - a.version)[0]
  if (!version) return blocked('GOVERNING_INSTRUMENT_MISSING')
  const request = version.approvalRequestId ? await loadIssuanceApproval(exec, recordOrganizationId, version.approvalRequestId) : null
  if (!request || request.status !== 'satisfied' || request.subjectType !== 'instrument_version' || request.subjectId !== version.id ||
      !version.approvedBy || version.approvedBy === version.authoredBy || !request.approvingLines.includes(version.approvedBy) ||
      !Number.isFinite(Date.parse(version.approvedAt!)) || Date.parse(version.approvedAt!) > now ||
      instrumentContentHash(version.content) !== version.contentSha256) return blocked('GOVERNING_INSTRUMENT_INVALID')
  const reason = interventionScopeProblem(version.content, proposal, now)
  if (reason) return { ...blocked(reason), governingVersionId: version.id }
  return { state: 'parent_scope_recorded' as const, reason: null, governingVersionId: version.id,
    constituentAuthorityIssued: false as const, providerVerification: 'not_established' as const }
}

export async function readParentTrusteeshipProposals(exec: SqlExecutor, deps: EnforcementDeps, actor: Actor, constituentId: string) {
  requireUuids(actor.organizationId, constituentId)
  const isExecutive = (await member(exec, deps, actor)).capacities.includes('executive')
  const parent = actor.organizationId.toLowerCase()
  const constituent = constituentId.toLowerCase()
  await lockProposals(exec, parent, keyFor(constituent))
  const records = await loadProposals(exec, parent, constituent)
  const now = clock(deps)
  const intact = reconciled(records, now)
  const out = []
  for (const record of records) {
    const own = record.bound?.content.trusteeUserId === actor.userId
    if (!isExecutive && !own) continue
    const acceptance = await readBoundAcceptance(exec, record, parent, constituent)
    const { approvedBy: _approvedBy, approvedAt: _approvedAt, ...version } = record.version
    const proposalStatus = intact ? lifecycle(record, now) : 'reconciliation_required'
    const recusals = own && record.version.approvalRequestId && record.bound
      ? await recusedParticipants(exec, parent, record.version.approvalRequestId, [actor.userId, ...record.bound.content.namedApproverIds]) : new Set<string>()
    out.push({
      ...version,
      content: record.bound ? version.content : null,
      approvalStatus: record.bound?.approval.status ?? 'reconciliation_required',
      proposalStatus,
      acceptance,
      intervention: record.bound ? await inspectAdoptedInterventionScope(exec, record.bound.content, now) : null,
      canAccept: own && !acceptance && proposalStatus === 'current' && record.bound?.approval.status === 'satisfied' && !recusals.has(actor.userId)
        && record.bound.content.namedApproverIds.filter(id => !recusals.has(id)).length >= 2,
      grantsAuthority: false as const,
    })
  }
  return out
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
  await lockParticipants(exec, actor, [input.trusteeUserId, ...input.namedApproverIds])
  await executive(exec, deps, actor)
  const target = constituentId.toLowerCase()
  const parent = actor.organizationId.toLowerCase()
  const key = keyFor(target)
  await lockProposals(exec, parent, key)
  if (target === parent || (await parentOf(target))?.toLowerCase() !== parent) {
    throw new AuthorityStoreError('NOT_FOUND', 'PARENT_TRUSTEESHIP_CONSTITUENT_NOT_FOUND')
  }
  if (conflict(actor.userId, input.trusteeUserId, input.namedApproverIds)) {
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
  const records = await loadProposals(exec, parent, target)
  const now = clock(deps)
  if (!reconciled(records, now)) throw reconcile()
  const existing = records.find((record) => record.bound?.content.operationId === input.operationId)
  if (existing) {
    const { id, authoredBy, contentSha256, approvalRequestId, version } = existing.version
    if (authoredBy !== actor.userId || contentSha256 !== instrumentContentHash(content)) {
      throw new AuthorityStoreError('IDEMPOTENCY_CONFLICT', 'PARENT_TRUSTEESHIP_PROPOSAL_MISMATCH')
    }
    await readBoundAcceptance(exec, existing, parent, target)
    return { versionId: id, version, contentSha256, approvalRequestId, replayed: true, grantsAuthority: false as const }
  }
  if (records.some((record) => lifecycle(record, now) === 'current')) {
    throw new AuthorityStoreError('PRECONDITION', 'PARENT_TRUSTEESHIP_LIVE_PROPOSAL_EXISTS')
  }
  if (!validTerm(effectiveAt.getTime(), expiresAt.getTime()) || expiresAt.getTime() <= now) {
    throw new AuthorityStoreError('PRECONDITION', 'PARENT_TRUSTEESHIP_TERM_INVALID')
  }
  // Replacement appends a new version and review request; predecessor evidence is never retired or rewritten.
  for (const record of records) await readBoundAcceptance(exec, record, parent, target)
  const users = [input.trusteeUserId, ...input.namedApproverIds]
  const members = await deps.memberships(exec, parent, users)
  for (const id of users) {
    const matches = members.filter((member) => member.organizationId === parent && member.userId === id)
    if (matches.length !== 1 || matches[0].status !== 'active' || (id !== input.trusteeUserId && !matches[0].capacities.includes('executive'))) {
      throw new AuthorityStoreError('DENIED', 'PARENT_TRUSTEESHIP_INELIGIBLE_PARTICIPANT')
    }
  }

  if (expiresAt.getTime() <= clock(deps)) throw new AuthorityStoreError('PRECONDITION', 'PARENT_TRUSTEESHIP_TERM_INVALID')
  const version = await appendInstrumentVersion(exec, deps, {
    organizationId: parent, authorUserId: actor.userId, kind, key, content,
    sourceInstrument: input.sourceInstrument, approval: PARENT_TRUSTEESHIP_SUBJECT, subjectAuthorId: input.trusteeUserId,
    namedApproverIds: input.namedApproverIds,
  }, audit)
  return { ...version, replayed: false, grantsAuthority: false as const }
}

/** Capture the nominee's acceptance of the exact reviewed record, without admitting a constituent session. */
export async function acceptParentTrusteeship(
  exec: SqlExecutor, deps: EnforcementDeps, actor: Actor, constituentId: string,
  supplied: z.input<typeof parentTrusteeshipAcceptanceBody>, parentOf: ParentOf, audit: AppointmentAudit,
) {
  requireUuids(actor.organizationId, constituentId)
  await member(exec, deps, actor)
  const { proposalId, proposalContentSha256 } = parentTrusteeshipAcceptanceBody.parse(supplied)
  const parent = actor.organizationId.toLowerCase()
  const constituent = constituentId.toLowerCase()
  const nominated = (await loadProposals(exec, parent, constituent)).find(({ version }) => version.id === proposalId)
  if (!nominated?.bound || nominated.bound.content.trusteeUserId !== actor.userId) {
    throw new AuthorityStoreError('NOT_FOUND', 'PARENT_TRUSTEESHIP_PROPOSAL_NOT_FOUND')
  }
  // Lock the immutable proposal's participants before reloading it and testing live standing.
  await lockParticipants(exec, actor, [nominated.version.authoredBy, ...nominated.bound.content.namedApproverIds])
  await lockProposals(exec, parent, keyFor(constituent))
  await member(exec, deps, actor)
  const records = await loadProposals(exec, parent, constituent)
  const selected = records.find(({ version }) => version.id === proposalId)
  if (!selected?.bound || selected.bound.content.trusteeUserId !== actor.userId ||
      selected.version.contentSha256 !== nominated.version.contentSha256 || selected.version.authoredBy !== nominated.version.authoredBy) {
    throw reconcile()
  }
  const { version, bound: { content, approval } } = selected
  if (!reconciled(records, clock(deps)) || !version.approvalRequestId) throw reconcile()
  if (proposalContentSha256 !== version.contentSha256) throw new AuthorityStoreError('IDEMPOTENCY_CONFLICT', 'PARENT_TRUSTEESHIP_PROPOSAL_MISMATCH')
  const existing = await readBoundAcceptance(exec, selected, parent, constituent)
  if (existing) return { ...existing, replayed: true, grantsAuthority: false as const }
  if (constituent === parent || (await parentOf(constituent))?.toLowerCase() !== parent) {
    throw new AuthorityStoreError('NOT_FOUND', 'PARENT_TRUSTEESHIP_CONSTITUENT_NOT_FOUND')
  }
  const expiresAt = Date.parse(content.expiresAt)
  if (expiresAt <= clock(deps)) {
    throw new AuthorityStoreError('PRECONDITION', 'PARENT_TRUSTEESHIP_TERM_INVALID')
  }
  const approvalProof = await loadIssuanceApproval(exec, parent, version.approvalRequestId)
  if (!approvalProof || approval.status !== 'satisfied' || approvalProof.status !== 'satisfied' ||
      approvalProof.subjectType !== PARENT_TRUSTEESHIP_SUBJECT || approvalProof.subjectId !== version.id) {
    throw new AuthorityStoreError('PRECONDITION', 'PARENT_TRUSTEESHIP_INDEPENDENT_REVIEW_REQUIRED')
  }
  const lines = [...new Set(approvalProof.approvingLines)].filter((line) =>
    line !== version.authoredBy && line !== actor.userId && content.namedApproverIds.includes(line))
  const recusals = await recusedParticipants(exec, parent, version.approvalRequestId, [actor.userId, ...lines])
  if (recusals.has(actor.userId)) throw new AuthorityStoreError('DENIED', 'PARENT_TRUSTEESHIP_NOMINEE_RECUSED')
  const members = await deps.memberships(exec, parent, lines)
  const independent = lines.filter((line) => {
    const standing = members.filter((row) => row.organizationId === parent && row.userId === line)
    return !recusals.has(line) && standing.length === 1 && standing[0].status === 'active' && standing[0].capacities.includes('executive')
  })
  if (independent.length < 2) {
    throw new AuthorityStoreError('PRECONDITION', 'PARENT_TRUSTEESHIP_INDEPENDENT_REVIEW_REQUIRED')
  }
  if (expiresAt <= clock(deps)) throw new AuthorityStoreError('PRECONDITION', 'PARENT_TRUSTEESHIP_TERM_INVALID')
  await appendInstrumentVersion(exec, deps, {
    organizationId: parent, authorUserId: actor.userId, kind, key: acceptanceKeyFor(proposalId),
    approval: PARENT_TRUSTEESHIP_ACCEPTANCE, content: acceptanceContent(version, parent, constituent, actor.userId),
  }, audit)
  const accepted = await readAcceptance(exec, version, parent, constituent, actor.userId)
  if (!accepted) throw new Error('Parent trusteeship acceptance readback is missing')
  return { ...accepted, replayed: false, grantsAuthority: false as const }
}
