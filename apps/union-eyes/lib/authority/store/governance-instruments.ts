import { TRANSFER_ENROLLMENT_PREFIX, transferEnrollmentSchema } from '@/lib/tenant-exit/transfer-enrollment-contract'
import { BRANCH_REPORTING_POLICY_KEY, branchReportingPolicySchema } from '@/lib/governance/branch-reporting-contract'
import { retentionObligationSchema, RETENTION_OBLIGATION_PREFIX, retentionObligationKey } from '@/lib/retention/retention-obligation-contract'
import { tenantExitClosurePlanSchema, EXIT_CLOSURE_PLAN_PREFIX } from '@/lib/tenant-exit/closure-plan-contract'
import { privateAuthorTransitionKey } from '@/lib/governance/private-author-transition-key'
/**
 * Authority store — versioned governance instruments (platform 0093).
 *
 * An organization's representation protocol, policies and authorized interpretations are kept as append-only versions.
 * Saving appends the next version, unapproved; it never overwrites an earlier one, so the approved version stays in force
 * while a revision waits and every version that decisions were made under is kept. The CURRENT version is the highest
 * approved version; the database refuses approving a version older than an approved one, so that pointer never moves back.
 *
 * Two approval modes:
 *   - `kernel`: appending opens an approval request bound to the exact version. Votes are the kernel's own
 *     `governance:approve` (named approver, or a live executive-office mandate with `approve`; one person one vote;
 *     recusal, adverse party and self-approval refused). Adoption rechecks the complete current independent quorum,
 *     including live offices, delegations, memberships and recusals. Later changes never invalidate adopted history.
 *   - `independent_actor`: the representation protocol's existing contract — approved by an active member other than the
 *     author, behind the route's administrator floor.
 *
 * Every mutation writes its audit record through the caller's transaction (and the kernel's own events through
 * auditAuthorityMutation), so the version and its audit commit or roll back together.
 */
import { createHash, randomUUID } from 'node:crypto'
import { isPrivateGovernanceKey, assertPrivateGovernanceIn, privateGovernanceCurrentIn } from '@/db/auth/private-governance-authority'
import { EXIT_PORTABILITY_PRIVATE_PREFIX, assertExitPortabilityPrivacyIn, exitPortabilityVersionGuardIn } from '@/db/auth/tenant-exit-portability-privacy'
import { portabilityClassificationSchema, EXIT_PORTABILITY_PREFIX } from '@/lib/tenant-exit/portability-contract'
import { institutionClassificationSchema } from '@/lib/tenant-exit/institution-catalogue-contract'
import { RESTORATION_RECEIPT_MODE, RESTORATION_RECEIPT_PREFIX, institutionalRestorationReceiptSchema } from '@/lib/governance/institutional-restoration-contract'
import { narSigningIdentityLifecycleSchema, NAR_SIGNING_IDENTITY_PREFIX } from '@/lib/audit/nar-signing-identity-contract'
import { PRIVATE_AUTHOR_TRANSITION_PREFIX, PRIVATE_AUTHOR_ACCEPTANCE_PREFIX, PRIVATE_AUTHOR_ACCEPTANCE_MODE, privateAuthorTransitionSchema, privateAuthorAcceptanceSchema } from '@/lib/governance/private-author-transition-contract'
import { privateAuthorTransitionAllowedIn } from '@/db/auth/private-author-transition'
import type { EnforcementDeps } from './enforce'
import { AuthorityStoreError, bindSessionActor, type SqlExecutor } from './executor'
import { loadIssuanceApproval } from './facts'
import { INSTRUMENT_ADOPTION_GUARD, INSTRUMENT_APPROVAL_AUTHORITY_CATALOG_QUERY, instrumentApprovalAuthorityViolations } from '@/db/auth/instrument-approval-authority'
import { physicalGuardViolations } from '@/db/auth/physical-guard-catalog'
import { openApprovalRequest, requirePrincipals, requireUuids } from './mutations'
import type { AppointmentAudit } from './steward-appointment'

type Row = Record<string, unknown>

