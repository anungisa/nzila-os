/**
 * Governed matters store. Every write runs in the caller's own tenant transaction with its same-transaction audit record
 * (the storage guard refuses COMMIT without it); a matter, its acts and its roster are visible only to its live parties.
 * Decisions are decided by the kernel's facts: the decider must hold an effective mandate of the kind and power the
 * organization's adopted `policy/governed-matters` instrument names for that act, and is never the matter's own subject.
 */
import { createHash, randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import { sqlIn } from '@/lib/db/sql-in'
import { drizzleExecutor, kernelDeps } from '@/lib/authority/store/route-adapter'
import { changeMandate } from '@/lib/authority/store/lifecycle'
import { liveMembershipRoleIn } from '@/lib/authority/store/live-membership-role'
import { getRoleLevel, UserRole } from '@/lib/auth/roles'
import { readInstrumentHistory } from '@/lib/authority/store/governance-instruments'
import { loadHolderMandates } from '@/lib/authority/store/facts'
import { assessMandate } from '@/lib/authority/common'
import { MATTER_TYPES, type MatterTypeDefinition } from './definitions'
import {
  committeeDelegationRefusal, committeePowersStillLive, endEquityGrant, equityGrantIsLive, installedSuccessorRefusal,
} from './linked-records'
import { refusalWords } from './refusal-words'
import { activeMembershipSource } from '@/lib/authority/store/active-membership-source'
import {
  admitAct,
  GOVERNED_MATTER_POLICY_KEY,
  isClosed,
  readGovernedMatterPolicy,
  rosterOf,
  type GovernedMatterPolicy,
  type RecordedAct,
} from './rules'

export interface MatterActor {
  organizationId: string
  userId: string
}

export class GovernedMatterError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    /** The condition that failed, in English and French, when the code alone does not say it. */
    readonly detail?: string,
    readonly detailFr?: string,
  ) {
    super(refusalWords(code, detail, detailFr).message)
  }
  get messageFr(): string {
    return refusalWords(this.code, this.detail, this.detailFr).messageFr
  }
}

const rows = <T>(result: unknown): T[] =>
  (Array.isArray(result) ? result : ((result as { rows?: T[] }).rows ?? [])) as T[]

const iso = (v: unknown) => (v instanceof Date ? v : new Date(String(v))).toISOString()

export interface MatterSummary {
  id: string
  matterType: string
  title: string
  subjectMemberUserId: string | null
  openedBy: string
  openedAt: string
  lastAct: string
  revision: number
  closed: boolean
  myRole: string | null
}

export interface MatterActView {
  revision: number
  act: string
  payload: Record<string, unknown>
  evidenceRef: string | null
  decisionMandateId: string | null
  recordedBy: string
  recordedAt: string
  /** Fields this reader's role may not read. Their values never leave the store. */
  withheld?: string[]
}

export interface MatterView extends MatterSummary {
  acts: MatterActView[]
  roster: { principalUserId: string; role: string }[]
}

async function adoptedPolicy(tx: RLSTx, organizationId: string): Promise<GovernedMatterPolicy | null> {
  const history = await readInstrumentHistory(drizzleExecutor(tx), { organizationId, kind: 'policy', key: GOVERNED_MATTER_POLICY_KEY })
  if (!history.current) return null
  return readGovernedMatterPolicy(history.current.content)
}

async function audit(tx: RLSTx, actor: MatterActor, action: string, resourceId: string, operationId: string, details: Record<string, unknown>) {
  await persistAtomicAudit(tx, {
    organizationId: actor.organizationId,
    userId: actor.userId,
    action,
    resourceType: 'governed_matter',
    resourceId,
    details: { ...details, operationId },
  })
}

function typeOf(key: string): MatterTypeDefinition {
  const type = MATTER_TYPES[key]
  if (!type) throw new GovernedMatterError(400, 'UNKNOWN_MATTER_TYPE')
  return type
}

