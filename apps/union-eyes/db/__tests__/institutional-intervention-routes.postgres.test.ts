/**
 * The constituent-side intervention mandate on the combined schema, as the real runtime role (AFP-05).
 *
 * A parent organization's trustee gets a review mandate in a constituent only through the constituent's own authority: an adopted policy
 * that names the trustee, the reviews and the powers; its evidence documents, whose stored bytes are read and compared; an independent
 * approval; and the trustee's own acceptance. The evidence port is the real one. Only the storage provider is replaced, by a map of bytes.
 *
 * The trustee reads exactly the named review after acceptance, and nothing before it or after the revocation. A review a member opened for
 * themself is visible to no officer, so an officer cannot hand it to a trustee either: the policy that names it is refused, without
 * saying that it exists.
 *
 * Skipped unless UE_AUTHORITY_COMBINED_URL points at an ADMIN connection to a disposable, fully bootstrapped database.
 */
import { createHash, randomUUID } from 'node:crypto'
import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const URL = process.env.UE_AUTHORITY_COMBINED_URL
const { stored } = vi.hoisted(() => ({ stored: new Map<string, Buffer>() }))

vi.mock('@/db/db', async () => ({ db: (await import('./native-route-harness')).ambientDb }))
vi.mock('@/db', async () => ({ db: (await import('./native-route-harness')).ambientDb }))
vi.mock('@/lib/db/with-rls-context', async () => (await import('./native-route-harness')).rlsContextModule)
vi.mock('@/lib/audit/atomic-audit', async () => ({ persistAtomicAudit: (await import('./native-route-harness')).recordAudit }))
vi.mock('@/lib/api/with-api', async () => ({ withApi: (await import('./native-route-harness')).emulatedWithApi }))
vi.mock('@/lib/blob-client', async (original) => ({
  ...(await original<typeof import('@/lib/blob-client')>()),
  readBlobBounded: async (key: string) => {
    const bytes = stored.get(key)
    if (!bytes) throw new Error('synthetic object absent')
    return bytes
  },
}))

const { harness } = await import('./native-route-harness')
const { runAuthority } = await import('@/lib/governance/authority-route-support')
const { kernelDeps } = await import('@/lib/authority/store/route-adapter')
const { listMemberReviewIntake, openMemberReview } = await import('@/lib/authority/store/review-intake')
const { interventionInstrumentKey } = await import('@/lib/governance/institutional-intervention-contract')

type Handler = (ctx: unknown) => Promise<Response>
const routes: Record<string, Record<string, Handler>> | null = URL
  ? {
      rules: (await import('@/app/api/governance/authority/rules/route')) as never,
      adoption: (await import('@/app/api/governance/authority/rules/[id]/adoption/route')) as never,
      activate: (await import('@/app/api/governance/authority/rules/[id]/activate/route')) as never,
      decisions: (await import('@/app/api/governance/authority/approvals/[id]/decisions/route')) as never,
      accept: (await import('@/app/api/governance/authority/mandates/[id]/accept/route')) as never,
      versions: (await import('@/app/api/governance/instruments/[kind]/[key]/versions/route')) as never,
      approve: (await import('@/app/api/governance/instruments/[kind]/[key]/versions/[versionId]/approve/route')) as never,
      intervention: (await import('@/app/api/governance/institutional-interventions/route')) as never,
    }
  : null

type Person = { id: string; organizationId: string; role: string }
type Answer = { status: number; data: Record<string, any>; code?: string }

