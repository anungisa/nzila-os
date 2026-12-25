/**
 * Revoking a knowledge source on real PostgreSQL, as the real roles, through the real routes (SRC-03).
 *
 * The vector and hybrid searches excluded an unlicensed or revoked source, but the list, the full read, the AI summary and the by-laws feed filtered on
 * is_active only, so a revoked source was still listed, opened and sent to the model. This runs the unmodified routes and proves that
 *   - an organization administrator revokes its own source once, with a reason that is kept and audited with it; nobody below, nobody elsewhere;
 *   - from that moment the list and its counts, the read, the summary and the by-laws feed leave it out, for its own organization and for an
 *     organization it was shared with, and nothing of it reaches the model;
 *   - a source without its licence, purpose and attribution is never returned by any of them;
 *   - an exit interview's copy is never listed as a by-law.
 *
 * Skipped unless UE_AUTHORITY_COMBINED_URL points at an ADMIN connection to a disposable, fully bootstrapped database.
 */
import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const URL_ADMIN = process.env.UE_AUTHORITY_COMBINED_URL
const model = vi.hoisted(() => ({ inputs: [] as string[] }))

vi.mock('@/db/db', async () => ({ db: (await import('./native-route-harness')).ambientDb }))
vi.mock('@/db', async () => ({ db: (await import('./native-route-harness')).ambientDb }))
vi.mock('@/lib/db/with-rls-context', async () => (await import('./native-route-harness')).rlsContextModule)
vi.mock('@/lib/audit/atomic-audit', async () => ({ persistAtomicAudit: (await import('./native-route-harness')).recordAudit }))
vi.mock('@/lib/api/with-api', async () => ({ withApi: (await import('./native-route-harness')).emulatedWithApi }))
vi.mock('@/services/platform-economics/entitlement-guard', () => ({ checkModuleEntitlement: async () => ({ allowed: true }) }))
vi.mock('@/lib/services/entitlements', () => ({ checkEntitlement: async () => ({ allowed: true }) }))
vi.mock('@/lib/ai/ai-feature-guard', () => ({ guardAiFeature: async () => null }))
vi.mock('@/lib/rate-limiter', async (original) => ({ ...(await original<Record<string, unknown>>()), checkRateLimit: async () => ({ allowed: true, remaining: 1, limit: 1, resetIn: 1 }) }))
vi.mock('@/lib/ai/ai-client', () => ({
  getAiClient: () => ({
    generate: async (request: { input: Array<{ content: string }> }) => {
      model.inputs.push(request.input.map((part) => part.content).join('\n'))
      return { content: 'A synthetic summary.', tokensIn: 1, tokensOut: 1, model: 'synthetic', provider: 'synthetic', latencyMs: 1, costUsd: 0, requestId: 'synthetic-request' }
    },
  }),
  buildOrgAiTrace: () => ({}),
  toGatewayDataClass: (value: string) => value,
  UE_APP_KEY: 'union-eyes',
  UE_SYSTEM_ORG_ID: '00000000-0000-0000-0000-000000000000',
  UE_PROFILES: { CLAUSE_SUMMARY: 'ue-clause-summary' },
}))

const { harness } = await import('./native-route-harness')
const list = URL_ADMIN ? await import('@/app/api/knowledge-base/route') : null
const item = URL_ADMIN ? await import('@/app/api/knowledge-base/[id]/route') : null
const revocation = URL_ADMIN ? await import('@/app/api/knowledge-base/[id]/revoke/route') : null
const bylaws = URL_ADMIN ? await import('@/app/api/governance/bylaws/route') : null
const summarize = URL_ADMIN ? await import('@/app/api/ai/summarize/route') : null

type Who = { organizationId: string; userId: string }
type Handler = (ctx: unknown) => Promise<unknown>