export const INSTRUMENT_KINDS = ['representation_protocol', 'policy', 'interpretation'] as const
export type InstrumentKind = (typeof INSTRUMENT_KINDS)[number]
export const INSTRUMENT_VERSION_SUBJECT = 'instrument_version'
export const PARENT_TRUSTEESHIP_SUBJECT = 'parent_trusteeship'
export const PARENT_TRUSTEESHIP_PREFIX = 'parent-trusteeship.'
export const PARENT_TRUSTEESHIP_ACCEPTANCE = 'parent_trusteeship_acceptance'
export const PARENT_TRUSTEESHIP_ACCEPTANCE_PREFIX = `${PARENT_TRUSTEESHIP_PREFIX}acceptance.`
export const INSTRUMENT_KEY = /^[a-z0-9][a-z0-9_.-]{0,99}$/
export type InstrumentApprovalMode = 'kernel' | 'independent_actor'

/** Stable JSON (sorted keys) so the same content always hashes the same. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Row).sort().map((k) => `${JSON.stringify(k)}:${canonical((value as Row)[k])}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}
export const instrumentContentHash = (content: unknown): string => createHash('sha256').update(canonical(content)).digest('hex')

export interface InstrumentVersionView {
  id: string
  version: number
  content: unknown
  contentSha256: string
  sourceInstrument: string | null
  authoredBy: string
  authoredAt: string
  approvalRequestId: string | null
  approvedBy: string | null
  approvedAt: string | null
}

const iso = (v: unknown): string => (v instanceof Date ? v : new Date(String(v))).toISOString()
const mapVersion = (r: Row): InstrumentVersionView => ({
  id: String(r.id),
  version: Number(r.version),
  content: r.content,
  contentSha256: String(r.content_sha256),
  sourceInstrument: (r.source_instrument as string | null) ?? null,
  authoredBy: String(r.authored_by),
  authoredAt: iso(r.authored_at),
  approvalRequestId: r.approval_request_id ? String(r.approval_request_id) : null,
  approvedBy: (r.approved_by as string | null) ?? null,
  approvedAt: r.approved_at ? iso(r.approved_at) : null,
})

function requireInstrument(kind: string, key: string): asserts kind is InstrumentKind {
  if (!(INSTRUMENT_KINDS as readonly string[]).includes(kind)) throw new AuthorityStoreError('PRECONDITION', 'unknown instrument kind')
  if (!INSTRUMENT_KEY.test(key)) throw new AuthorityStoreError('PRECONDITION', 'instrument key must be a lowercase slug')
}

async function activeMember(exec: SqlExecutor, deps: EnforcementDeps, org: string, user: string): Promise<boolean> {
  const rows = (await deps.memberships(exec, org, [user])).filter((m) => m.userId === user && m.organizationId === org)
  return rows.length === 1 && rows[0].status === 'active'
}

export interface InstrumentHistory {
  kind: InstrumentKind
  key: string
  /** The highest approved version: the one in force. */
  current: InstrumentVersionView | null
  /** Unapproved versions newer than the current one, oldest first. */
  pending: InstrumentVersionView[]
  versions: InstrumentVersionView[]
  /** Reserved case-specific histories expose only the actor's visible rows. Current is independently checked globally. */
  visibility?: 'private_scoped'
}

