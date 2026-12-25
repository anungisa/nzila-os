/**
 * Governed matters on the canonical schema, through the unmodified route handlers as the real runtime role.
 *
 * A confidential internal discipline matter: the handler opens it, the respondent becomes a party, a hearing is held on
 * evidence, a decision is refused without the adopted authority or the decider's own office mandate and recorded with
 * it, a revoked party loses the matter at once, and nobody outside the roster (another member, a steward, another
 * organization) can read or list it. A member's own release-from-duty request, a statutory notice that cannot be filed
 * before service, and storage that refuses every rewrite.
 *
 * Skipped unless UE_AUTHORITY_COMBINED_URL points at an ADMIN connection to a disposable, fully bootstrapped database.
 */
import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const URL = process.env.UE_AUTHORITY_COMBINED_URL

vi.mock('@/db/db', async () => ({ db: (await import('./native-route-harness')).ambientDb }))
vi.mock('@/db', async () => ({ db: (await import('./native-route-harness')).ambientDb }))
vi.mock('@/lib/db/with-rls-context', async () => (await import('./native-route-harness')).rlsContextModule)
vi.mock('@/lib/audit/atomic-audit', async () => ({ persistAtomicAudit: (await import('./native-route-harness')).recordAudit }))
vi.mock('@/lib/api/with-api', async () => ({ withApi: (await import('./native-route-harness')).emulatedWithApi }))

const { harness } = await import('./native-route-harness')

type Handler = (ctx: unknown) => Promise<Response>
type Routes = Record<string, Record<string, Handler>>

const routes: Routes | null = URL
  ? {
      rules: (await import('@/app/api/governance/authority/rules/route')) as never,
      adoption: (await import('@/app/api/governance/authority/rules/[id]/adoption/route')) as never,
      activate: (await import('@/app/api/governance/authority/rules/[id]/activate/route')) as never,
      mandates: (await import('@/app/api/governance/authority/mandates/route')) as never,
      mandateState: (await import('@/app/api/governance/authority/mandates/[id]/state/route')) as never,
      mandateApproval: (await import('@/app/api/governance/authority/mandates/[id]/approval-request/route')) as never,
      mandateAccept: (await import('@/app/api/governance/authority/mandates/[id]/accept/route')) as never,
      decisions: (await import('@/app/api/governance/authority/approvals/[id]/decisions/route')) as never,
      versions: (await import('@/app/api/governance/instruments/[kind]/[key]/versions/route')) as never,
      approveVersion: (await import('@/app/api/governance/instruments/[kind]/[key]/versions/[versionId]/approve/route')) as never,
      matters: (await import('@/app/api/governed-matters/route')) as never,
      matter: (await import('@/app/api/governed-matters/[id]/route')) as never,
      acts: (await import('@/app/api/governed-matters/[id]/acts/route')) as never,
      investigations: (await import('@/app/api/investigations/route')) as never,
      report: (await import('@/app/api/governed-matters/report/route')) as never,
      bylaws: (await import('@/app/api/governance/bylaws/route')) as never,
      succession: (await import('@/app/api/governance/authority/succession/route')) as never,
      delegations: (await import('@/app/api/governance/authority/delegations/route')) as never,
      delegationAccept: (await import('@/app/api/governance/authority/delegations/[id]/accept/route')) as never,
      delegationRevoke: (await import('@/app/api/governance/authority/delegations/[id]/revoke/route')) as never,
      equity: (await import('@/app/api/equity/monitoring/route')) as never,
      equityGrants: (await import('@/app/api/equity/disclosure-grants/route')) as never,
    }
  : null