describe.skipIf(!URL)('institutional intervention mandate on the combined schema', () => {
  const tag = `itv${randomUUID().slice(0, 8)}`
  const BRANCH = randomUUID()
  const PARENT = randomUUID()
  const who = (role: string, organizationId = BRANCH): Person => ({ id: `${tag}-${role}-${randomUUID().slice(0, 6)}`, organizationId, role })
  const pres = who('president')
  const vp = who('vice_president')
  const treas = who('secretary_treasurer')
  const complainant = who('member')
  /** The parent's nominee: a member of the constituent for this purpose, with no office there. */
  const trustee = who('member')
  const parentPresident = who('president', PARENT)
  const document = randomUUID()
  const versionOf = (reviewIds: string[], mandate: string) => ({
    schema: 'ue.institutional-intervention.v1', parentOrganizationId: PARENT, constituentOrganizationId: BRANCH,
    governingInstrument: 'Synthetic parent constitution, article 12', evidenceReferences: [{ documentId: document, sha256 }],
    targetMandate: { id: mandate, trusteeUserId: trustee.id, reviewIds, powers: ['monitor'] },
    allowedPowers: ['review_governance_recovery'], effectiveAt: new Date(Date.now() - 60_000).toISOString(),
    expiresAt: new Date(Date.now() + 60 * 86_400_000).toISOString(), maximumTermDays: 90, delegation: 'prohibited',
    constituentAdmission: 'independent_target_kernel_required', restoration: 'review_each_suspended_mandate',
  })
  const bytes = Buffer.from('Synthetic parent resolution: review the governance recovery of the branch.')
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const storageKey = `documents/${BRANCH}/${document}`
  const mandateId = randomUUID()
  let operator: pg.Client
  /** Opened by the branch president for this intervention; the policy names it. */
  let named: string
  /** Opened by a member for themself. */
  let personal: string
  let policy: { policyVersionId: string; policyContentSha256: string }
  let approvalRequestId: string

  async function call(route: string, actor: Person, body: unknown, params: Record<string, string> = {}, method = 'POST'): Promise<Answer> {
    const response = await routes![route][method]({
      request: new Request('http://localhost/api/test', { method }), organizationId: actor.organizationId, userId: actor.id, body, params,
    })
    const json = (await response.json()) as { data?: Record<string, unknown>; code?: string }
    return { status: response.status, data: json.data ?? {}, code: json.code }
  }
  const decide = (voter: Person, id: string) => call('decisions', voter, { decision: 'approved' }, { id })
  const intervene = (actor: Person, body: Record<string, unknown>) => call('intervention', actor, body)
  /** What a person is shown on the reviews page: their own reviews, and those a review mandate lets them follow. */
  async function reviewsOf(person: Person): Promise<{ own: string[]; oversight: string[] }> {
    const response = await runAuthority({ organizationId: person.organizationId, userId: person.id }, (exec) =>
      listMemberReviewIntake(exec, kernelDeps, { organizationId: person.organizationId, actorUserId: person.id }))
    const { data } = (await response.json()) as { data: { own: { id: string }[]; oversight: { id: string }[] } }
    return { own: data.own.map((row) => row.id), oversight: data.oversight.map((row) => row.id) }
  }
  async function openReview(person: Person): Promise<string> {
    const response = await runAuthority({ organizationId: BRANCH, userId: person.id }, (exec) =>
      openMemberReview(exec, kernelDeps, { organizationId: BRANCH, actorUserId: person.id, reviewType: 'complaint' }))
    return ((await response.json()) as { data: { id: string } }).data.id
  }
  const mandate = async () => (await operator.query<{ status: string; accepted: boolean }>(
    `SELECT m.status, EXISTS (SELECT FROM ue_authority_acceptances a WHERE a.organization_id=m.organization_id AND a.instrument_type='mandate'
       AND a.instrument_id=m.id AND a.accepted_by=m.principal_user_id) AS accepted
     FROM ue_authority_mandates m WHERE m.organization_id=$1 AND m.id=$2`, [BRANCH, mandateId])).rows

  const approvals = async () => (await operator.query(
    `SELECT id FROM ue_authority_approval_requests WHERE organization_id=$1 AND subject_type='issuance:governance_review'`, [BRANCH])).rows

  async function adoptPolicy(reviewIds: string[], mandate: string): Promise<typeof policy> {
    const key = { kind: 'policy', key: interventionInstrumentKey(BRANCH) }
    const drafted = await call('versions', pres, {
      content: versionOf(reviewIds, mandate), sourceInstrument: 'Synthetic branch resolution', namedApproverIds: [vp.id],
    }, key)
    expect(drafted.status, drafted.code).toBe(201)
    expect((await decide(vp, drafted.data.approvalRequestId)).status).toBe(201)
    expect((await call('approve', pres, undefined, { ...key, versionId: drafted.data.versionId })).status).toBe(200)
    return { policyVersionId: drafted.data.versionId, policyContentSha256: drafted.data.contentSha256 }
  }
  async function adoptRule(domain: string, operation: string) {
    const id = (await operator.query<{ id: string }>(
      `SELECT id::text AS id FROM ue_authority_issuance_rules WHERE organization_id=$1 AND domain=$2 AND operation=$3 AND status='draft'`, [BRANCH, domain, operation])).rows[0]!.id
    const request = await call('adoption', pres, { sourceInstrument: `Synthetic bylaw ${domain}/${operation}`, namedApproverIds: [vp.id, treas.id] }, { id })
    for (const voter of [vp, treas]) expect((await decide(voter, request.data.approvalRequestId)).status).toBe(201)
    expect((await call('activate', vp, { approvalRequestId: request.data.approvalRequestId }, { id })).status).toBe(200)
  }

  beforeAll(async () => {
    operator = await harness.start(URL!)
    for (const [id, name, parent] of [[PARENT, 'Parent', null], [BRANCH, 'Branch', PARENT]] as const)
      await operator.query(
        `INSERT INTO organizations (id, name, slug, parent_id, organization_type, hierarchy_path, hierarchy_level, sectors, clc_affiliated, member_count, active_member_count, settings, features_enabled, status, created_at, updated_at, remittance_day)
         VALUES ($1,$2,$3,$4,'local','{}',0,'{}',false,0,0,'{}','{}','active',now(),now(),1)`,
        [id, `${name} ${tag}`, `${name.toLowerCase()}-${tag}`, parent])
    for (const person of [pres, vp, treas, complainant, trustee, parentPresident]) await harness.setRole(person.id, person.organizationId, person.role)
    await operator.query(
      `INSERT INTO documents (id, created_at, updated_at, organization_id, org_id, name, title, filename, file_url, file_type, mime_type, privacy_label, uploaded_by, status, access_level, contains_legal_privilege, contains_medical_sensitive, contains_pii, is_confidential)
       VALUES ($1, now(), now(), $2, $2, 'Resolution', 'Resolution', 'resolution.txt', 'https://x', 'txt', 'text/plain', 'team_confidential', $3, 'active', 'standard', false, false, false, false)`,
      [document, BRANCH, pres.id])
    await operator.query(
      `INSERT INTO document_versions (id, organization_id, document_id, version_no, storage_key, content_hash, uploaded_by, metadata) VALUES (gen_random_uuid(), $1, $2, 1, $3, $4, $5, $6)`,
      // The proof of admission as the document library records it.
      [BRANCH, document, storageKey, sha256, pres.id, JSON.stringify({ byteAdmission: { contentHash: sha256, sizeBytes: bytes.length, mimeType: 'text/plain' } })])
    stored.set(storageKey, bytes)
    expect((await call('rules', pres, { templates: 'default' })).status).toBe(201)
    for (const operation of ['issue', 'revoke']) await adoptRule('governance_review', operation)
    named = await openReview(pres)
    personal = await openReview(complainant)
  }, 120_000)

  afterAll(async () => {
    await operator?.end()
    await harness.stop()
  })

  it('needs an adopted policy of the constituent, naming only reviews the acting officer may see', async () => {
    const request = { action: 'request', policyVersionId: randomUUID(), policyContentSha256: sha256, namedApproverIds: [treas.id] }
    expect(await intervene(pres, request)).toMatchObject({ status: 409, code: 'INTERVENTION_SOURCE_POLICY_STALE' })
    expect((await intervene(parentPresident, request)).status).toBeGreaterThanOrEqual(400)

    policy = await adoptPolicy([named, personal], randomUUID())
    const refused = await intervene(pres, { action: 'request', ...policy, namedApproverIds: [treas.id] })
    policy = await adoptPolicy([named, randomUUID()], randomUUID())
    expect(await intervene(pres, { action: 'request', ...policy, namedApproverIds: [treas.id] })).toEqual(refused)
    expect(refused).toEqual({ status: 409, data: {}, code: 'INTERVENTION_TARGET_REVIEW_SCOPE_MISSING' })
    expect(await approvals()).toEqual([])

    policy = await adoptPolicy([named], mandateId)
    expect(policy.policyContentSha256).toMatch(/^[a-f0-9]{64}$/)
  }, 60_000)

  it('reads the evidence from storage: altered, missing and unaudited evidence each stop the request', async () => {
    const request = { action: 'request', ...policy, namedApproverIds: [treas.id] }
    stored.set(storageKey, Buffer.alloc(bytes.length, 'x'))
    expect(await intervene(pres, request)).toMatchObject({ status: 409, code: 'INTERVENTION_SOURCE_CONTENT_MISMATCH' })
    stored.delete(storageKey)
    expect(await intervene(pres, request)).toMatchObject({ status: 409, code: 'INTERVENTION_SOURCE_PROVIDER_UNAVAILABLE' })
    stored.set(storageKey, bytes)
    harness.failNextAudit()
    await intervene(pres, request).catch(() => undefined)
    expect(await approvals()).toEqual([])
  }, 60_000)

  it('is issued only on an independent approval, and gives nothing until the trustee accepts', async () => {
    const requested = await intervene(pres, { action: 'request', ...policy, namedApproverIds: [treas.id] })
    expect(requested, requested.code).toMatchObject({ status: 200, data: { mandateId, replayed: false } })
    approvalRequestId = requested.data.approvalRequestId
    expect(harness.audits.at(-1)).toBeDefined()
    expect(harness.audits.some((entry) => entry.action === 'governance.intervention.source_verified' && entry.organizationId === BRANCH)).toBe(true)
    const issue = { action: 'issue', ...policy, approvalRequestId }
    expect(await intervene(pres, issue)).toMatchObject({ status: 409, code: 'INTERVENTION_INDEPENDENT_APPROVAL_REQUIRED' })
    expect((await decide(pres, approvalRequestId)).status).toBe(403)
    expect((await decide(trustee, approvalRequestId)).status).toBe(403)
    expect((await decide(treas, approvalRequestId)).status).toBe(201)
    expect((await intervene(pres, issue)).status).toBe(200)
    expect(await mandate()).toEqual([{ status: 'active', accepted: false }])
    expect(await reviewsOf(trustee)).toEqual({ own: [], oversight: [] })
    expect((await call('accept', pres, undefined, { id: mandateId })).status).toBe(403)
  }, 60_000)

  it('shows the trustee the named review alone after acceptance, and the parent organization nothing', async () => {
    expect((await call('accept', trustee, undefined, { id: mandateId })).status).toBe(200)
    expect(await mandate()).toEqual([{ status: 'active', accepted: true }])
    expect(await reviewsOf(trustee)).toEqual({ own: [], oversight: [named] })
    expect(await reviewsOf(complainant)).toEqual({ own: [personal], oversight: [] })
    expect(await reviewsOf(parentPresident)).toEqual({ own: [], oversight: [] })
    // The mandate is to follow the review. It confers no power to change or end it, or to approve anything.
    expect((await intervene(trustee, { action: 'close_review', reviewId: named, evidence: 'Synthetic closing evidence' })).status).toBe(403)
    expect((await intervene(trustee, { action: 'revoke', mandateId })).status).toBe(403)
  }, 60_000)

  it('ends at once on revocation: the trustee reads nothing, and the revoked mandate cannot be issued or accepted again', async () => {
    expect((await intervene(parentPresident, { action: 'revoke', mandateId })).status).toBeGreaterThanOrEqual(400)
    expect(await reviewsOf(trustee)).toEqual({ own: [], oversight: [named] })
    expect(await intervene(pres, { action: 'revoke', mandateId })).toMatchObject({ status: 200, data: { mandateId, disposition: 'revoked' } })
    expect(await mandate()).toEqual([{ status: 'revoked', accepted: true }])
    expect(await reviewsOf(trustee)).toEqual({ own: [], oversight: [] })
    expect((await call('accept', trustee, undefined, { id: mandateId })).status).toBeGreaterThanOrEqual(400)
    expect((await intervene(pres, { action: 'issue', ...policy, approvalRequestId })).status).toBeGreaterThanOrEqual(400)
    expect(await reviewsOf(trustee)).toEqual({ own: [], oversight: [] })
    expect(await reviewsOf(pres)).toEqual({ own: [named], oversight: [] })
  }, 60_000)
})