export async function readInstrumentHistory(exec: SqlExecutor, i: { organizationId: string; kind: string; key: string }): Promise<InstrumentHistory> {
  requireUuids(i.organizationId)
  requireInstrument(i.kind, i.key)
  const privateHistory = i.key.startsWith(EXIT_PORTABILITY_PRIVATE_PREFIX) || isPrivateGovernanceKey(i.key)
  if (privateHistory && i.kind !== 'policy') throw new AuthorityStoreError('PRECONDITION', 'INSTRUMENT_KIND_RESERVED')
  await assertExitPortabilityPrivacyIn(exec, i.key)
  await assertPrivateGovernanceIn(exec, i.key)
  const versions = (
    await exec.query<Row>(
      `SELECT * FROM public.ue_governance_instrument_versions
        WHERE organization_id = $1 AND instrument_kind = $2 AND instrument_key = $3 ORDER BY version`,
      [i.organizationId, i.kind, i.key],
    )
  ).rows.map(mapVersion)
  const approved = versions.filter((v) => v.approvedAt !== null)
  const current = approved.length > 0 ? approved[approved.length - 1] : null
  if (!(await exitPortabilityVersionGuardIn(exec, i.organizationId, i.key, current, 'current')))
    throw new AuthorityStoreError('PRECONDITION', 'EXIT_PORTABILITY_CURRENT_PRIVATE_VERSION_UNAVAILABLE')
  if (!(await privateGovernanceCurrentIn(exec, i.organizationId, i.key, current, 'current')))
    throw new AuthorityStoreError('PRECONDITION', 'PRIVATE_GOVERNANCE_CURRENT_VERSION_UNAVAILABLE')
  const pending = versions.filter((v) => v.approvedAt === null && (!current || v.version > current.version))
  return { kind: i.kind, key: i.key, current, pending, versions, ...(privateHistory ? { visibility: 'private_scoped' as const } : {}) }
}

export interface AppendInstrumentVersionInput {
  organizationId: string
  authorUserId: string
  kind: InstrumentKind
  key: string
  content: unknown
  sourceInstrument?: string | null
  approval: InstrumentApprovalMode | typeof PARENT_TRUSTEESHIP_SUBJECT | typeof PARENT_TRUSTEESHIP_ACCEPTANCE | typeof RESTORATION_RECEIPT_MODE | typeof PRIVATE_AUTHOR_ACCEPTANCE_MODE
  subjectAuthorId?: string
  /** kernel mode: named approvers (never the author). When empty, only live executive-office mandates with `approve` decide. */
  namedApproverIds?: readonly string[]
}