describe.skipIf(!URL_ADMIN)('revoking a knowledge source, through the routes', () => {
  const tag = randomUUID().slice(0, 8)
  const ORG = randomUUID()
  const CHILD = randomUUID()
  const OTHER = randomUUID()
  const people = { admin: randomUUID(), steward: randomUUID(), childSteward: randomUUID(), otherAdmin: randomUUID() }
  const as = {
    admin: { organizationId: ORG, userId: people.admin },
    steward: { organizationId: ORG, userId: people.steward },
    child: { organizationId: CHILD, userId: people.childSteward },
    otherAdmin: { organizationId: OTHER, userId: people.otherAdmin },
  }
  let admin: pg.Client

  const answer = async (handler: unknown, who: Who, ctx: Record<string, unknown> = {}) => {
    try {
      const result = await (handler as Handler)({ ...who, user: { id: who.userId }, ...ctx })
      return result instanceof Response ? { status: result.status, body: (await result.json()) as Record<string, never> } : { status: 200, body: result as Record<string, never> }
    } catch (error) {
      // The harness throws the wrapper's refusal; production answers it with the status of its code.
      return { status: (error as { code?: string }).code === 'FORBIDDEN' ? 403 : 500, body: {} as Record<string, never> }
    }
  }
  const source = async (title: string, options: { licensed?: boolean; isPublic?: boolean; sourceType?: string; sourceId?: string } = {}) => {
    const id = randomUUID()
    const governed = options.licensed ?? true
    await admin.query(
      `INSERT INTO knowledge_base (id, organization_id, title, document_type, content, source_type, source_id, created_by, is_active, is_public, licence, approved_purpose, attribution)
       VALUES ($1, $2, $3, 'guide', $4, $5, $6, $7, true, $8, $9, $10, $11)`,
      [id, ORG, `${title} ${tag}`, `Text of ${title} ${tag}`, options.sourceType ?? 'manual', options.sourceId ?? null, people.admin, options.isPublic ?? false,
        governed ? 'CC BY 4.0' : null, governed ? 'Member representation research' : null, governed ? 'Synthetic publisher' : null],
    )
    return id
  }
  const listed = async (who: Who) => {
    const { status, body } = await answer(list!.GET, who, { request: new Request('https://ue.test/api/knowledge-base') })
    expect(status).toBe(200)
    const { data, counts } = body as unknown as { data: Array<{ id: string }>; counts: Array<{ sourceType: string; count: number }> }
    return { ids: data.map((row) => row.id), manual: counts.find((c) => c.sourceType === 'manual')?.count ?? 0 }
  }
  const opened = async (who: Who, id: string) => (await answer(item!.GET, who, { params: { id }, request: new Request('https://ue.test/x') })).status
  const feed = async (who: Who) => ((await answer(bylaws!.GET, who)).body as unknown as Array<{ id: string }>).map((row) => row.id)
  const summarized = async (who: Who, id: string) => (await answer(summarize!.POST, who, { body: { document_id: id } })).status
  const revoke = (who: Who, id: string, reason = 'The publisher withdrew the licence') => answer(revocation!.POST, who, { params: { id }, body: { reason } })

  beforeAll(async () => {
    admin = await harness.start(URL_ADMIN!)
    for (const [id, name, type, parent] of [[ORG, 'Revocation National', 'national', null], [CHILD, 'Revocation Local', 'local', ORG], [OTHER, 'Revocation Elsewhere', 'local', null]] as const) {
      await admin.query(
        `INSERT INTO organizations (id, name, slug, organization_type, parent_id, hierarchy_path, hierarchy_level, sectors, clc_affiliated, member_count, active_member_count, settings, features_enabled, status, created_at, updated_at, remittance_day)
         VALUES ($1,$2,$3,$4,$5,'{}',$6,'{}',false,0,0,'{}','{}','active',now(),now(),1)`,
        [id, `${name} ${tag}`, `rev-${tag}-${id.slice(0, 6)}`, type, parent, parent ? 1 : 0],
      )
    }
    await harness.setRole(people.admin, ORG, 'admin')
    await harness.setRole(people.steward, ORG, 'steward')
    await harness.setRole(people.childSteward, CHILD, 'steward')
    await harness.setRole(people.otherAdmin, OTHER, 'admin')
  })
  afterAll(async () => {
    await admin?.end()
    await harness.stop()
  })

  it('leaves the source out of the list, the counts, the read, the summary and the by-laws from the next request on, and keeps why', async () => {
    const kept = await source('Kept guide', { isPublic: true })
    const revoked = await source('Licensed guide', { isPublic: true })
    const before = await listed(as.steward)
    expect(before.ids).toEqual(expect.arrayContaining([kept, revoked]))
    expect((await listed(as.child)).ids).toEqual(expect.arrayContaining([kept, revoked]))
    expect(await opened(as.steward, revoked)).toBe(200)
    expect(await opened(as.child, revoked)).toBe(200)
    expect(await feed(as.steward)).toContain(revoked)
    model.inputs.length = 0
    expect(await summarized(as.steward, revoked)).toBe(200)
    expect(model.inputs.join()).toContain(`Text of Licensed guide ${tag}`)

    const answered = await revoke(as.admin, revoked)
    expect(answered.status).toBe(200)

    const after = await listed(as.steward)
    expect(after.ids).toContain(kept)
    expect(after.ids).not.toContain(revoked)
    expect(after.manual).toBe(before.manual - 1)
    const shared = await listed(as.child)
    expect(shared.ids).toContain(kept)
    expect(shared.ids).not.toContain(revoked)
    expect(await opened(as.steward, revoked)).toBe(404)
    expect(await opened(as.child, revoked)).toBe(404)
    expect(await feed(as.steward)).toContain(kept)
    expect(await feed(as.steward)).not.toContain(revoked)
    model.inputs.length = 0
    expect(await summarized(as.steward, revoked)).toBe(404)
    expect(model.inputs).toEqual([])

    expect((await admin.query('SELECT revoked_by, revocation_reason, revoked_at IS NOT NULL AS dated, content FROM knowledge_base WHERE id = $1', [revoked])).rows)
      .toEqual([{ revoked_by: people.admin, revocation_reason: 'The publisher withdrew the licence', dated: true, content: `Text of Licensed guide ${tag}` }])
    expect(harness.audits.filter((a) => a.resourceId === revoked && a.action === 'knowledge_base.source_revoked')).toHaveLength(1)
  })

  it('is an administrator\'s act on the organization\'s own source, once', async () => {
    const id = await source('Guarded guide', { isPublic: true })
    expect((await revoke(as.steward, id)).status).toBe(403)
    expect((await revoke(as.otherAdmin, id)).status).toBe(404)
    expect((await revoke(as.admin, id, 'no')).status).toBe(400)
    expect((await listed(as.steward)).ids).toContain(id)
    expect((await revoke(as.admin, id)).status).toBe(200)
    expect((await revoke(as.admin, id, 'A second reason')).status).toBe(404)
    expect((await admin.query('SELECT revocation_reason FROM knowledge_base WHERE id = $1', [id])).rows).toEqual([{ revocation_reason: 'The publisher withdrew the licence' }])
  })

  it('does not take effect when its audit cannot be written', async () => {
    const id = await source('Unaudited guide')
    harness.failNextAudit()
    expect((await revoke(as.admin, id)).status).toBe(500)
    expect((await listed(as.steward)).ids).toContain(id)
  })

  it('never returns a source without its licence, approved purpose and attribution', async () => {
    const id = await source('Unlicensed guide', { licensed: false, isPublic: true })
    expect((await listed(as.steward)).ids).not.toContain(id)
    expect((await listed(as.child)).ids).not.toContain(id)
    expect(await opened(as.steward, id)).toBe(404)
    expect(await feed(as.steward)).not.toContain(id)
    model.inputs.length = 0
    expect(await summarized(as.steward, id)).toBe(404)
    expect(model.inputs).toEqual([])
  })

  it('text made from a case is read only by those who may read the case', async () => {
    const [caseId, member, handler, creator] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
    await harness.setRole(member, ORG, 'member')
    await harness.setRole(handler, ORG, 'steward')
    await harness.setRole(creator, ORG, 'steward')
    await admin.query(`INSERT INTO grievances(id,organization_id,grievance_number,type,status,title,description,created_by,represented_member_user_id)
      VALUES($1,$2,$3,'individual','draft','Synthetic case','Synthetic',$4::text,$5::text)`, [caseId, ORG, `KB-${tag}`, creator, member])
    await admin.query('BEGIN')
    await admin.query('SET LOCAL session_replication_role = replica')
    const rule = randomUUID()
    await admin.query(`INSERT INTO ue_authority_issuance_rules(id,organization_id,domain,operation,issuer_capacities,version,status,source_instrument,drafted_by,approved_by,activated_at)
      VALUES($1,$2,'case_assignment','issue','{executive}',1,'active','Synthetic assignment rule','synthetic-drafter',ARRAY['synthetic-approver-1','synthetic-approver-2'],now())`, [rule, ORG])
    await admin.query(`INSERT INTO ue_authority_resource_relationships(organization_id,resource_type,resource_id,principal_user_id,relation,origin,granted_by,effective_at,issuance_rule_id)
      VALUES($1,'case',$2,$3,'assignee','explicit',$4,now() - interval '1 minute',$5)`, [ORG, caseId, handler, people.admin, rule])
    await admin.query('COMMIT')
    const copy = await source('Medical note of the member', { sourceType: 'grievance', sourceId: caseId, isPublic: true })
    const [asOther, asMember, asHandler] = [as.steward, { organizationId: ORG, userId: member }, { organizationId: ORG, userId: handler }]
    // Nobody finds it in the general library: not a colleague, not a child organization it is marked public for.
    for (const reader of [asOther, asMember, asHandler, as.child]) expect((await listed(reader)).ids).not.toContain(copy)
    expect(await opened(asOther, copy), 'a steward with no part in the case').toBe(404)
    expect(await opened(as.child, copy)).toBe(404)
    expect(await opened(as.admin, copy), 'an administrator with no part in the case').toBe(404)
    expect(await opened(asMember, copy), 'the internal file is not the member’s own view of the case').toBe(404)
    expect(await opened(asHandler, copy), 'the person the case is assigned to').toBe(200)
    // The administrator can withdraw the source: they learn that it exists, not what it says or whom it is about.
    const shown = (await answer(list!.GET, as.admin, { request: new Request('https://ue.test/api/knowledge-base') })).body as unknown as { data: Array<Record<string, unknown>> }
    expect(shown.data.find((row) => row.id === copy)).toMatchObject({ title: null, summary: null, sourceUrl: null, tags: null, restricted: true })
    expect(JSON.stringify(shown)).not.toContain('Medical note')
    const searched = (await answer(list!.GET, as.admin, { request: new Request('https://ue.test/api/knowledge-base?q=Medical') })).body as unknown as { data: unknown[] }
    expect(searched.data).toEqual([])
    expect((await revoke(as.admin, copy)).status).toBe(200)
    expect(await opened(asHandler, copy)).toBe(404)
  })

  it('never lists an exit interview as a by-law', async () => {
    const interview = randomUUID()
    await admin.query(
      `INSERT INTO exit_interviews (id, organization_id, status, retiring_employee_name, role_in_union, title, key_lessons, sensitivity_level, consent_granted, created_by)
       VALUES ($1, $2, 'published', 'Pat Retiree', 'steward', 'Interview', 'Synthetic lessons', 'privileged', true, $3)`,
      [interview, ORG, people.admin],
    )
    const copy = await source('Interview copy', { sourceType: 'exit_interview', sourceId: interview })
    expect(await feed(as.steward)).not.toContain(copy)
    expect(await opened(as.steward, copy)).toBe(404)
  })
})