describe.skipIf(!URL)('governed matters on the canonical schema', () => {
  const tag = `gm${randomUUID().slice(0, 8)}`
  const BRANCH = randomUUID()
  const OTHER = randomUUID()
  const who = (role: string, organizationId = BRANCH) => ({ id: `${tag}-${role}-${randomUUID().slice(0, 6)}`, organizationId, role })
  const pres = who('president')
  const vp = who('vice_president')
  const treas = who('secretary_treasurer')
  const stew = who('steward')
  const mem = who('member')
  const other = who('member')
  const foreignPres = who('president', OTHER)
  const off = who('officer')
  const successor = who('vice_president')
  const keeper = who('admin')
  let admin: pg.Client

  const minutesAgo = () => new Date(Date.now() - 60_000).toISOString()
  const daysAhead = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString()

  async function call(route: string, actor: { id: string; organizationId: string }, options: { body?: unknown; params?: Record<string, string>; method?: string; search?: string } = {}) {
    const handler = routes![route][options.method ?? 'POST']
    const response = await handler({
      request: new Request(`http://localhost/api/test${options.search ?? ''}`, { method: options.method ?? 'POST' }),
      organizationId: actor.organizationId,
      userId: actor.id,
      body: options.body,
      params: options.params ?? {},
    })
    const json = (await response.json()) as { data?: Record<string, unknown>; code?: string }
    return { status: response.status, data: (json.data ?? {}) as Record<string, any>, code: json.code }
  }

  const newOrganization = (id: string, name: string) =>
    admin.query(
      `INSERT INTO organizations (id, name, slug, organization_type, hierarchy_path, hierarchy_level, sectors, clc_affiliated, member_count, active_member_count, settings, features_enabled, status, created_at, updated_at, remittance_day)
       VALUES ($1,$2,$3,'local','{}',0,'{}',false,0,0,'{}','{}','active',now(),now(),1)`,
      [id, name, `${name.toLowerCase().replace(/\W+/g, '-')}-${tag}-${id.slice(0, 6)}`],
    )

  async function adopt(domain: string, operation: string) {
    const id = String((await admin.query(`SELECT id::text AS id FROM ue_authority_issuance_rules WHERE organization_id = $1 AND domain = $2 AND operation = $3 AND status = 'draft' ORDER BY version DESC LIMIT 1`, [BRANCH, domain, operation])).rows[0].id)
    const req = await call('adoption', pres, { params: { id }, body: { sourceInstrument: `Synthetic bylaw ${domain}/${operation}`, namedApproverIds: [vp.id, treas.id] } })
    expect(req.status).toBe(201)
    for (const voter of [vp, treas]) expect((await call('decisions', voter, { params: { id: req.data.approvalRequestId }, body: { decision: 'approved' } })).status).toBe(201)
    expect((await call('activate', vp, { params: { id }, body: { approvalRequestId: req.data.approvalRequestId } })).status).toBe(200)
  }

  let officeMandate = ''
  let boardSeat = ''
  const open = (actor: typeof pres, body: Record<string, unknown>) => call('matters', actor, { body: { operationId: randomUUID(), ...body } })
  const act = (actor: typeof pres, matterId: string, expectedRevision: number, body: Record<string, unknown>) =>
    call('acts', actor, { params: { id: matterId }, body: { operationId: randomUUID(), expectedRevision, evidenceRef: null, decisionMandateId: null, payload: {}, ...body } })
  const read = (actor: typeof pres, matterId: string) => call('matter', actor, { method: 'GET', params: { id: matterId } })
  const list = async (actor: typeof pres) => ((await call('matters', actor, { method: 'GET' })).data as unknown as Array<{ id: string }>).map((m) => m.id)

  beforeAll(async () => {
    admin = await harness.start(URL!)
    await newOrganization(BRANCH, `Branch ${tag}`)
    await newOrganization(OTHER, `Other ${tag}`)
    for (const a of [pres, vp, treas, stew, mem, other, foreignPres, off, successor, keeper]) await harness.setRole(a.id, a.organizationId, a.role)
    // The organization adopts its issuance rules and installs an accepted executive office for the vice-president.
    expect((await call('rules', pres, { body: { templates: 'default' } })).status).toBe(201)
    await adopt('executive_office', 'issue')
    officeMandate = randomUUID()
    const fields = { holderUserId: vp.id, kind: 'executive_office', powers: ['approve'], sourceInstrument: 'Synthetic constitution art. 9', effectiveAt: minutesAgo(), expiresAt: daysAhead(300) }
    const req = await call('mandateApproval', pres, { params: { id: officeMandate }, body: { ...fields, namedApproverIds: [treas.id] } })
    expect((await call('decisions', treas, { params: { id: req.data.approvalRequestId }, body: { decision: 'approved' } })).status).toBe(201)
    expect((await call('mandates', pres, { body: { ...fields, id: officeMandate, approvalRequestId: req.data.approvalRequestId } })).status).toBe(201)
    expect((await call('mandateAccept', vp, { params: { id: officeMandate } })).status).toBe(200)
  }, 180_000)

  afterAll(async () => {
    await admin?.end()
    await harness.stop()
  })

  it('keeps staffing and classification deadlines/referrals in independent matters without creating an employer grievance', async () => {
    const businessRows = async () => (await admin.query(`SELECT
      (SELECT count(*)::int FROM claims WHERE organization_id=$1) AS claims,
      (SELECT count(*)::int FROM grievances WHERE organization_id=$1) AS grievances`, [BRANCH])).rows
    const before = await businessRows()
    expect((await open(pres, { matterType: 'staffing_recourse', title: 'Impossible deadline', subjectMemberUserId: mem.id,
      opening: { recourseKind: 'staffing', deadlineDay: '2027-02-31', summary: 'Synthetic independent recourse' } })).code).toBe('INVALID_OPENING')
    for (const recourseKind of ['staffing', 'classification']) {
      const opening = { recourseKind, deadlineDay: '2028-02-29', summary: 'Synthetic independent recourse' }
      const opened = await open(pres, { matterType: 'staffing_recourse', title: `Synthetic ${recourseKind}`, subjectMemberUserId: mem.id, opening })
      expect(opened.status).toBe(201)
      const id = String(opened.data.id), revision = Number(opened.data.revision)
      const referral = { act: 'referred', payload: { forumRef: 'institution-approved-forum', referenceRef: 'recourse-0007' } }
      expect((await act(pres, id, revision, referral)).code).toBe('EVIDENCE_REQUIRED')
      expect((await act(pres, id, revision, { ...referral, evidenceRef: 'owned:recourse/referral' })).status).toBe(201)
      const matter = await read(mem, id)
      expect(matter.data.matterType).toBe('staffing_recourse')
      expect(matter.data.acts[0]).toMatchObject({ act: 'opened', payload: opening })
      expect(matter.data.acts.at(-1)).toMatchObject({ act: 'referred', payload: referral.payload, evidenceRef: 'owned:recourse/referral' })
      expect((await act(pres, id, Number(matter.data.revision), { act: 'grievance_filed' })).code).toBe('UNKNOWN_ACT')
      expect((await read(other, id)).status).toBe(404)
      expect((await read(foreignPres, id)).status).toBe(404)
    }
    expect(await businessRows()).toEqual(before)
  }, 120_000)

  it('a decision is refused until the organization adopts who decides it', async () => {
    const opened = await open(pres, { matterType: 'internal_discipline', title: 'Conduct complaint', subjectMemberUserId: mem.id, opening: { charges: 'Breach of the code of conduct', constitutionalRefs: ['Art. 12'] } })
    expect(opened.status).toBe(201)
    const id = opened.data.id as string
    expect(opened.data.roster).toEqual([{ principalUserId: pres.id, role: 'handler' }, { principalUserId: mem.id, role: 'subject' }])
    expect((await act(pres, id, 2, { act: 'hearing_held', payload: { summary: 'Heard' }, evidenceRef: 'minutes-1' })).code).toBe('OUT_OF_SEQUENCE')
    expect((await act(pres, id, 2, { act: 'hearing_scheduled', payload: { hearingDay: '2026-06-01', bodyRef: 'Trial committee' } })).status).toBe(201)
    expect((await act(pres, id, 3, { act: 'hearing_held', payload: { summary: 'Heard both sides' } })).code).toBe('EVIDENCE_REQUIRED')
    expect((await act(pres, id, 3, { act: 'hearing_held', payload: { summary: 'Heard both sides' }, evidenceRef: 'minutes-1' })).status).toBe(201)
    const refused = await act(pres, id, 4, { act: 'decided', payload: { outcome: 'reprimand', reasons: 'Found on the evidence' }, decisionMandateId: officeMandate })
    expect(refused.code).toBe('DECISION_AUTHORITY_NOT_ADOPTED')
    // Adopt the governed-matters policy through the versioned instrument and its kernel approval.
    const content = { schema: 'ue.governed-matters.v1', types: {
      internal_discipline: { decisions: { decided: { mandateKind: 'executive_office', power: 'approve' } } },
      release_from_duty: { decisions: { decided: { mandateKind: 'executive_office', power: 'approve' } } },
    } }
    const appended = await call('versions', pres, { params: { kind: 'policy', key: 'governed-matters' }, body: { content, sourceInstrument: 'Synthetic executive resolution', namedApproverIds: [vp.id] } })
    expect(appended.status).toBe(201)
    expect((await call('decisions', vp, { params: { id: appended.data.approvalRequestId }, body: { decision: 'approved' } })).status).toBe(201)
    expect((await call('approveVersion', pres, { params: { kind: 'policy', key: 'governed-matters', versionId: appended.data.versionId } })).status).toBe(200)
    // The handler holds no office mandate: refused. The vice-president, granted onto the roster, decides under theirs.
    expect((await act(pres, id, 4, { act: 'decided', payload: { outcome: 'reprimand', reasons: 'Found on the evidence' }, decisionMandateId: officeMandate })).code).toBe('DECISION_MANDATE_NOT_HELD')
    expect((await act(pres, id, 4, { act: 'party_granted', payload: { principalUserId: vp.id, role: 'body_member' } })).status).toBe(201)
    expect((await act(vp, id, 5, { act: 'decided', payload: { outcome: 'reprimand', reasons: 'Found on the evidence' } })).code).toBe('DECISION_MANDATE_REQUIRED')
    const decided = await act(vp, id, 5, { act: 'decided', payload: { outcome: 'reprimand', reasons: 'Found on the evidence' }, decisionMandateId: officeMandate })
    expect(decided.status).toBe(201)
    expect(decided.data.acts.at(-1)).toMatchObject({ act: 'decided', decisionMandateId: officeMandate, recordedBy: vp.id })
    // The respondent reads their own matter and may appeal; they never decide it.
    expect((await read(mem, id)).data.lastAct).toBe('decided')
    expect((await act(mem, id, 6, { act: 'appealed', payload: { grounds: 'The hearing refused my witness' } })).status).toBe(201)
    // A revoked party loses the matter at once.
    expect((await act(pres, id, 7, { act: 'party_revoked', payload: { principalUserId: vp.id, role: 'body_member' } })).status).toBe(201)
    expect((await read(vp, id)).status).toBe(404)
    expect(await list(vp)).not.toContain(id)
    // Nobody outside the roster reads or lists it: another member, a steward, another organization.
    for (const outsider of [other, stew, foreignPres]) {
      expect((await read(outsider, id)).status).toBe(404)
      expect(await list(outsider)).not.toContain(id)
    }
    expect(await list(mem)).toContain(id)
    // Storage refuses every rewrite, even by the database owner.
    await expect(admin.query(`UPDATE ue_governed_matter_acts SET payload='{}'::jsonb WHERE matter_id=$1`, [id])).rejects.toThrow(/GOVERNED_MATTER_APPEND_ONLY/)
    await expect(admin.query(`DELETE FROM ue_governed_matters WHERE id=$1`, [id])).rejects.toThrow(/GOVERNED_MATTER_APPEND_ONLY/)
  }, 120_000)

  it('a matter opened by its handler takes an office: a member opens none about anyone, whatever the kind', async () => {
    const before = Number((await admin.query('SELECT count(*) FROM ue_governed_matters WHERE organization_id = $1', [mem.organizationId])).rows[0].count)
    const attempts = [
      { matterType: 'internal_discipline', opening: { charges: 'Breach of the code of conduct', constitutionalRefs: ['12'] }, subjectMemberUserId: other.id },
      { matterType: 'office_vacancy', opening: { office: 'Treasurer', summary: 'Declared by a member' }, subjectMemberUserId: null },
      { matterType: 'human_rights_notice', opening: { recipientRef: 'Commission', statuteRef: 's. 40', relatedMatterRef: null }, subjectMemberUserId: null },
    ]
    for (const attempt of attempts) {
      const refused = await open(mem, { title: 'Opened without an office', ...attempt })
      expect(refused.status, attempt.matterType).toBe(403)
      expect(refused.code, attempt.matterType).toBe('HANDLER_OFFICE_REQUIRED')
    }
    expect(Number((await admin.query('SELECT count(*) FROM ue_governed_matters WHERE organization_id = $1', [mem.organizationId])).rows[0].count)).toBe(before)
  }, 60_000)

  it('a member opens only their own release request, and a party they name decides it under the adopted authority', async () => {
    expect((await open(mem, { matterType: 'release_from_duty', title: 'Union leave', subjectMemberUserId: other.id,
      opening: { fromDay: '2026-07-01', toDay: '2026-07-03', purpose: 'Convention delegate', policyRef: 'Leave policy 4' } })).code).toBe('OWN_REQUEST_ONLY')
    const opened = await open(mem, { matterType: 'release_from_duty', title: 'Union leave', subjectMemberUserId: mem.id,
      opening: { fromDay: '2026-07-01', toDay: '2026-07-03', purpose: 'Convention delegate', policyRef: 'Leave policy 4' } })
    expect(opened.status).toBe(201)
    const id = opened.data.id as string
    expect((await act(mem, id, 1, { act: 'decided', payload: { outcome: 'approved', reasons: 'Approving my own leave' }, decisionMandateId: officeMandate })).code).toBe('SELF_DECISION')
    expect((await act(mem, id, 1, { act: 'party_granted', payload: { principalUserId: vp.id, role: 'handler' } })).status).toBe(201)
    expect((await act(vp, id, 2, { act: 'decided', payload: { outcome: 'approved', reasons: 'Within the leave policy' }, decisionMandateId: officeMandate })).status).toBe(201)
    expect((await read(other, id)).status).toBe(404)
  }, 60_000)

  it('a statutory notice cannot be filed before service, and a stale revision is refused', async () => {
    const opened = await open(pres, { matterType: 'human_rights_notice', title: 'Notice to the commission', subjectMemberUserId: null,
      opening: { recipientRef: 'Commission', statuteRef: 'Human rights act s. 40', relatedMatterRef: null } })
    const id = opened.data.id as string
    expect((await act(pres, id, 1, { act: 'notice_filed', payload: { filedDay: '2026-05-02', forumRef: 'Commission' }, evidenceRef: 'filing-1' })).code).toBe('OUT_OF_SEQUENCE')
    expect((await act(pres, id, 1, { act: 'notice_served', payload: { servedDay: '2026-05-01', method: 'Registered mail' }, evidenceRef: 'receipt-1' })).status).toBe(201)
    expect((await act(pres, id, 1, { act: 'notice_filed', payload: { filedDay: '2026-05-02', forumRef: 'Commission' }, evidenceRef: 'filing-1' })).code).toBe('MATTER_CHANGED')
    const filed = await act(pres, id, 2, { act: 'notice_filed', payload: { filedDay: '2026-05-02', forumRef: 'Commission' }, evidenceRef: 'filing-1' })
    expect(filed.data.closed).toBe(true)
    expect((await act(pres, id, 3, { act: 'note_recorded', payload: { note: 'After filing' } })).code).toBe('MATTER_CLOSED')
  }, 60_000)

  it('democratic matters read the adopted parameters, and a person named in an act must be an active member', async () => {
    const content = { schema: 'ue.governed-matters.v1', types: {
      internal_discipline: { decisions: { decided: { mandateKind: 'executive_office', power: 'approve' } } },
      release_from_duty: { decisions: { decided: { mandateKind: 'executive_office', power: 'approve' } } },
      general_meeting: { decisions: {}, parameters: { noticeDays: 7, quorum: 25 } },
      office_vacancy: { decisions: { vacancy_declared: { mandateKind: 'executive_office', power: 'approve' } } },
    } }
    const appended = await call('versions', pres, { params: { kind: 'policy', key: 'governed-matters' }, body: { content, sourceInstrument: 'Synthetic executive resolution 2', namedApproverIds: [vp.id] } })
    expect(appended.status).toBe(201)
    expect((await call('decisions', vp, { params: { id: appended.data.approvalRequestId }, body: { decision: 'approved' } })).status).toBe(201)
    expect((await call('approveVersion', pres, { params: { kind: 'policy', key: 'governed-matters', versionId: appended.data.versionId } })).status).toBe(200)
    const meeting = await open(pres, { matterType: 'general_meeting', title: 'Special meeting', subjectMemberUserId: null,
      opening: { meetingKind: 'special', meetingDay: '2026-06-20', noticeGivenDay: '2026-06-01', agendaItems: ['Strike mandate'] } })
    const mid = meeting.data.id as string
    const short = await act(pres, mid, 1, { act: 'quorum_recorded', payload: { present: '20' } })
    expect(short.code).toBe('PRECONDITION_FAILED')
    expect((await act(pres, mid, 1, { act: 'quorum_recorded', payload: { present: '30' } })).status).toBe(201)
    expect((await act(pres, mid, 2, { act: 'motion_recorded', payload: { agendaItem: 'Dues increase', motion: 'Raise dues', outcome: 'carried' } })).code).toBe('PRECONDITION_FAILED')
    expect((await act(pres, mid, 2, { act: 'motion_recorded', payload: { agendaItem: 'Strike mandate', motion: 'Authorize a strike vote', outcome: 'carried' } })).status).toBe(201)
    const vacancy = await open(pres, { matterType: 'office_vacancy', title: 'Treasurer vacancy', subjectMemberUserId: null, opening: { office: 'Treasurer', summary: 'Resignation received' } })
    const vid = vacancy.data.id as string
    expect((await act(pres, vid, 1, { act: 'party_granted', payload: { principalUserId: vp.id, role: 'body_member' } })).status).toBe(201)
    expect((await act(vp, vid, 2, { act: 'vacancy_declared', payload: { outcome: 'declared', reasons: 'The office holder resigned' }, decisionMandateId: officeMandate })).status).toBe(201)
    expect((await act(pres, vid, 3, { act: 'nomination_recorded', payload: { nomineeUserId: foreignPres.id, nominatorRef: 'Floor' } })).code).toBe('NOT_AN_ACTIVE_MEMBER')
    expect((await act(pres, vid, 3, { act: 'nomination_recorded', payload: { nomineeUserId: treas.id, nominatorRef: 'Floor' } })).status).toBe(201)
  }, 90_000)

  it('/api/investigations serves restricted investigations: opened by a handler, listed only to its roster', async () => {
    const opened = await call('investigations', pres, { body: { operationId: randomUUID(), title: 'Workplace investigation', subjectMemberUserId: mem.id,
      opening: { summary: 'Employer investigation interview', employerRef: 'Employer A' } } })
    expect(opened.status).toBe(201)
    expect(opened.data.matterType).toBe('restricted_investigation')
    const listed = async (actor: typeof pres) => ((await call('investigations', actor, { method: 'GET' })).data as unknown as Array<{ id: string; matterType: string }>)
    expect((await listed(mem)).map((m) => m.id)).toContain(opened.data.id)
    expect((await listed(pres)).every((m) => m.matterType === 'restricted_investigation')).toBe(true)
    expect((await listed(other)).map((m) => m.id)).not.toContain(opened.data.id)
    const id = opened.data.id as string
    expect((await act(mem, id, 2, { act: 'material_received', payload: { classification: 'classified', description: 'Investigation report' }, evidenceRef: 'doc-1' })).code).toBe('HANDLER_REQUIRED')
    expect((await act(pres, id, 2, { act: 'material_received', payload: { classification: 'classified', description: 'Investigation report' }, evidenceRef: 'doc-1' })).status).toBe(201)
  }, 60_000)

  it('a convention credentials only a delegate recorded eligible in the named snapshot, and a handler report is de-identified', async () => {
    const session = randomUUID()
    await admin.query(`INSERT INTO voting_sessions (id, organization_id, title, type, meeting_type, created_by) VALUES ($1, $2, 'Convention delegates', 'convention', 'convention', $3)`, [session, BRANCH, pres.id])
    // The snapshot names the member's roster row; the canonical identity the harness seeds has none, so the roster row is made here.
    const memberRow = (await admin.query(`INSERT INTO organization_members (organization_id, user_id, name, email, role, status) VALUES ($1, $2, 'Synthetic delegate', $3, 'member', 'active') RETURNING id`,
      [BRANCH, treas.id, `${treas.id}@example.test`])).rows[0].id
    await admin.query(`INSERT INTO voter_eligibility (session_id, member_id, is_eligible) VALUES ($1, $2, true)`, [session, memberRow])
    const convention = await open(pres, { matterType: 'convention', title: 'Biennial convention', subjectMemberUserId: null, opening: { conventionDay: '2026-09-20', agendaItems: ['Resolutions'] } })
    const cid = convention.data.id as string
    expect((await act(pres, cid, 1, { act: 'delegate_credentialed', payload: { delegateUserId: stew.id, seat: 'delegate', eligibilitySessionId: session }, evidenceRef: 'credential-1' })).code).toBe('NOT_IN_ELIGIBILITY_SNAPSHOT')
    expect((await act(pres, cid, 1, { act: 'delegate_credentialed', payload: { delegateUserId: treas.id, seat: 'delegate', eligibilitySessionId: session }, evidenceRef: 'credential-2' })).status).toBe(201)

    const accommodation = await open(pres, { matterType: 'accommodation', title: 'Workstation accommodation', subjectMemberUserId: mem.id,
      opening: { needSummary: 'Ergonomic workstation', restrictedMedicalDetail: 'Synthetic lumbar condition' } })
    expect(accommodation.status).toBe(201)
    const report = await call('report', pres, { method: 'GET', search: '?matterType=accommodation' })
    expect(report.status).toBe(200)
    expect(report.data).toMatchObject({ matterType: 'accommodation', open: 1, closed: 0 })
    const text = JSON.stringify(report.data)
    for (const secret of ['lumbar', mem.id, 'Workstation', accommodation.data.id as string]) expect(text.toLowerCase()).not.toContain(secret.toLowerCase())
    // The member it concerns reads their own matter but is no handler: their report counts nothing.
    expect((await call('report', mem, { method: 'GET', search: '?matterType=accommodation' })).data).toMatchObject({ total: 0 })
    expect((await call('report', other, { method: 'GET', search: '?matterType=accommodation' })).data).toMatchObject({ total: 0 })
  }, 60_000)

  it('an excluded-management appointment suspends the member\'s offices and title-gated routes until an empowered office reinstates them', async () => {
    // The secretary-treasurer receives an executive office of their own; the organization adopts the kernel suspend rule for offices.
    const treasOffice = randomUUID()
    const fields = { holderUserId: treas.id, kind: 'executive_office', powers: ['approve'], sourceInstrument: 'Synthetic constitution art. 10', effectiveAt: minutesAgo(), expiresAt: daysAhead(300) }
    const req = await call('mandateApproval', pres, { params: { id: treasOffice }, body: { ...fields, namedApproverIds: [vp.id] } })
    expect((await call('decisions', vp, { params: { id: req.data.approvalRequestId }, body: { decision: 'approved' } })).status).toBe(201)
    expect((await call('mandates', pres, { body: { ...fields, id: treasOffice, approvalRequestId: req.data.approvalRequestId } })).status).toBe(201)
    expect((await call('mandateAccept', treas, { params: { id: treasOffice } })).status).toBe(200)
    await adopt('executive_office', 'suspend')
    const content = { schema: 'ue.governed-matters.v1', types: {
      excluded_management_appointment: { decisions: {
        offices_suspended: { mandateKind: 'executive_office', power: 'approve' },
        reinstated: { mandateKind: 'executive_office', power: 'approve' },
      } },
    } }
    const appended = await call('versions', pres, { params: { kind: 'policy', key: 'governed-matters' }, body: { content, sourceInstrument: 'Synthetic executive resolution 3', namedApproverIds: [vp.id] } })
    expect((await call('decisions', vp, { params: { id: appended.data.approvalRequestId }, body: { decision: 'approved' } })).status).toBe(201)
    expect((await call('approveVersion', pres, { params: { kind: 'policy', key: 'governed-matters', versionId: appended.data.versionId } })).status).toBe(200)

    // A title-gated (steward) route: served, or refused with the wrapper's forbidden error.
    const bylaws = async (actor: typeof pres): Promise<string> => {
      try {
        await routes!.bylaws.GET({ request: new Request('http://localhost/api/test'), organizationId: actor.organizationId, userId: actor.id, params: {} })
        return 'served'
      } catch (error) {
        return String((error as { code?: string }).code ?? 'error')
      }
    }
    const liveRole = async (actor: typeof pres) => {
      const { liveMembershipRoleIn } = await import('@/lib/authority/store/live-membership-role')
      return harness.tenant('union_eyes_runtime', actor.organizationId, actor.id, (tx) => liveMembershipRoleIn(tx as never, actor.organizationId, actor.id))
    }
    expect(await bylaws(vp)).toBe('served')
    // The checks that read the live administrator membership themselves, outside any route wrapper: membership facts, history, transfers, reviews.
    const administers = async (actor: typeof pres) => {
      const scope = { organizationId: actor.organizationId, actorUserId: actor.id }
      const [{ isActiveOrganizationAdministrator }, { organizationMemberAdminIn, readMemberLifecycleIn }, { readMemberTransfersIn }] = await Promise.all([
        import('@/lib/auth/organization-admin'), import('@/lib/membership/lifecycle/service'), import('@/lib/membership/lifecycle/transfers')])
      const asked = <T>(work: (tx: never) => Promise<T>) =>
        harness.tenant('union_eyes_runtime', actor.organizationId, actor.id, (tx) => work(tx as never)).catch((error) => (error as { status?: number }).status ?? String(error))
      return {
        profile: await asked((tx) => isActiveOrganizationAdministrator(tx, { userId: actor.id, organizationId: actor.organizationId })),
        gate: await asked((tx) => organizationMemberAdminIn(tx, scope, false).then(() => true)),
        facts: await asked((tx) => readMemberLifecycleIn(tx, scope, memberId).then(() => true)),
        transfers: await asked((tx) => readMemberTransfersIn(tx, scope).then((page) => page.canManage)),
      }
    }
    const memberId = randomUUID()
    await admin.query(`INSERT INTO organization_members (exempt_from_per_capita, id, user_id, organization_id, role, status, is_primary, name, email, joined_at, created_at, updated_at)
      VALUES (false, $1, $2, $3, 'member', 'active', true, 'Synthetic member', $4, now(), now(), now())`, [memberId, other.id, BRANCH, `synthetic-${tag}@example.test`])
    const title = (role: string) => admin.query(`UPDATE user_management.organization_users SET role = $3 WHERE organization_id = $1 AND user_id = $2`, [BRANCH, vp.id, role])
    await title('admin')
    expect(await administers(vp)).toMatchObject({ profile: true, gate: true, facts: true, transfers: true })
    await title('vice_president')
    expect((await open(pres, { matterType: 'excluded_management_appointment', title: 'Acting payroll manager', subjectMemberUserId: vp.id,
      opening: { position: 'Acting payroll manager', reason: 'Temporary vacancy in management', effectiveFromDay: '2026-08-01', effectiveUntilDay: '2026-07-01' } })).code).toBe('INVALID_OPENING')
    const opened = await open(pres, { matterType: 'excluded_management_appointment', title: 'Acting payroll manager', subjectMemberUserId: vp.id,
      opening: { position: 'Acting payroll manager', reason: 'Temporary vacancy in management', effectiveFromDay: '2026-07-01', effectiveUntilDay: '2026-09-30' } })
    expect(opened.status).toBe(201)
    const id = opened.data.id as string
    expect((await act(pres, id, 2, { act: 'party_granted', payload: { principalUserId: treas.id, role: 'body_member' } })).status).toBe(201)
    // Only an office the subject holds can be named; the decider needs the adopted power.
    expect((await act(treas, id, 3, { act: 'offices_suspended', payload: { officeMandateIds: [treasOffice], reasons: 'Appointment to excluded management' }, decisionMandateId: treasOffice })).code).toBe('NOT_AN_OFFICE_OF_THE_SUBJECT')
    expect((await act(pres, id, 3, { act: 'offices_suspended', payload: { officeMandateIds: [officeMandate], reasons: 'Appointment to excluded management' }, decisionMandateId: officeMandate })).code).toBe('DECISION_MANDATE_NOT_HELD')
    const suspended = await act(treas, id, 3, { act: 'offices_suspended', payload: { officeMandateIds: [officeMandate], reasons: 'Appointment to excluded management' }, decisionMandateId: treasOffice })
    expect(suspended.status).toBe(201)
    expect((await admin.query(`SELECT status FROM ue_authority_mandates WHERE id = $1`, [officeMandate])).rows[0].status).toBe('suspended')
    // The suspended officer's title opens no title-gated route; membership routes still serve them.
    expect(await bylaws(vp)).toBe('FORBIDDEN')
    expect(await bylaws(treas)).toBe('served')
    // Nor does a decision that reads the live title inside its own transaction still see the office.
    expect(await liveRole(vp)).toBe('member')
    await title('admin')
    expect(await administers(vp)).toMatchObject({ profile: false, gate: 403, facts: 403, transfers: false })
    await title('vice_president')
    expect(await liveRole(treas)).toBe('secretary_treasurer')
    // Nor does it open a matter as handler, which takes an office the person can exercise now.
    expect((await open(vp, { matterType: 'human_rights_notice', title: 'Opened by a suspended officer', subjectMemberUserId: null,
      opening: { recipientRef: 'Commission', statuteRef: 's. 40', relatedMatterRef: null } })).code).toBe('HANDLER_OFFICE_REQUIRED')
    expect((await read(vp, id)).status).toBe(200)
    // The subject stays on the roster, cannot reinstate themselves, and a party without the adopted power cannot either.
    expect((await act(pres, id, 4, { act: 'party_revoked', payload: { principalUserId: vp.id, role: 'subject' } })).code).toBe('SUBJECT_IS_PERMANENT')
    expect((await act(vp, id, 4, { act: 'reinstated', payload: { reasons: 'My appointment ended' }, decisionMandateId: officeMandate })).code).toBe('SELF_DECISION')
    expect((await act(pres, id, 4, { act: 'reinstated', payload: { reasons: 'Appointment ended' }, decisionMandateId: treasOffice })).code).toBe('DECISION_MANDATE_NOT_HELD')
    const reinstated = await act(treas, id, 4, { act: 'reinstated', payload: { reasons: 'Appointment ended on schedule' }, decisionMandateId: treasOffice })
    expect(reinstated.status).toBe(201)
    expect(reinstated.data.closed).toBe(true)
    expect((await admin.query(`SELECT status FROM ue_authority_mandates WHERE id = $1`, [officeMandate])).rows[0].status).toBe('active')
    expect(await bylaws(vp)).toBe('served')
    expect(await liveRole(vp)).toBe('vice_president')
  }, 120_000)

  it('board and national-executive responsibilities are decided under distinct mandates, and the board reviews equity grants', async () => {
    // A board seat: a governance-review mandate for the steward, issued under the adopted rule with an independent approval.
    await adopt('governance_review', 'issue')
    boardSeat = randomUUID()
    const fields = { holderUserId: stew.id, kind: 'governance_review', powers: ['issue_finding'], scope: { resourceIds: [BRANCH] }, sourceInstrument: 'Synthetic bylaw art. 20 (board)', effectiveAt: minutesAgo(), expiresAt: daysAhead(300) }
    const req = await call('mandateApproval', pres, { params: { id: boardSeat }, body: { ...fields, namedApproverIds: [vp.id] } })
    expect(req.status).toBe(201)
    expect((await call('decisions', vp, { params: { id: req.data.approvalRequestId }, body: { decision: 'approved' } })).status).toBe(201)
    expect((await call('mandates', pres, { body: { ...fields, id: boardSeat, approvalRequestId: req.data.approvalRequestId } })).status).toBe(201)
    expect((await call('mandateAccept', stew, { params: { id: boardSeat } })).status).toBe(200)
    const propose = (decisions: Record<string, { mandateKind: string; power: string }>) =>
      call('versions', pres, { params: { kind: 'policy', key: 'governed-matters' }, body: { content: { schema: 'ue.governed-matters.v1', types: { board_resolution: { decisions } } }, sourceInstrument: 'Synthetic executive resolution 4', namedApproverIds: [vp.id] } })
    // One mandate kind for both responsibilities is refused before it can be proposed.
    const merged = await propose({ board_decided: { mandateKind: 'executive_office', power: 'approve' }, executive_decided: { mandateKind: 'executive_office', power: 'approve' } })
    expect(merged.status).toBe(400)
    expect(merged.code).toBe('INSTRUMENT_CONTENT_INVALID')
    const appended = await propose({ board_decided: { mandateKind: 'governance_review', power: 'issue_finding' }, executive_decided: { mandateKind: 'executive_office', power: 'approve' } })
    expect(appended.status).toBe(201)
    expect((await call('decisions', vp, { params: { id: appended.data.approvalRequestId }, body: { decision: 'approved' } })).status).toBe(201)
    expect((await call('approveVersion', pres, { params: { kind: 'policy', key: 'governed-matters', versionId: appended.data.versionId } })).status).toBe(200)

    const resolution = async (responsibility: string, equityGrantRef: string | null = null) => {
      const opened = await open(pres, { matterType: 'board_resolution', title: `Resolution ${responsibility}`, subjectMemberUserId: null, opening: { responsibility, summary: 'Synthetic resolution', equityGrantRef } })
      expect(opened.status).toBe(201)
      const id = opened.data.id as string
      for (const party of [vp, stew]) expect((await act(pres, id, (await read(pres, id)).data.revision as number, { act: 'party_granted', payload: { principalUserId: party.id, role: 'body_member' } })).status).toBe(201)
      return id
    }
    const board = await resolution('board')
    // The executive title holds no board mandate: refused. The board seat decides.
    expect((await act(vp, board, 3, { act: 'board_decided', payload: { outcome: 'adopted', reasons: 'Executive attempt' }, decisionMandateId: officeMandate })).code).toBe('DECISION_MANDATE_NOT_HELD')
    expect((await act(stew, board, 3, { act: 'executive_decided', payload: { outcome: 'adopted', reasons: 'Wrong domain' }, decisionMandateId: boardSeat })).code).toBe('PRECONDITION_FAILED')
    expect((await act(stew, board, 3, { act: 'board_decided', payload: { outcome: 'adopted', reasons: 'Board resolution carried' }, decisionMandateId: boardSeat })).status).toBe(201)
    const executive = await resolution('national_executive')
    expect((await act(stew, executive, 3, { act: 'executive_decided', payload: { outcome: 'adopted', reasons: 'Board attempt' }, decisionMandateId: boardSeat })).code).toBe('DECISION_MANDATE_NOT_HELD')
    expect((await act(vp, executive, 3, { act: 'executive_decided', payload: { outcome: 'adopted', reasons: 'Executive decision' }, decisionMandateId: officeMandate })).status).toBe(201)
    // The board reviews a grant that exists; revoking it ends what its holder can read, in the same transaction.
    const grantFor = async (organizationId: string, revoked = false) => String((await admin.query(
      `INSERT INTO equity_disclosure_grants(organization_id, grantee_user_id, purpose, aggregate_only, minimum_cell_size, granted_by, expires_at, revoked_at)
       VALUES ($1,$2,'equity_aggregate_monitoring',true,10,$3,now()+interval '30 days',$4) RETURNING id::text`, [organizationId, treas.id, pres.id, revoked ? new Date() : null])).rows[0].id)
    const monitoring = async () => {
      try {
        await routes!.equity.GET({ request: new Request('http://localhost/api/test'), organizationId: treas.organizationId, userId: treas.id, params: {} })
        return 'served'
      } catch (error) {
        return String((error as { code?: string }).code ?? error)
      }
    }
    for (const grant of [randomUUID(), await grantFor(OTHER), await grantFor(BRANCH, true)])
      expect((await open(pres, { matterType: 'board_resolution', title: 'Review of a grant that is not live', subjectMemberUserId: null, opening: { responsibility: 'equity_grant_review', summary: 'Synthetic review', equityGrantRef: grant } })).code).toBe('EQUITY_GRANT_NOT_LIVE')
    const grantId = await grantFor(BRANCH)
    expect(await monitoring()).toBe('served')
    const review = await resolution('equity_grant_review', grantId)
    expect((await act(vp, review, 3, { act: 'board_decided', payload: { outcome: 'grant_continued', reasons: 'Executive attempt' }, decisionMandateId: officeMandate })).code).toBe('DECISION_MANDATE_NOT_HELD')
    expect((await act(stew, review, 3, { act: 'board_decided', payload: { outcome: 'grant_revoked', reasons: 'Purpose no longer met' }, decisionMandateId: boardSeat })).status).toBe(201)
    expect((await admin.query(`SELECT revoked_at IS NOT NULL AS ended FROM equity_disclosure_grants WHERE id = $1`, [grantId])).rows[0].ended).toBe(true)
    expect(await monitoring()).toMatch(/FORBIDDEN/)
    expect(harness.audits.filter((a) => a.action === 'equity.disclosure_grant.revoked').map((a) => a.resourceId)).toEqual([grantId])
  }, 120_000)

  it('a grant to read equity totals is made, listed and ended only by an administrator whose adopted mandate carries that power', async () => {
    // The organization adopts a rule that names the power, by its own instrument; the default rule does not confer it.
    const grants = async (actor: typeof pres, method: string, body?: unknown) => {
      try {
        const data = await routes!.equityGrants[method]!({ organizationId: actor.organizationId, userId: actor.id, params: {}, body })
        return { ok: true, data: data as any }
      } catch (error) {
        return { ok: false, code: String((error as { code?: string }).code ?? error) }
      }
    }
    const wanted = { granteeUserId: treas.id, expiresAt: daysAhead(30), aggregateOnly: true, minimumCellSize: 10 }
    // The office alone opens nothing, not even the list.
    for (const method of ['GET', 'POST']) expect(await grants(keeper, method, wanted)).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    const draft = await call('rules', pres, { body: { domain: 'governance_review', operation: 'issue', issuerCapacities: ['executive'], allowedPowers: ['issue_finding', 'equity:disclosure:grant'], maxTermDays: 365, requiresAcceptance: true, requiredIndependentApprovals: 1 } })
    expect(draft.status).toBe(201)
    await adopt('governance_review', 'issue')
    const id = randomUUID()
    const fields = { holderUserId: keeper.id, kind: 'governance_review', powers: ['equity:disclosure:grant'], scope: { resourceIds: [BRANCH] }, sourceInstrument: 'Synthetic bylaw art. 22 (equity)', effectiveAt: minutesAgo(), expiresAt: daysAhead(300) }
    const req = await call('mandateApproval', pres, { params: { id }, body: { ...fields, namedApproverIds: [vp.id] } })
    expect(req.status).toBe(201)
    expect((await call('decisions', vp, { params: { id: req.data.approvalRequestId }, body: { decision: 'approved' } })).status).toBe(201)
    expect((await call('mandates', pres, { body: { ...fields, id, approvalRequestId: req.data.approvalRequestId } })).status).toBe(201)
    // Issued but not accepted: still nothing.
    expect(await grants(keeper, 'GET')).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect((await call('mandateAccept', keeper, { params: { id } })).status).toBe(200)
    expect(await grants(keeper, 'POST', { ...wanted, granteeUserId: keeper.id })).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(await grants(keeper, 'POST', { ...wanted, granteeUserId: foreignPres.id })).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' })
    const made = await grants(keeper, 'POST', wanted)
    expect(made).toMatchObject({ ok: true, data: { grant: { granteeUserId: treas.id, revokedAt: null } } })
    const listed = await grants(keeper, 'GET')
    expect(listed.data.grants.find((g: { id: string }) => g.id === made.data.grant.id)).toMatchObject({ granteeUserId: treas.id, minimumCellSize: 10, revokedAt: null })
    expect((await grants(keeper, 'DELETE', { grantId: made.data.grant.id })).ok).toBe(true)
    expect((await grants(keeper, 'GET')).data.grants.find((g: { id: string }) => g.id === made.data.grant.id).revokedAt).not.toBeNull()
    expect(await grants(keeper, 'DELETE', { grantId: made.data.grant.id })).toMatchObject({ ok: false, code: 'NOT_FOUND' })
  }, 120_000)

  const OFFICE = { mandateKind: 'executive_office', power: 'approve' }
  const BOARD = { mandateKind: 'governance_review', power: 'issue_finding' }
  const CONVENTION = { mandateKind: 'governance_review', power: 'request_corrective_action' }
  async function adoptMatters(types: Record<string, { decisions: Record<string, { mandateKind: string; power: string }>; parameters?: Record<string, number> }>) {
    const params = { kind: 'policy', key: 'governed-matters' }
    const appended = await call('versions', pres, { params, body: { content: { schema: 'ue.governed-matters.v1', types }, sourceInstrument: 'Synthetic executive resolution', namedApproverIds: [vp.id] } })
    expect(appended.status).toBe(201)
    expect((await call('decisions', vp, { params: { id: appended.data.approvalRequestId }, body: { decision: 'approved' } })).status).toBe(201)
    expect((await call('approveVersion', pres, { params: { ...params, versionId: appended.data.versionId } })).status).toBe(200)
  }
  const revisionOf = async (id: string) => Number((await read(pres, id)).data.revision)
  /** Records one act at the current revision; the answer is the refusal code, or 201. */
  const step = async (actor: typeof pres, id: string, name: string, payload: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => {
    const r = await act(actor, id, await revisionOf(id), { act: name, payload, evidenceRef: 'owned:synthetic/evidence', ...extra })
    return r.status === 201 ? 201 : r.code
  }
  const begin = async (matterType: string, opening: Record<string, unknown>, subject: string | null = null, parties = [vp, stew]) => {
    const opened = await open(pres, { matterType, title: `Synthetic ${matterType}`, subjectMemberUserId: subject, opening })
    expect(opened.status).toBe(201)
    const id = String(opened.data.id)
    for (const party of parties) expect(await step(pres, id, 'party_granted', { principalUserId: party.id, role: 'body_member' })).toBe(201)
    return id
  }
  const byOffice = () => ({ decisionMandateId: officeMandate })
  const byBoard = () => ({ decisionMandateId: boardSeat })

  it('a jurisdiction dispute is decided by the executive, appealed to the board and then to convention, and its record reads back in order', async () => {
    await adoptMatters({ jurisdiction_dispute: { decisions: { decided: OFFICE, 'appeal_decided:board': BOARD, 'appeal_decided:convention': CONVENTION }, parameters: { appealDays: 30 } } })
    expect((await call('rules', pres, { body: { domain: 'governance_review', operation: 'issue', issuerCapacities: ['executive'], allowedPowers: [BOARD.power, CONVENTION.power], maxTermDays: 365, requiresAcceptance: true, requiredIndependentApprovals: 1 } })).status).toBe(201)
    await adopt('governance_review', 'issue')
    const convention = randomUUID()
    const seat = { holderUserId: off.id, kind: CONVENTION.mandateKind, powers: [CONVENTION.power], scope: { resourceIds: [BRANCH] }, sourceInstrument: 'Synthetic constitution art. 40 (convention)', effectiveAt: minutesAgo(), expiresAt: daysAhead(200) }
    const asked = await call('mandateApproval', pres, { params: { id: convention }, body: { ...seat, namedApproverIds: [vp.id] } })
    expect([asked.status, asked.code]).toEqual([201, undefined])
    expect((await call('decisions', vp, { params: { id: asked.data.approvalRequestId }, body: { decision: 'approved' } })).status).toBe(201)
    expect((await call('mandates', pres, { body: { ...seat, id: convention, approvalRequestId: asked.data.approvalRequestId } })).status).toBe(201)
    expect((await call('mandateAccept', off, { params: { id: convention } })).status).toBe(200)
    const id = await begin('jurisdiction_dispute', { claimantComponentRef: 'Local 1', respondentComponentRef: 'Local 2', summary: 'Synthetic boundary dispute' }, null, [vp, stew, off])
    expect(await step(stew, id, 'decided', { outcome: 'claimant', reasons: 'Board seat attempt' }, byBoard())).toBe('DECISION_MANDATE_NOT_HELD')
    expect(await step(vp, id, 'decided', { outcome: 'claimant', reasons: 'Historic territory' }, byOffice())).toBe(201)
    expect(await step(pres, id, 'closed', { finalDisposition: 'Closed before anyone could appeal' })).toBe('PRECONDITION_FAILED')
    expect(await step(pres, id, 'appealed', { forum: 'convention', grounds: 'Skipping the board' })).toBe('PRECONDITION_FAILED')
    expect(await step(pres, id, 'appealed', { forum: 'board', grounds: 'Boundary misread' })).toBe(201)
    expect(await step(pres, id, 'closed', { finalDisposition: 'Closed over an open appeal' })).toBe('PRECONDITION_FAILED')
    // Those who decided do not hear the appeal.
    expect(await step(vp, id, 'appeal_decided', { forum: 'board', outcome: 'upheld', reasons: 'My own decision' }, byOffice())).toBe('DECIDED_EARLIER')
    expect(await step(stew, id, 'appeal_decided', { forum: 'board', outcome: 'varied', reasons: 'Split territory' }, byBoard())).toBe(201)
    expect(await step(pres, id, 'appealed', { forum: 'convention', grounds: 'Final appeal' })).toBe(201)
    // Nor does the board hear the appeal from its own decision, and its seat is not the convention's.
    expect(await step(stew, id, 'appeal_decided', { forum: 'convention', outcome: 'upheld', reasons: 'Board attempt' }, byBoard())).toBe('DECIDED_EARLIER')
    expect(await step(off, id, 'appeal_decided', { forum: 'convention', outcome: 'upheld', reasons: 'Another seat' }, byBoard())).toBe('DECISION_MANDATE_NOT_HELD')
    expect(await step(off, id, 'appeal_decided', { forum: 'convention', outcome: 'upheld', reasons: 'Convention vote recorded' }, { decisionMandateId: convention })).toBe(201)
    expect(await step(pres, id, 'closed', { finalDisposition: 'Territory split as varied' })).toBe(201)
    const record = (await read(vp, id)).data
    expect(record.closed).toBe(true)
    expect((record.acts as { act: string }[]).map((a) => a.act).filter((a) => a !== 'party_granted'))
      .toEqual(['opened', 'decided', 'appealed', 'appeal_decided', 'appealed', 'appeal_decided', 'closed'])
  }, 120_000)

  it('the respondent and an observer read a disciplinary matter but record neither its hearing nor its end, and its decider hears no appeal', async () => {
    await adoptMatters({ internal_discipline: { decisions: { decided: OFFICE, appeal_decided: BOARD }, parameters: { appealDays: 0 } } })
    const id = await begin('internal_discipline', { charges: 'Synthetic breach', constitutionalRefs: ['Art. 12'] }, mem.id)
    expect(await step(pres, id, 'party_granted', { principalUserId: off.id, role: 'observer' })).toBe(201)
    const hearing: Array<[string, Record<string, unknown>]> = [['hearing_scheduled', { hearingDay: '2026-05-01', bodyRef: 'Trial committee' }], ['hearing_held', { summary: 'Heard both sides' }]]
    for (const [name, payload] of hearing) {
      for (const reader of [mem, off]) expect([name, await step(reader, id, name, payload)]).toEqual([name, 'ROLE_CANNOT_RECORD'])
      expect(await step(pres, id, name, payload)).toBe(201)
    }
    expect(await step(off, id, 'note_recorded', { note: 'An observer reads' })).toBe('ROLE_CANNOT_RECORD')
    expect(await step(mem, id, 'note_recorded', { note: 'My answer to the charge' })).toBe(201)
    expect(await step(vp, id, 'decided', { outcome: 'reprimand', reasons: 'On the evidence' }, byOffice())).toBe(201)
    for (const reader of [mem, off]) expect(await step(reader, id, 'closed', { finalDisposition: 'Closed by a reader' })).toBe('ROLE_CANNOT_RECORD')
    expect(await step(stew, id, 'appealed', { grounds: 'The body appeals for them' })).toBe('ROLE_CANNOT_RECORD')
    expect(await step(mem, id, 'appealed', { grounds: 'A witness was refused' })).toBe(201)
    expect(await step(vp, id, 'appeal_decided', { outcome: 'upheld', reasons: 'My own decision' }, byOffice())).toBe('DECIDED_EARLIER')
    expect(await step(stew, id, 'appeal_decided', { outcome: 'varied', reasons: 'Too severe' }, byBoard())).toBe(201)
    expect(await step(pres, id, 'closed', { finalDisposition: 'Reprimand withdrawn' })).toBe(201)
  }, 120_000)

  it('medical detail reaches the member and those who represent them, and nobody else on the matter', async () => {
    const id = await begin('accommodation', { needSummary: 'Ergonomic workstation', restrictedMedicalDetail: 'Synthetic lumbar condition' }, mem.id, [vp])
    for (const [person, role] of [[off, 'observer'], [treas, 'representative']] as const) expect(await step(pres, id, 'party_granted', { principalUserId: person.id, role })).toBe(201)
    for (const reader of [pres, treas, mem]) expect((await read(reader, id)).data.acts[0].payload.restrictedMedicalDetail).toBe('Synthetic lumbar condition')
    for (const reader of [vp, off]) {
      const seen = (await read(reader, id)).data
      expect(seen.acts[0]).toMatchObject({ payload: { needSummary: 'Ergonomic workstation' }, withheld: ['restrictedMedicalDetail'] })
      expect(JSON.stringify(seen)).not.toContain('lumbar')
    }
    // Nor does recording an act answer with it.
    const recorded = await act(vp, id, await revisionOf(id), { act: 'employer_response_recorded', payload: { summary: 'Workstation offered' }, evidenceRef: 'owned:synthetic/evidence' })
    expect(recorded.status).toBe(201)
    expect(JSON.stringify(recorded.data)).not.toContain('lumbar')
    await adoptMatters({ accommodation: { decisions: { decided: OFFICE } } })
    expect(await step(treas, id, 'decided', { outcome: 'accommodated', reasons: 'Deciding for my own client' }, byOffice())).toBe('REPRESENTATIVE_DECISION')
  }, 120_000)

  it('the report counts every matter its reader handles, past the page a list answers with, and the list goes on from its last matter', async () => {
    const handler = who('officer')
    await harness.setRole(handler.id, handler.organizationId, handler.role)
    const total = 205
    // The storage guards accept each of these through the service itself; the owner writes no row here.
    for (let index = 0; index < total; index += 1) expect((await open(handler, { matterType: 'board_resolution', title: `Synthetic ${index}`, subjectMemberUserId: null, opening: { responsibility: 'board', summary: 'Counted', equityGrantRef: null } })).status).toBe(201)
    expect((await call('report', handler, { method: 'GET', search: '?matterType=board_resolution' })).data).toMatchObject({ total, open: total, closed: 0, byLastAct: { opened: total } })
    const first = (await call('matters', handler, { method: 'GET' })).data as unknown as Array<{ id: string }>
    const rest = (await call('matters', handler, { method: 'GET', search: `?before=${first.at(-1)!.id}` })).data as unknown as Array<{ id: string }>
    expect([first.length, rest.length]).toEqual([200, total - 200])
    expect(new Set([...first, ...rest].map((m) => m.id)).size).toBe(total)
  }, 300_000)

  const day = '2026-05-01'
  const decision = (outcome: string) => ({ outcome, reasons: 'Synthetic reasons' })
  /** Each path: opening, the unfavourable branch that must refuse, and the full favourable path to its end. */
  const paths: Array<{ type: string; opening: Record<string, unknown>; subject?: boolean; decisions: string[]; early: [string, Record<string, unknown>]; steps: Array<[string, Record<string, unknown>, (string | number)?]> }> = [
    { type: 'essential_services_agreement', opening: { bargainingUnitRef: 'Unit A', employerRef: 'Employer A', summary: 'Synthetic agreement' }, decisions: ['national_review_decided', 'version_effective'],
      early: ['consultation_recorded', { summary: 'Before any constituency' }],
      steps: [['committee_appointed', { members: ['m-1'] }], ['constituency_recorded', { worksites: ['Site 1'] }], ['consultation_recorded', { summary: 'Members consulted' }], ['negotiation_recorded', { summary: 'Draft reached', draftVersionRef: 'v-1' }],
        ['national_review_decided', decision('returned')], ['ratification_received', { receivedDay: day }, 'PRECONDITION_FAILED'], ['negotiation_recorded', { summary: 'Draft revised', draftVersionRef: 'v-2' }],
        ['national_review_decided', decision('endorsed')], ['ratification_received', { receivedDay: day }], ['version_effective', { agreementVersionRef: 'v-2', effectiveDay: day }]] },
    { type: 'workforce_adjustment', opening: { cohortRef: 'Cohort 1', agreementVersionRef: 'v-2', summary: 'Synthetic adjustment' }, subject: true, decisions: ['decided'],
      early: ['choice_recorded', { option: 'Transfer' }],
      steps: [['options_recorded', { options: ['Transfer', 'Education allowance'] }], ['deadline_set', { deadlineDay: '2028-01-15', purpose: 'Choose an option' }], ['choice_recorded', { option: 'Transfer' }], ['decided', decision('confirmed')], ['closed', {}]] },
    { type: 'access_request', opening: { institutionRef: 'Department A', purpose: 'Obtain my own file' }, subject: true, decisions: [],
      early: ['request_sent', { sentDay: day }],
      steps: [['authorization_recorded', { scope: 'My personnel file' }], ['request_sent', { sentDay: day }], ['material_received', { receivedDay: day, retentionRule: 'fixed_period', retainUntilDay: null }, 'INVALID_PAYLOAD'],
        ['material_received', { receivedDay: day, retentionRule: 'fixed_period', retainUntilDay: '2027-05-01' }], ['material_disposed', { disposedDay: '2027-05-01' }], ['closed', {}]] },
    { type: 'parent_referral', opening: { parentRef: 'Parent body', caseRef: 'Case 1', summary: 'Synthetic referral' }, decisions: ['referred'],
      early: ['release_consented', { releasedMaterialRef: 'Packet 1' }],
      steps: [['exhaustion_recorded', { internalStepsRef: 'Steps 1-3', summary: 'All steps used' }], ['consultation_recorded', { summary: 'Component consulted' }], ['release_consented', { releasedMaterialRef: 'Packet 1' }],
        ['referred', decision('referred')], ['closed', {}, 'PRECONDITION_FAILED'], ['receipt_recorded', { receivedDay: day }]] },
    { type: 'parent_referral', opening: { parentRef: 'Parent body', caseRef: 'Case 2', summary: 'Referral refused' }, decisions: ['referred'],
      early: ['receipt_recorded', { receivedDay: day }],
      steps: [['exhaustion_recorded', { internalStepsRef: 'Steps 1-3', summary: 'All steps used' }], ['consultation_recorded', { summary: 'Component consulted' }], ['release_consented', { releasedMaterialRef: 'Packet 2' }],
        ['referred', decision('not_referred')], ['receipt_recorded', { receivedDay: day }, 'PRECONDITION_FAILED'], ['closed', {}]] },
    { type: 'delegated_adjudication_exception', opening: { parentRef: 'Parent body', caseRef: 'Case 3', scope: 'One hearing' }, decisions: ['exception_decided'],
      early: ['grant_recorded', { externalGrantRef: 'Grant 1', expiresDay: '2027-01-01' }],
      steps: [['exception_decided', decision('refused')], ['grant_recorded', { externalGrantRef: 'Grant 1', expiresDay: '2027-01-01' }, 'PRECONDITION_FAILED'], ['exception_decided', decision('approved')],
        ['grant_recorded', { externalGrantRef: 'Grant 1', expiresDay: '2027-01-01' }], ['receipt_recorded', { receivedDay: day }]] },
    { type: 'governance_record', opening: { recordKind: 'oath_of_office', summary: 'Synthetic oath record' }, decisions: ['approved'],
      early: ['oath_taken', { officeHolderUserId: 'nobody', takenDay: day }],
      steps: [['approved', decision('approved')], ['closed', {}]] },
  ]
  it.each(paths.map((p, i) => [`${p.type}${paths.findIndex((q) => q.type === p.type) === i ? '' : ' (refused branch)'}`, p] as const))(
    '%s follows its steps in order, refuses the step its decision does not allow, and is read only by its parties', async (_name, path) => {
      if (path.decisions.length) await adoptMatters({ [path.type]: { decisions: Object.fromEntries(path.decisions.map((d) => [d, OFFICE])) } })
      const id = await begin(path.type, path.opening, path.subject ? mem.id : null, [vp])
      expect(await step(pres, id, path.early[0], path.early[1])).toBe('OUT_OF_SEQUENCE')
      for (const [name, payload, expected = 201] of path.steps) {
        const decides = path.decisions.includes(name)
        if (decides) expect(await step(pres, id, name, payload, byOffice())).toBe('DECISION_MANDATE_NOT_HELD')
        expect([name, await step(decides ? vp : pres, id, name, payload, decides ? byOffice() : {})]).toEqual([name, expected])
      }
      expect((await read(pres, id)).data.closed).toBe(true)
      expect(await step(pres, id, 'note_recorded', { note: 'After the end' })).toBe('MATTER_CLOSED')
      if (path.subject) expect((await read(mem, id)).status).toBe(200)
      for (const outsider of [other, foreignPres]) {
        expect((await read(outsider, id)).status).toBe(404)
        expect(await list(outsider)).not.toContain(id)
      }
    }, 120_000)

  it('a committee holds a power only through a live delegation to its own member that ends with its term, and closes once that has ended', async () => {
    for (const operation of ['issue', 'revoke']) await adopt('delegation', operation)
    await adoptMatters({ committee: { decisions: { chair_appointed: OFFICE, vacancy_declared: OFFICE } } })
    const termEndsDay = daysAhead(60).slice(0, 10)
    const id = await begin('committee', { committee: 'Bylaws', terms: 'Review the bylaws', termEndsDay }, null, [vp])
    expect(await step(vp, id, 'chair_appointed', { chairUserId: treas.id, reasons: 'Experience' }, byOffice())).toBe(201)
    const delegate = async (to: string, expiresAt: string, accept = true) => {
      const issued = await call('delegations', vp, { body: { delegateUserId: to, office: 'Vice-president', actions: ['case:read'], resourceTypes: ['case'], effectiveAt: minutesAgo(), expiresAt } })
      expect(issued.status).toBe(201)
      const holder = [treas, off].find((x) => x.id === to)!
      if (accept) expect((await call('delegationAccept', holder, { params: { id: issued.data.delegationId } })).status).toBe(200)
      return String(issued.data.delegationId)
    }
    const confer = (delegationRef: string, powers = ['case:read']) => step(pres, id, 'power_delegated', { delegationRef, powers })
    expect(await confer(randomUUID())).toBe('DELEGATION_NOT_LIVE')
    expect(await confer(await delegate(off.id, daysAhead(10)))).toBe('DELEGATE_NOT_ON_COMMITTEE')
    expect(await confer(await delegate(treas.id, daysAhead(80)))).toBe('DELEGATION_OUTLIVES_TERM')
    expect(await confer(await delegate(treas.id, daysAhead(20), false))).toBe('DELEGATION_NOT_LIVE')
    const live = await delegate(treas.id, daysAhead(30))
    expect(await confer(live, ['case:read', 'case:transition'])).toBe('POWER_NOT_DELEGATED')
    expect(await confer(live)).toBe(201)
    expect(await step(pres, id, 'closed')).toBe('COMMITTEE_POWERS_STILL_LIVE')
    expect((await call('delegationRevoke', vp, { params: { id: live }, body: { reason: 'Committee work finished' } })).status).toBe(200)
    expect(await confer(live)).toBe('DELEGATION_NOT_LIVE')
    expect(await step(pres, id, 'closed')).toBe(201)
  }, 180_000)

  it('a vacant office is filled only under its declared vacancy, by its nominee, and the record names the accepted office', async () => {
    await adoptMatters({ office_vacancy: { decisions: { vacancy_declared: OFFICE } } })
    const prepare = async (holderUserId: string) => {
      const id = randomUUID()
      const fields = { holderUserId, kind: 'executive_office', powers: ['approve'], sourceInstrument: 'Synthetic bylaw art. 14 (vacancy)', effectiveAt: minutesAgo(), expiresAt: daysAhead(200) }
      const req = await call('mandateApproval', pres, { params: { id }, body: { ...fields, namedApproverIds: [vp.id] } })
      expect([req.status, req.code]).toEqual([201, undefined])
      expect((await call('decisions', vp, { params: { id: req.data.approvalRequestId }, body: { decision: 'approved' } })).status).toBe(201)
      const { kind: _kind, ...incoming } = fields
      return { ...incoming, id, approvalRequestId: req.data.approvalRequestId }
    }
    // The outgoing person holds no office, so the office is vacant.
    const incoming = await prepare(successor.id)
    const install = (vacancyMatterId?: string, who = incoming) => call('succession', pres, { body: { outgoingUserId: other.id, vacancyMatterId, incoming: who } })
    const issued = async () => Number((await admin.query(`SELECT count(*)::int AS n FROM ue_authority_mandates WHERE id = $1`, [incoming.id])).rows[0].n)
    expect((await install()).code).toBe('VACANCY_NOT_DECLARED')
    const id = await begin('office_vacancy', { office: 'Treasurer', summary: 'Synthetic resignation' }, null, [vp])
    expect((await install(id)).code).toBe('VACANCY_NOT_DECLARED')
    expect(await step(vp, id, 'vacancy_declared', decision('declared'), byOffice())).toBe(201)
    expect((await install(id)).code).toBe('SUCCESSOR_NOT_NOMINATED')
    expect((await install(randomUUID())).code).toBe('VACANCY_NOT_DECLARED')
    expect(await issued()).toBe(0)
    expect(await step(pres, id, 'nomination_recorded', { nomineeUserId: successor.id, nominatorRef: 'Nomination 1' })).toBe(201)
    // A second nominee, prepared before the office is filled.
    expect(await step(pres, id, 'nomination_recorded', { nomineeUserId: treas.id, nominatorRef: 'Nomination 2' })).toBe(201)
    const rival = await prepare(treas.id)
    expect((await install(id)).status).toBe(201)
    expect(await issued()).toBe(1)
    // One vacancy fills one office: the other nominee is refused although nobody has recorded the installation yet.
    expect((await install(id, rival)).code).toBe('VACANCY_ALREADY_FILLED')
    const filled = (successionRef: string) => step(pres, id, 'successor_installed', { successorUserId: successor.id, successionRef })
    expect(await filled(randomUUID())).toBe('SUCCESSOR_NOT_INSTALLED')
    // Issued is not installed: the successor accepts first.
    expect(await filled(incoming.id)).toBe('SUCCESSOR_NOT_INSTALLED')
    expect((await call('mandateAccept', successor, { params: { id: incoming.id } })).status).toBe(200)
    expect(await filled(incoming.id)).toBe(201)
    expect((await read(pres, id)).data.closed).toBe(true)
    // A filled vacancy fills nothing else.
    expect((await install(id)).code).toBe('VACANCY_NOT_DECLARED')
    // The office is vacated: issuing its next mandate directly would go around the vacancy, with or without an approval.
    await adopt('executive_office', 'revoke')
    expect((await call('mandateState', pres, { params: { id: incoming.id }, body: { change: 'revoke' } })).status).toBe(200)
    expect((await call('mandates', pres, { body: { ...rival, kind: 'executive_office' } })).code).toBe('OFFICE_NEEDS_SUCCESSION')
    expect(Number((await admin.query(`SELECT count(*)::int AS n FROM ue_authority_mandates WHERE id = $1`, [rival.id])).rows[0].n)).toBe(0)
  }, 180_000)
})