async function insertAct(
  tx: RLSTx,
  actor: MatterActor,
  matterId: string,
  revision: number,
  act: string,
  payload: Record<string, unknown>,
  evidenceRef: string | null,
  decisionMandateId: string | null,
  operationId: string,
) {
  const id = randomUUID()
  await tx.execute(sql`INSERT INTO public.ue_governed_matter_acts(id,organization_id,matter_id,revision,act,payload,evidence_ref,decision_mandate_id,recorded_by,operation_id)
    VALUES(${id}::uuid,${actor.organizationId}::uuid,${matterId}::uuid,${revision},${act},${JSON.stringify(payload)}::jsonb,${evidenceRef},${decisionMandateId}::uuid,${actor.userId},${operationId}::uuid)`)
  await audit(tx, actor, `governed_matter.act.${act}`, id, operationId, { matterId, revision, act })
  return id
}

async function insertParty(
  tx: RLSTx,
  actor: MatterActor,
  matterId: string,
  revision: number,
  principal: string,
  role: string,
  action: 'granted' | 'revoked',
  operationId: string,
) {
  const id = randomUUID()
  // Each table carries its own operation identity; the party row derives one from the act's so a replay stays exact.
  const partyOperation = derivedOperation(operationId, 'party')
  await tx.execute(sql`INSERT INTO public.ue_governed_matter_parties(id,organization_id,matter_id,revision,principal_user_id,party_role,action,recorded_by,operation_id)
    VALUES(${id}::uuid,${actor.organizationId}::uuid,${matterId}::uuid,${revision},${principal},${role},${action},${actor.userId},${partyOperation}::uuid)`)
  await audit(tx, actor, `governed_matter.party_${action}`, id, partyOperation, { matterId, revision, principalUserId: principal, role })
}