export async function appendInstrumentVersion(
  exec: SqlExecutor,
  deps: EnforcementDeps,
  i: AppendInstrumentVersionInput,
  audit: AppointmentAudit,
): Promise<{ versionId: string; version: number; contentSha256: string; approvalRequestId: string | null }> {
  requireUuids(i.organizationId)
  requirePrincipals(i.authorUserId, ...(i.namedApproverIds ?? []))
  requireInstrument(i.kind, i.key)
  if (isPrivateGovernanceKey(i.key) && (i.kind !== 'policy' || !['kernel', RESTORATION_RECEIPT_MODE, PRIVATE_AUTHOR_ACCEPTANCE_MODE].includes(i.approval)))
    throw new AuthorityStoreError('PRECONDITION', 'PRIVATE_GOVERNANCE_KERNEL_ADOPTION_REQUIRED')
  if (i.key.startsWith(EXIT_PORTABILITY_PREFIX)) {
    const privatePlan = portabilityClassificationSchema.or(institutionClassificationSchema).safeParse(i.content)
    const named = [...new Set(i.namedApproverIds ?? [])]
    if (i.kind !== 'policy' || i.approval !== 'kernel' || !privatePlan.success ||
        privatePlan.data.organizationId !== i.organizationId || i.key !== EXIT_PORTABILITY_PREFIX + privatePlan.data.programmeId ||
        named.length < (privatePlan.data.schema === 'ue.exit-institution-classification.v1' ? 2 : 1) || named.includes(i.authorUserId) || named.includes(privatePlan.data.capturePrincipalId))
      throw new AuthorityStoreError('PRECONDITION', 'EXIT_PORTABILITY_PRIVATE_KERNEL_ADOPTION_REQUIRED')
  }
  const authorTransition = i.key.startsWith(PRIVATE_AUTHOR_TRANSITION_PREFIX)
  const transition = authorTransition ? privateAuthorTransitionSchema.parse(i.content) : null
  if (transition && (i.kind !== 'policy' || i.approval !== 'kernel' || transition.organizationId !== i.organizationId ||
      i.key !== privateAuthorTransitionKey(transition.instrumentKey) || transition.newAuthorId === i.authorUserId ||
      !(isPrivateGovernanceKey(transition.instrumentKey) || transition.instrumentKey.startsWith(EXIT_PORTABILITY_PREFIX))))
    throw new AuthorityStoreError('PRECONDITION', 'PRIVATE_AUTHOR_EXACT_PLAN_REQUIRED')
  const authorAcceptance = i.approval === PRIVATE_AUTHOR_ACCEPTANCE_MODE
  const authorAcceptanceReserved = i.key.startsWith(PRIVATE_AUTHOR_ACCEPTANCE_PREFIX)
  const acceptance = privateAuthorAcceptanceSchema.safeParse(i.content)
  if (authorAcceptance !== authorAcceptanceReserved || (authorAcceptance && (i.kind !== 'policy' || !acceptance.success ||
      acceptance.data.organizationId !== i.organizationId || acceptance.data.newAuthorId !== i.authorUserId ||
      i.key !== PRIVATE_AUTHOR_ACCEPTANCE_PREFIX + acceptance.data.transitionVersionId)))
    throw new AuthorityStoreError('PRECONDITION', 'PRIVATE_AUTHOR_EXACT_NOMINEE_ACCEPTANCE_REQUIRED')
  const parentTrusteeship = i.approval === PARENT_TRUSTEESHIP_SUBJECT
  const parentAcceptance = i.approval === PARENT_TRUSTEESHIP_ACCEPTANCE
  const restorationReceipt = i.approval === RESTORATION_RECEIPT_MODE
  const restorationReserved = i.key.startsWith(RESTORATION_RECEIPT_PREFIX)
  const receipt = institutionalRestorationReceiptSchema.safeParse(i.content)
  if (restorationReserved !== restorationReceipt || (restorationReserved &&
    (i.kind !== 'policy' || !receipt.success || receipt.data.organizationId !== i.organizationId ||
      receipt.data.recorderUserId !== i.authorUserId || i.key !== `${RESTORATION_RECEIPT_PREFIX}${receipt.data.predecessorMandateId}`))) {
    throw new AuthorityStoreError('PRECONDITION', 'INSTRUMENT_KIND_RESERVED')
  }
  const reserved = i.key.startsWith(PARENT_TRUSTEESHIP_PREFIX)
  if (reserved !== (parentTrusteeship || parentAcceptance) ||
      (reserved && (i.kind !== 'policy' || i.key.startsWith(PARENT_TRUSTEESHIP_ACCEPTANCE_PREFIX) !== parentAcceptance))) {
    throw new AuthorityStoreError('PRECONDITION', 'INSTRUMENT_KIND_RESERVED')
  }
  await bindSessionActor(exec, i.authorUserId, 'author')
  const named = [...new Set(i.namedApproverIds ?? [])]
  const recipient = i.content&&typeof i.content==='object'?(i.content as Row).recipient:undefined
  const encryptedTransfer = i.key.startsWith(TRANSFER_ENROLLMENT_PREFIX)&&!!recipient&&typeof recipient==='object'&&'encryption' in recipient
  if(encryptedTransfer){
    const plan=transferEnrollmentSchema.safeParse(i.content)
    if(!plan.success||i.kind!=='policy'||i.approval!=='kernel'||plan.data.organizationId!==i.organizationId||i.key!==TRANSFER_ENROLLMENT_PREFIX+plan.data.operationId||named.length<2||named.includes(plan.data.initiatedBy))
      throw new AuthorityStoreError('PRECONDITION','EXIT_TRANSFER_ENCRYPTION_CRITICAL_INDEPENDENT_APPROVAL_REQUIRED')
  }
  const branchReporting = i.key === BRANCH_REPORTING_POLICY_KEY
  if (branchReporting) {
    const policy=branchReportingPolicySchema.safeParse(i.content)
    if(!policy.success || i.kind!=='policy' || i.approval!=='kernel' || policy.data.organizationId!==i.organizationId ||
       policy.data.publisherUserId!==i.authorUserId || named.length<2 || named.includes(policy.data.recipientUserId))
      throw new AuthorityStoreError('PRECONDITION','BRANCH_PUBLICATION_CRITICAL_POLICY_REQUIRED')
  }
  const closurePlan = i.key.startsWith(EXIT_CLOSURE_PLAN_PREFIX)
  if (closurePlan) {
    const plan=tenantExitClosurePlanSchema.safeParse(i.content)
    if (!plan.success || i.kind!=='policy' || i.approval!=='kernel' || plan.data.organizationId!==i.organizationId ||
        i.key!==EXIT_CLOSURE_PLAN_PREFIX+plan.data.programmeId || named.length<2 || named.includes(plan.data.initiatedBy))
      throw new AuthorityStoreError('PRECONDITION','EXIT_CLOSURE_CRITICAL_INDEPENDENT_APPROVAL_REQUIRED')
  }
  const primaryTargets = i.content&&typeof i.content==='object'?(i.content as Row).primaryTargets:undefined
  const copyTargets = i.content&&typeof i.content==='object'?(i.content as Row).copyTargets:undefined
  const retentionPrimary = i.key.startsWith(RETENTION_OBLIGATION_PREFIX)&&((Array.isArray(primaryTargets)&&primaryTargets.length>0)||(Array.isArray(copyTargets)&&copyTargets.length>0))
  if(retentionPrimary){
    const plan=retentionObligationSchema.safeParse(i.content)
    if(!plan.success||i.kind!=='policy'||i.approval!=='kernel'||plan.data.organizationId!==i.organizationId||retentionObligationKey(plan.data.obligationId)!==i.key||named.length<2)
      throw new AuthorityStoreError('PRECONDITION','RETENTION_PRIMARY_CRITICAL_INDEPENDENT_APPROVAL_REQUIRED')
  }
  const signingActivation = i.key.startsWith(NAR_SIGNING_IDENTITY_PREFIX) &&
    !!i.content && typeof i.content === 'object' && (i.content as Row).state === 'activation_approved'
  if (signingActivation) {
    const activation = narSigningIdentityLifecycleSchema.safeParse(i.content)
    if (!activation.success || i.kind !== 'policy' || i.approval !== 'kernel' || named.length < 2 ||
        activation.data.organizationId !== i.organizationId)
      throw new AuthorityStoreError('PRECONDITION', 'NAR_SIGNING_ACTIVATION_CRITICAL_APPROVAL_REQUIRED')
  }
  if (transition && (named.length < 2 || named.includes(transition.newAuthorId)))
    throw new AuthorityStoreError('PRECONDITION', 'PRIVATE_AUTHOR_CRITICAL_INDEPENDENT_APPROVAL_REQUIRED')
  if (named.includes(i.authorUserId)) throw new AuthorityStoreError('DENIED', 'SELF_APPROVAL: the author cannot be a named approver')
  for (const approver of named) {
    if (!(await activeMember(exec, deps, i.organizationId, approver))) {
      throw new AuthorityStoreError('DENIED', 'NOT_AN_ACTIVE_MEMBER: a named approver is not an active member of this organization')
    }
  }
  if (!(await activeMember(exec, deps, i.organizationId, i.authorUserId))) {
    throw new AuthorityStoreError('DENIED', 'NOT_AN_ACTIVE_MEMBER: the author is not an active member of this organization')
  }
  if (i.content === undefined || i.content === null) throw new AuthorityStoreError('PRECONDITION', 'content is required')
  // One writer per instrument at a time: the next version number is decided under this lock (the database re-checks it).
  await assertExitPortabilityPrivacyIn(exec, i.key)
  await assertPrivateGovernanceIn(exec, i.key)
  if (i.key.startsWith(NAR_SIGNING_IDENTITY_PREFIX))
    await exec.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`ue_nar_signing_org:${i.organizationId}`])
  if (transition) {
    for (const key of [i.key, transition.instrumentKey].sort()) await exec.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`ue_instrument:${i.organizationId}:policy:${key}`])
    if (!(await privateAuthorTransitionAllowedIn(exec,i.organizationId,transition.instrumentKey,transition.predecessor.versionId,transition.predecessor.contentSha256,'propose')))
      throw new AuthorityStoreError('PRECONDITION','PRIVATE_AUTHOR_EXACT_PREDECESSOR_AUTHOR_REQUIRED')
    const disclosed = await readInstrumentHistory(exec,{organizationId:i.organizationId,kind:'policy',key:transition.instrumentKey})
    if (transition.historicalReferences.some(ref=>!disclosed.versions.some(v=>v.id===ref.versionId&&v.contentSha256===ref.contentSha256&&v.approvedAt!==null)))
      throw new AuthorityStoreError('PRECONDITION','PRIVATE_AUTHOR_VISIBLE_HISTORY_REFERENCE_REQUIRED')
  } else await exec.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`ue_instrument:${i.organizationId}:${i.kind}:${i.key}`])
  if (!transition && !(await privateGovernanceCurrentIn(exec, i.organizationId, i.key, null, 'append_visible_history')))
    throw new AuthorityStoreError('PRECONDITION', 'PRIVATE_GOVERNANCE_AUTHOR_TRANSITION_REQUIRED')
  if (!(await exitPortabilityVersionGuardIn(exec, i.organizationId, i.key, null, 'append_visible_history')))
    throw new AuthorityStoreError('PRECONDITION', 'EXIT_PORTABILITY_AUTHOR_TRANSITION_UNSUPPORTED')
  const latest = (
    await exec.query<Row>(
      `SELECT coalesce(max(version), 0)::int AS v FROM public.ue_governance_instrument_versions
        WHERE organization_id = $1 AND instrument_kind = $2 AND instrument_key = $3`,
      [i.organizationId, i.kind, i.key],
    )
  ).rows[0]
  const version = Number(latest?.v ?? 0) + 1
  const versionId = randomUUID()
  const contentSha256 = instrumentContentHash(i.content)
  let approvalRequestId: string | null = null
  if (i.approval === 'kernel' || parentTrusteeship) approvalRequestId = randomUUID()
  await exec.query(
    `INSERT INTO public.ue_governance_instrument_versions
       (id, organization_id, instrument_kind, instrument_key, version, content, content_sha256, source_instrument, authored_by, approval_request_id)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10)`,
    [versionId, i.organizationId, i.kind, i.key, version, JSON.stringify(i.content), contentSha256, i.sourceInstrument ?? null, i.authorUserId, approvalRequestId],
  )
  if (approvalRequestId) {
    await openApprovalRequest(exec, {
      id: approvalRequestId,
      organizationId: i.organizationId,
      subjectType: parentTrusteeship ? PARENT_TRUSTEESHIP_SUBJECT : INSTRUMENT_VERSION_SUBJECT,
      subjectId: versionId,
      proposedBy: i.authorUserId,
      subjectAuthorId: parentTrusteeship ? i.subjectAuthorId : i.authorUserId,
      requiredApprovals: parentTrusteeship || signingActivation || authorTransition || closurePlan || retentionPrimary || branchReporting || encryptedTransfer || (i.key.startsWith(EXIT_PORTABILITY_PREFIX) && (i.content as Row).schema === 'ue.exit-institution-classification.v1') ? 2 : 1,
      riskClass: parentTrusteeship || signingActivation || authorTransition || closurePlan || retentionPrimary || branchReporting || encryptedTransfer || (i.key.startsWith(EXIT_PORTABILITY_PREFIX) && (i.content as Row).schema === 'ue.exit-institution-classification.v1') ? 'critical' : 'medium',
      namedApproverIds: named,
      ...(parentTrusteeship ? { eligibleCapacities: ['executive'] } : {}),
    })
  }
  await audit({
    organizationId: i.organizationId,
    userId: i.authorUserId,
    action: restorationReceipt ? 'governance.institutional_restoration.record' : parentAcceptance ? 'governance.parent_trusteeship.accept' : `governance_instrument.${i.kind}.append`,
    resourceType: 'ue_governance_instrument_versions',
    resourceId: versionId,
    details: { kind: i.kind, key: i.key, version, contentSha256, approvalRequestId },
  })
  return { versionId, version, contentSha256, approvalRequestId }
}