/** A deterministic UUID derived from an operation, so one command writes the same identities when replayed. */
export function derivedOperation(operationId: string, purpose: string): string {
  const h = createHash('sha256').update(`${operationId}:${purpose}`).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/** The acts of each matter named, in order. A matter whose acts the caller may not read has no entry. */
async function readActsOf(tx: RLSTx, matterIds: readonly string[]): Promise<Map<string, MatterActView[]>> {
  const found = new Map<string, MatterActView[]>()
  if (!matterIds.length) return found
  const list = rows<Record<string, unknown>>(await tx.execute(sql`SELECT matter_id,revision,act,payload,evidence_ref,decision_mandate_id,recorded_by,recorded_at
    FROM public.ue_governed_matter_acts WHERE ${sqlIn(sql`matter_id`, matterIds)} ORDER BY matter_id,revision`))
  for (const r of list) found.set(String(r.matter_id), [...(found.get(String(r.matter_id)) ?? []), actView(r)])
  return found
}
const actView = (r: Record<string, unknown>): MatterActView => ({
    revision: Number(r.revision),
    act: String(r.act),
    payload: (typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload) as Record<string, unknown>,
    evidenceRef: (r.evidence_ref as string | null) ?? null,
    decisionMandateId: (r.decision_mandate_id as string | null) ?? null,
    recordedBy: String(r.recorded_by),
    recordedAt: iso(r.recorded_at),
  })

async function readMatterRow(tx: RLSTx, actor: MatterActor, matterId: string) {
  const [row] = rows<Record<string, unknown>>(await tx.execute(sql`SELECT id,matter_type,title,subject_member_user_id,opened_by,opened_at
    FROM public.ue_governed_matters WHERE organization_id=${actor.organizationId}::uuid AND id=${matterId}::uuid`))
  // Not a party: indistinguishable from a matter that does not exist.
  if (!row) throw new GovernedMatterError(404, 'MATTER_NOT_FOUND')
  return row
}

function summarize(row: Record<string, unknown>, acts: MatterActView[], actor: MatterActor): MatterView {
  const type = typeOf(String(row.matter_type))
  const history: RecordedAct[] = acts.map((a) => ({ act: a.act, revision: a.revision, payload: a.payload, recordedAt: a.recordedAt, recordedBy: a.recordedBy }))
  const roster = rosterOf(history)
  const last = acts[acts.length - 1]
  return {
    id: String(row.id),
    matterType: type.key,
    title: String(row.title),
    subjectMemberUserId: (row.subject_member_user_id as string | null) ?? null,
    openedBy: String(row.opened_by),
    openedAt: iso(row.opened_at),
    lastAct: last?.act ?? 'opened',
    revision: last?.revision ?? 0,
    closed: isClosed(history, type),
    myRole: roster.get(actor.userId) ?? null,
    acts,
    roster: [...roster.entries()].map(([principalUserId, role]) => ({ principalUserId, role })),
  }
}

/** The matter as the rules read it, restricted fields included. It is never what a caller is answered. */
async function matterRecordIn(tx: RLSTx, actor: MatterActor, matterId: string): Promise<MatterView> {
  const row = await readMatterRow(tx, actor, matterId)
  const acts = (await readActsOf(tx, [matterId])).get(matterId)
  if (!acts) throw new GovernedMatterError(404, 'MATTER_NOT_FOUND')
  return summarize(row, acts, actor)
}

export async function readMatterIn(tx: RLSTx, actor: MatterActor, matterId: string): Promise<MatterView> {
  const matter = await matterRecordIn(tx, actor, matterId)
  const restricted = typeOf(matter.matterType).restrictedOpening
  if (!restricted || (restricted.readers as readonly (string | null)[]).includes(matter.myRole)) return matter
  return {
    ...matter,
    acts: matter.acts.map((act) => act.act !== 'opened' ? act : {
      ...act,
      payload: Object.fromEntries(Object.entries(act.payload).filter(([field]) => !restricted.fields.includes(field))),
      withheld: restricted.fields.filter((field) => field in act.payload),
    }),
  }
}

/** The caller's matters, newest first, a batch at a time: every one the store holds for them is reached. */
async function* mattersOf(tx: RLSTx, actor: MatterActor, matterType: string | undefined, before?: string): AsyncGenerator<MatterView> {
  for (let last = before, more = true; more;) {
    const list = rows<Record<string, unknown>>(await tx.execute(sql`SELECT m.id,m.matter_type,m.title,m.subject_member_user_id,m.opened_by,m.opened_at
      FROM public.ue_governed_matters m WHERE m.organization_id=${actor.organizationId}::uuid
      ${matterType ? sql`AND m.matter_type=${matterType}` : sql``}
      ${last ? sql`AND (m.opened_at,m.id) < (SELECT p.opened_at,p.id FROM public.ue_governed_matters p WHERE p.id=${last}::uuid)` : sql``}
      ORDER BY m.opened_at DESC, m.id DESC LIMIT ${MATTER_PAGE}`))
    const acts = await readActsOf(tx, list.map((row) => String(row.id)))
    // The opener of a matter whose roster was never opened, or a revoked party, reads no acts: not theirs to see.
    for (const row of list) if (acts.has(String(row.id))) yield summarize(row, acts.get(String(row.id))!, actor)
    last = list.length ? String(list.at(-1)!.id) : undefined
    more = list.length === MATTER_PAGE
  }
}

/** One page of the caller's matters. A full page may be followed by another: ask again with its last matter as `before`. */
export const MATTER_PAGE = 200
export async function listMattersIn(tx: RLSTx, actor: MatterActor, filter: { matterType?: string; before?: string } = {}): Promise<MatterSummary[]> {
  if (filter.matterType) typeOf(filter.matterType)
  if (filter.before) await readMatterRow(tx, actor, filter.before)
  const out: MatterSummary[] = []
  for await (const { acts: _acts, roster: _roster, ...summary } of mattersOf(tx, actor, filter.matterType, filter.before)) {
    out.push(summary)
    if (out.length === MATTER_PAGE) break
  }
  return out
}

export interface OpenMatterInput {
  operationId: string
  matterType: string
  title: string
  subjectMemberUserId: string | null
  opening: unknown
}

export async function openMatterIn(tx: RLSTx, actor: MatterActor, input: OpenMatterInput): Promise<MatterView> {
  const type = typeOf(input.matterType)
  // Whoever opens a matter as its handler controls who sees it and what is recorded about its subject: that takes an office the member can exercise now.
  if (type.openerRole === 'handler' && getRoleLevel((await liveMembershipRoleIn(tx, actor.organizationId, actor.userId)) as UserRole) < getRoleLevel(UserRole.STEWARD))
    throw new GovernedMatterError(403, 'HANDLER_OFFICE_REQUIRED')
  const [prior] = rows<{ id: string; matter_type: string; title: string }>(await tx.execute(sql`SELECT id,matter_type,title FROM public.ue_governed_matters
    WHERE organization_id=${actor.organizationId}::uuid AND operation_id=${input.operationId}::uuid`))
  if (prior) {
    if (prior.matter_type !== type.key || prior.title !== input.title)
      throw new GovernedMatterError(409, 'OPERATION_REUSED')
    return readMatterIn(tx, actor, prior.id)
  }
  if (type.subjectRequired && !input.subjectMemberUserId) throw new GovernedMatterError(400, 'SUBJECT_REQUIRED')
  if (type.openerRole === 'subject' && input.subjectMemberUserId !== actor.userId)
    throw new GovernedMatterError(403, 'OWN_REQUEST_ONLY')
  const opening = type.opening.safeParse(input.opening ?? {})
  if (!opening.success) throw new GovernedMatterError(400, 'INVALID_OPENING')
  const grantRef = (opening.data as { equityGrantRef?: string | null }).equityGrantRef
  if (grantRef && !(await equityGrantIsLive(drizzleExecutor(tx), actor.organizationId, grantRef)))
    throw new GovernedMatterError(409, 'EQUITY_GRANT_NOT_LIVE')
  const id = randomUUID()
  await tx.execute(sql`INSERT INTO public.ue_governed_matters(id,organization_id,matter_type,subject_member_user_id,title,opened_by,operation_id)
    VALUES(${id}::uuid,${actor.organizationId}::uuid,${type.key},${input.subjectMemberUserId},${input.title},${actor.userId},${input.operationId}::uuid)`)
  await audit(tx, actor, 'governed_matter.opened', id, input.operationId, { matterType: type.key })
  await insertParty(tx, actor, id, 1, actor.userId, type.openerRole, 'granted', input.operationId)
  await insertAct(tx, actor, id, 1, 'opened', { ...(opening.data as Record<string, unknown>), openedBy: actor.userId, openerRole: type.openerRole }, null, null,
    derivedOperation(input.operationId, 'opened'))
  if (input.subjectMemberUserId && input.subjectMemberUserId !== actor.userId) {
    const operation = derivedOperation(input.operationId, 'subject')
    await insertAct(tx, actor, id, 2, 'party_granted', { principalUserId: input.subjectMemberUserId, role: 'subject' }, null, null, operation)
    await insertParty(tx, actor, id, 2, input.subjectMemberUserId, 'subject', 'granted', operation)
  }
  return readMatterIn(tx, actor, id)
}

export interface RecordActInput {
  operationId: string
  expectedRevision: number
  act: string
  payload: unknown
  evidenceRef: string | null
  decisionMandateId: string | null
}

/** Every member a payload names (a key ending in UserId) must be an active member of this organization: an ineligible
 * nominee, delegate or chair is refused, and a name never becomes a party by being written into a payload. */
async function requireNamedMembers(tx: RLSTx, actor: MatterActor, payload: Record<string, unknown>) {
  const named = [...new Set(Object.entries(payload).filter(([k, v]) => k.endsWith('UserId') && typeof v === 'string').map(([, v]) => String(v)))]
  if (!named.length) return
  const rowsFound = await activeMembershipSource(drizzleExecutor(tx), actor.organizationId, named)
  for (const id of named) {
    const mine = rowsFound.filter((m) => m.userId === id && m.organizationId === actor.organizationId)
    if (mine.length !== 1 || mine[0].status !== 'active')
      throw new GovernedMatterError(409, 'NOT_AN_ACTIVE_MEMBER')
  }
}

/** A delegate is selected from an eligibility snapshot: they must be recorded eligible in that session of this organization. */
async function requireSnapshotEligible(tx: RLSTx, actor: MatterActor, sessionId: string, delegateUserId: string) {
  // The newest entry answers: a voter resolved after the snapshot has a later one.
  const [row] = rows<{ eligible: boolean | null }>(await tx.execute(sql`SELECT ve.is_eligible AS eligible FROM public.voter_eligibility ve
      JOIN public.voting_sessions vs ON vs.id = ve.session_id
      JOIN public.organization_members om ON om.id = ve.member_id AND om.organization_id = vs.organization_id
     WHERE vs.organization_id = ${actor.organizationId}::uuid AND ve.session_id = ${sessionId}::uuid
       AND om.user_id = ${delegateUserId}
     ORDER BY ve.created_at DESC, ve.id DESC LIMIT 1`))
  if (row?.eligible !== true)
    throw new GovernedMatterError(409, 'NOT_IN_ELIGIBILITY_SNAPSHOT')
}

export interface MatterReport {
  matterType: string
  total: number
  open: number
  closed: number
  byLastAct: Record<string, number>
  byOutcome: Record<string, number>
}

/**
 * A de-identified report over the matters of one type the caller handles: counts by state, last act and decided outcome.
 * No identity, title, subject or content leaves the store (SVC-08: medical details stay with the authorized representative).
 */
export async function reportMattersIn(tx: RLSTx, actor: MatterActor, matterType: string): Promise<MatterReport> {
  typeOf(matterType)
  const report: MatterReport = { matterType, total: 0, open: 0, closed: 0, byLastAct: {}, byOutcome: {} }
  for await (const matter of mattersOf(tx, actor, matterType)) {
    if (matter.myRole !== 'handler') continue
    report.total++
    if (matter.closed) report.closed++
    else report.open++
    report.byLastAct[matter.lastAct] = (report.byLastAct[matter.lastAct] ?? 0) + 1
    const decided = matter.acts.findLast((a) => typeof a.payload.outcome === 'string')
    if (decided) report.byOutcome[String(decided.payload.outcome)] = (report.byOutcome[String(decided.payload.outcome)] ?? 0) + 1
  }
  return report
}

async function requireDecisionMandate(tx: RLSTx, actor: MatterActor, matter: MatterView, mandateId: string, authority: { mandateKind: string; power: string }) {
  if (matter.subjectMemberUserId === actor.userId || matter.myRole === 'subject')
    throw new GovernedMatterError(403, 'SELF_DECISION')
  if (matter.myRole === 'representative') throw new GovernedMatterError(403, 'REPRESENTATIVE_DECISION')
  const mandates = await loadHolderMandates(drizzleExecutor(tx), actor.organizationId, actor.userId)
  const now = new Date()
  const held = mandates.find((m) => m.id === mandateId && m.kind === authority.mandateKind && m.powers.includes(authority.power)
    // A mandate bound to specific resources decides this matter if it names the matter, or names the organization as a whole.
    && (!m.scope.resourceIds?.length || m.scope.resourceIds.includes(matter.id) || m.scope.resourceIds.includes(actor.organizationId))
    && assessMandate(m, actor.organizationId, now).effective)
  if (!held) throw new GovernedMatterError(403, 'DECISION_MANDATE_NOT_HELD')
}

export async function recordActIn(tx: RLSTx, actor: MatterActor, matterId: string, input: RecordActInput): Promise<MatterView> {
  const [prior] = rows<{ matter_id: string; act: string; revision: number }>(await tx.execute(sql`SELECT matter_id,act,revision FROM public.ue_governed_matter_acts
    WHERE organization_id=${actor.organizationId}::uuid AND operation_id=${input.operationId}::uuid`))
  if (prior) {
    if (prior.matter_id !== matterId || prior.act !== input.act)
      throw new GovernedMatterError(409, 'OPERATION_REUSED')
    return readMatterIn(tx, actor, matterId)
  }
  const matter = await matterRecordIn(tx, actor, matterId)
  if (matter.revision !== input.expectedRevision)
    throw new GovernedMatterError(409, 'MATTER_CHANGED')
  const type = typeOf(matter.matterType)
  const opened = matter.acts.find((a) => a.act === 'opened')?.payload ?? {}
  const admission = admitAct({
    type,
    history: matter.acts,
    act: input.act,
    payload: input.payload,
    evidenceRef: input.evidenceRef,
    actorRole: matter.myRole,
    actorIsOpener: matter.openedBy === actor.userId,
    actorUserId: actor.userId,
    decisionMandateId: input.decisionMandateId,
    policy: await adoptedPolicy(tx, actor.organizationId),
    openingPayload: opened,
  })
  if (!admission.ok)
    throw new GovernedMatterError(['HANDLER_REQUIRED', 'ROLE_CANNOT_RECORD', 'DECISION_MANDATE_REQUIRED', 'DECIDED_EARLIER'].includes(admission.refusal) ? 403 : 409,
      admission.refusal, admission.detail, admission.detailFr)
  await requireNamedMembers(tx, actor, admission.payload)
  if (typeof admission.payload.eligibilitySessionId === 'string')
    await requireSnapshotEligible(tx, actor, admission.payload.eligibilitySessionId, String(admission.payload.delegateUserId))
  if (admission.decision) await requireDecisionMandate(tx, actor, matter, input.decisionMandateId!, admission.decision)
  await requireLinkedRecords(tx, actor, matter, opened, input.act, admission.payload)
  const roster = input.act === 'party_granted' || input.act === 'party_revoked'
  const principal = roster ? String(admission.payload.principalUserId) : ''
  const role = roster ? String(admission.payload.role) : ''
  if (roster) {
    const current = rosterOf(matter.acts).get(principal)
    if (input.act === 'party_revoked' && role === 'subject' && type.subjectPermanent)
      throw new GovernedMatterError(409, 'SUBJECT_IS_PERMANENT')
    if (input.act === 'party_revoked' && principal === actor.userId)
      throw new GovernedMatterError(409, 'SELF_REVOCATION')
    if (input.act === 'party_revoked' && current !== role)
      throw new GovernedMatterError(409, 'NOT_A_PARTY')
    if (input.act === 'party_granted' && current)
      throw new GovernedMatterError(409, 'ALREADY_A_PARTY')
    if (input.act === 'party_granted' && role === 'subject' && matter.subjectMemberUserId !== principal)
      throw new GovernedMatterError(409, 'SUBJECT_IS_FIXED')
  }
  const revision = matter.revision + 1
  await insertAct(tx, actor, matterId, revision, input.act, admission.payload, input.evidenceRef,
    admission.decision ? input.decisionMandateId : null, input.operationId)
  if (roster)
    await insertParty(tx, actor, matterId, revision, principal, role, input.act === 'party_granted' ? 'granted' : 'revoked', input.operationId)
  if (type.key === 'excluded_management_appointment') await applyOfficeSuspension(tx, actor, matter, input.act, admission.payload)
  if (type.key === 'board_resolution' && input.act === 'board_decided' && admission.payload.outcome === 'grant_revoked')
    await applyGrantRevocation(tx, actor, matter, String(opened.equityGrantRef), input.decisionMandateId!)
  return readMatterIn(tx, actor, matterId)
}

/** An act that names a record outside the matter is refused unless that record holds, read in this same transaction. */
async function requireLinkedRecords(tx: RLSTx, actor: MatterActor, matter: MatterView, opened: Record<string, unknown>, act: string, payload: Record<string, unknown>) {
  const exec = drizzleExecutor(tx)
  const refuse = (refusal: string | null) => {
    if (refusal) throw new GovernedMatterError(409, refusal)
  }
  const named = (name: string, key: string) => matter.acts.filter((a) => a.act === name).map((a) => String(a.payload[key]))
  if (matter.matterType === 'committee' && act === 'power_delegated')
    refuse(await committeeDelegationRefusal(exec, actor.organizationId, {
      delegationId: String(payload.delegationRef),
      powers: payload.powers as string[],
      committeeUserIds: [...named('chair_appointed', 'chairUserId').slice(-1), ...named('member_appointed', 'memberUserId')],
      termEndsDay: String(opened.termEndsDay),
    }))
  if (matter.matterType === 'committee' && act === 'closed' && (await committeePowersStillLive(exec, actor.organizationId, named('power_delegated', 'delegationRef'))))
    refuse('COMMITTEE_POWERS_STILL_LIVE')
  if (matter.matterType === 'office_vacancy' && act === 'successor_installed')
    refuse(await installedSuccessorRefusal(exec, actor.organizationId, {
      mandateId: String(payload.successionRef),
      successorUserId: String(payload.successorUserId),
      declaredAt: matter.acts.filter((a) => a.act === 'vacancy_declared' && a.payload.outcome === 'declared').at(-1)!.recordedAt,
    }))
}

/** A board decision that revokes a monitoring grant ends the grant in the same transaction: its holder reads nothing afterwards. */
async function applyGrantRevocation(tx: RLSTx, actor: MatterActor, matter: MatterView, grantId: string, decisionMandateId: string) {
  const granteeUserId = await endEquityGrant(drizzleExecutor(tx), actor.organizationId, grantId)
  if (!granteeUserId) return
  await persistAtomicAudit(tx, {
    organizationId: actor.organizationId,
    userId: actor.userId,
    action: 'equity.disclosure_grant.revoked',
    resourceType: 'equity_disclosure_grants',
    resourceId: grantId,
    details: { granteeUserId, purpose: 'equity_aggregate_monitoring', governedMatterId: matter.id, authorityMandateId: decisionMandateId },
  })
}

/**
 * The offices an excluded-management appointment suspends are the subject's own office mandates, paused and later resumed through
 * the kernel under the organization's active 'suspend' rule, in the same transaction as the act: a refused change refuses the act.
 */
async function applyOfficeSuspension(tx: RLSTx, actor: MatterActor, matter: MatterView, act: string, payload: Record<string, unknown>) {
  const ids = act === 'offices_suspended'
    ? (payload.officeMandateIds as string[])
    : act === 'reinstated'
      ? matter.acts.filter((a) => a.act === 'offices_suspended').flatMap((a) => a.payload.officeMandateIds as string[])
      : []
  if (!ids.length) return
  if (!ids.every((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)))
    throw new GovernedMatterError(409, 'NOT_AN_OFFICE_OF_THE_SUBJECT')
  const exec = drizzleExecutor(tx)
  const named = rows<{ id: string; kind: string; status: string; principal_user_id: string }>(await tx.execute(sql`SELECT id::text, kind, status, principal_user_id
      FROM public.ue_authority_mandates WHERE organization_id = ${actor.organizationId}::uuid AND ${sqlIn(sql`id`, [...new Set(ids)])} AND revoked_at IS NULL`))
  for (const id of new Set(ids)) {
    const mandate = named.find((m) => m.id === id && m.principal_user_id === matter.subjectMemberUserId)
    if (!mandate || mandate.kind === 'emergency_access')
      throw new GovernedMatterError(409, 'NOT_AN_OFFICE_OF_THE_SUBJECT')
    const change = act === 'offices_suspended' ? 'suspend' : 'resume'
    if (change === 'suspend' ? mandate.status !== 'active' : mandate.status !== 'suspended')
      throw new GovernedMatterError(409, 'OFFICE_STATE_CHANGED')
    await changeMandate(exec, kernelDeps, { organizationId: actor.organizationId, issuerUserId: actor.userId, mandateId: id, change })
  }
}