/** Exact source reader fences the full participant set before any version row lock. */
async function currentInstrumentApproval(exec: SqlExecutor, org: string, version: string, line: string | null) {
  if (instrumentApprovalAuthorityViolations((await exec.query(INSTRUMENT_APPROVAL_AUTHORITY_CATALOG_QUERY)).rows).length ||
      (await physicalGuardViolations(INSTRUMENT_ADOPTION_GUARD, async sql => (await exec.query(sql)).rows)).length)
    throw new AuthorityStoreError('PRECONDITION', 'STORE_UNAPPLIED: exact instrument approval reader is required')
  return (await exec.query<{ allowed: boolean }>('SELECT public.ue_instrument_approval_current($1,$2,$3) AS allowed', [org, version, line])).rows[0]?.allowed === true
}

export async function approveInstrumentVersion(
  exec: SqlExecutor,
  deps: EnforcementDeps,
  i: { organizationId: string; actorUserId: string; kind: InstrumentKind; key: string; versionId: string; approval: InstrumentApprovalMode },
  audit: AppointmentAudit,
): Promise<{ versionId: string; version: number; approvedBy: string; approvedAt: string }> {
  requireUuids(i.organizationId, i.versionId)
  requirePrincipals(i.actorUserId)
  requireInstrument(i.kind, i.key)
  if (i.key.startsWith(PARENT_TRUSTEESHIP_PREFIX) || i.key.startsWith(RESTORATION_RECEIPT_PREFIX) || i.key.startsWith(PRIVATE_AUTHOR_ACCEPTANCE_PREFIX)) {
    throw new AuthorityStoreError('PRECONDITION', 'INSTRUMENT_KIND_RESERVED')
  }
  await bindSessionActor(exec, i.actorUserId, 'approver')
  if (!(await activeMember(exec, deps, i.organizationId, i.actorUserId))) {
    throw new AuthorityStoreError('DENIED', 'NOT_AN_ACTIVE_MEMBER: the actor is not an active member of this organization')
  }
  await assertExitPortabilityPrivacyIn(exec, i.key)
  await assertPrivateGovernanceIn(exec, i.key)
  if (i.key.startsWith(NAR_SIGNING_IDENTITY_PREFIX))
    await exec.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`ue_nar_signing_org:${i.organizationId}`])
  if (i.key.startsWith(EXIT_PORTABILITY_PRIVATE_PREFIX) || isPrivateGovernanceKey(i.key)) {
    if (i.kind !== 'policy') throw new AuthorityStoreError('PRECONDITION', 'INSTRUMENT_KIND_RESERVED')
  }
  // Every adoption shares the namespace writer fence before canonical principal/resource quorum locks.
  await exec.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`ue_instrument:${i.organizationId}:${i.kind}:${i.key}`])
  const candidate = (await exec.query<Row>(`SELECT id,approved_at,approval_request_id FROM public.ue_governance_instrument_versions
    WHERE organization_id=$1 AND id=$2 AND instrument_kind=$3 AND instrument_key=$4`, [i.organizationId,i.versionId,i.kind,i.key])).rows[0]
  if (!candidate) throw new AuthorityStoreError('NOT_FOUND', 'instrument version not found in this organization')
  if (candidate.approved_at) throw new AuthorityStoreError('ALREADY_TERMINAL', 'this version is already approved')
  if (i.approval === 'independent_actor' && candidate.approval_request_id)
    throw new AuthorityStoreError('PRECONDITION', 'APPROVAL_NOT_SATISFIED: kernel adoption cannot use independent-actor approval')
  if (i.approval === 'kernel' && !(await currentInstrumentApproval(exec,i.organizationId,i.versionId,null)))
    throw new AuthorityStoreError('PRECONDITION', 'APPROVAL_NOT_SATISFIED: a complete independent quorum must remain authorized')
  const row = (
    await exec.query<Row>(
      `SELECT * FROM public.ue_governance_instrument_versions
        WHERE organization_id = $1 AND id = $2 AND instrument_kind = $3 AND instrument_key = $4 FOR UPDATE`,
      [i.organizationId, i.versionId, i.kind, i.key],
    )
  ).rows[0]
  if (!row) throw new AuthorityStoreError('NOT_FOUND', 'instrument version not found in this organization')
  const v = mapVersion(row)
  if (v.approvedAt) throw new AuthorityStoreError('ALREADY_TERMINAL', 'this version is already approved')
  if (!(await exitPortabilityVersionGuardIn(exec, i.organizationId, i.key, v, 'approve')))
    throw new AuthorityStoreError('PRECONDITION', 'INSTRUMENT_VERSION_STALE: exact private candidate is unavailable or a newer version is approved')
  if (!(await privateGovernanceCurrentIn(exec, i.organizationId, i.key, v, 'approve')))
    throw new AuthorityStoreError('PRECONDITION', 'INSTRUMENT_VERSION_STALE: exact private governance candidate is unavailable or a newer version is approved')
  const newer = await exec.query(
    `SELECT 1 FROM public.ue_governance_instrument_versions
      WHERE organization_id = $1 AND instrument_kind = $2 AND instrument_key = $3 AND version > $4 AND approved_at IS NOT NULL`,
    [i.organizationId, i.kind, i.key, v.version],
  )
  if (newer.rows.length > 0) throw new AuthorityStoreError('PRECONDITION', 'INSTRUMENT_VERSION_STALE: a newer version is already approved')

  let approvedBy: string
  if (i.approval === 'independent_actor') {
    if (i.actorUserId === v.authoredBy) throw new AuthorityStoreError('DENIED', 'SELF_APPROVAL: a version must be approved by someone other than its author')
    approvedBy = i.actorUserId
  } else {
    if (!v.approvalRequestId) throw new AuthorityStoreError('PRECONDITION', 'APPROVAL_NOT_SATISFIED: no approval request is bound to this version')
    const approval = await loadIssuanceApproval(exec, i.organizationId, v.approvalRequestId)
    if (!approval || approval.status !== 'satisfied' || approval.subjectType !== INSTRUMENT_VERSION_SUBJECT || approval.subjectId !== v.id) {
      throw new AuthorityStoreError('PRECONDITION', 'APPROVAL_NOT_SATISFIED: the approval bound to this version is not satisfied')
    }
    const independent: string[] = []
    for (const line of new Set(approval.approvingLines)) {
      if (line !== v.authoredBy && (await activeMember(exec, deps, i.organizationId, line)) &&
          await currentInstrumentApproval(exec, i.organizationId, v.id, line)) independent.push(line)
    }
    if (independent.length < 1) throw new AuthorityStoreError('PRECONDITION', 'APPROVAL_NOT_SATISFIED: no independent current approving line remains')
    approvedBy = independent.sort()[0]
  }
  if (i.approval === 'kernel' && !(await currentInstrumentApproval(exec,i.organizationId,v.id,approvedBy)))
    throw new AuthorityStoreError('PRECONDITION', 'APPROVAL_NOT_SATISFIED: current quorum changed before adoption')
  const updated = (
    await exec.query<Row>(
      `UPDATE public.ue_governance_instrument_versions SET approved_by = $3, approved_at = now()
        WHERE organization_id = $1 AND id = $2 AND approved_at IS NULL RETURNING approved_at`,
      [i.organizationId, i.versionId, approvedBy],
    )
  ).rows[0]
  if (!updated) throw new AuthorityStoreError('ALREADY_TERMINAL', 'this version is already approved')
  await audit({
    organizationId: i.organizationId,
    userId: i.actorUserId,
    action: `governance_instrument.${i.kind}.approve`,
    resourceType: 'ue_governance_instrument_versions',
    resourceId: i.versionId,
    details: { kind: i.kind, key: i.key, version: v.version, approvedBy, mode: i.approval, approvalRequestId: v.approvalRequestId },
  })
  return { versionId: i.versionId, version: v.version, approvedBy, approvedAt: iso(updated.approved_at) }
}
