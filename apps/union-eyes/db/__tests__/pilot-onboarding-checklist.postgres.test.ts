/**
 * The organization setup checklist on the combined schema, as the real runtime role (C05).
 *
 * A step is stored as done only when the organization's own rows show it, the change and its audit commit together, and another
 * organization neither sees nor moves it. The route runs on the real tenant transaction; only the session lookup is emulated.
 *
 * Skipped unless UE_AUTHORITY_COMBINED_URL points at an ADMIN connection to a disposable, fully bootstrapped database.
 */
import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const URL = process.env.UE_AUTHORITY_COMBINED_URL

vi.mock('@/db/db', async () => ({ db: (await import('./native-route-harness')).ambientDb }))
vi.mock('@/db', async () => ({ db: (await import('./native-route-harness')).ambientDb }))
vi.mock('@/lib/db/with-rls-context', async () => (await import('./native-route-harness')).rlsContextModule)
vi.mock('@/lib/audit/atomic-audit', async () => ({ persistAtomicAudit: (await import('./native-route-harness')).recordAudit }))
// Production's wrapper resolves the signed-in person's organization, then runs the handler on that person's tenant transaction.
vi.mock('@/lib/organization-middleware', async () => {
  const { harness } = await import('./native-route-harness')
  return {
    withOrganizationAuth: (handler: (request: Request, context: { organizationId: string; userId: string }) => Promise<Response>) =>
      (request: Request, context: { organizationId: string; userId: string }) =>
        harness.asCanonicalRequest(context.userId, context.organizationId, () =>
          harness.tenant('union_eyes_runtime', context.organizationId, context.userId, () => handler(request, context))),
  }
})

const { harness } = await import('./native-route-harness')
const route = URL ? await import('@/app/api/pilot/onboarding/route') : null

type Person = { id: string; organizationId: string }
type Answer = { status: number; body: Record<string, any>; items: Record<string, boolean> }

describe.skipIf(!URL)('organization setup checklist on the combined schema', () => {
  const tag = `setup${randomUUID().slice(0, 8)}`
  const HOME = randomUUID()
  const OTHER = randomUUID()
  const person = (role: string, organizationId: string): Person & { role: string } => ({ id: `${tag}-${role}-${randomUUID().slice(0, 6)}`, organizationId, role })
  const admin = person('admin', HOME)
  const member = person('member', HOME)
  const otherAdmin = person('admin', OTHER)
  let operator: pg.Client

  async function send(method: 'GET' | 'PATCH', actor: Person, body?: unknown): Promise<Answer> {
    const request = new NextRequest('http://localhost/api/pilot/onboarding', {
      method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    })
    const response = (await (route![method] as unknown as (r: NextRequest, c: Person & { userId: string }) => Promise<Response>)(
      request, { ...actor, userId: actor.id })) as Response
    const json = (await response.json()) as Record<string, any>
    return { status: response.status, body: json, items: (json.data?.items ?? {}) as Record<string, boolean> }
  }
  const mark = (actor: Person, itemId: string, completed = true) => send('PATCH', actor, { itemId, completed })
  const stored = async (organizationId: string) => (await operator.query<{ item_id: string; completed: boolean; completed_by: string | null }>(
    'SELECT item_id, completed, completed_by FROM pilot_checklist_items WHERE organization_id=$1 ORDER BY item_id', [organizationId])).rows
  const audited = async (organizationId: string) => (await operator.query<{ action: string }>(
    `SELECT action FROM public.audit_logs WHERE organization_id=$1 AND resource_type='pilot_checklist_items' ORDER BY action`, [organizationId])).rows.map((row) => row.action)

  beforeAll(async () => {
    operator = await harness.start(URL!)
    for (const [id, name] of [[HOME, 'Home'], [OTHER, 'Other']] as const)
      await operator.query(
        `INSERT INTO organizations (id, name, slug, organization_type, hierarchy_path, hierarchy_level, sectors, clc_affiliated, member_count, active_member_count, settings, features_enabled, status, created_at, updated_at, remittance_day)
         VALUES ($1,$2,$3,'local','{}',0,'{}',false,0,0,'{}','{}','active',now(),now(),1)`,
        [id, `${name} ${tag}`, `${name.toLowerCase()}-${tag}`])
    for (const p of [admin, member, otherAdmin]) await harness.setRole(p.id, p.organizationId, p.role)
  }, 120_000)

  afterAll(async () => {
    await operator?.end()
    await harness.stop()
  })

  it('refuses a step the organization\'s own data does not show, and writes nothing', async () => {
    const refused = await mark(admin, 'employers-imported')
    expect(refused.status, JSON.stringify(refused.body)).toBe(409)
    expect(await stored(HOME)).toEqual([])
    expect(await audited(HOME)).toEqual([])
  }, 60_000)

  it('stores a step the data shows, with its audit, and a later request reads it back', async () => {
    await operator.query(`INSERT INTO employers(id, organization_id, name, employer_type) VALUES ($1,$2,'Synthetic employer','private')`, [randomUUID(), HOME])
    const saved = await mark(admin, 'employers-imported')
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    expect(await stored(HOME)).toEqual([{ item_id: 'employers-imported', completed: true, completed_by: admin.id }])
    expect(await audited(HOME)).toHaveLength(1)
    const reopened = await send('GET', admin)
    expect(reopened.status).toBe(200)
    expect(reopened.items['employers-imported']).toBe(true)
    expect(reopened.body.data).toMatchObject({ completedCount: 1, isComplete: false })
  }, 60_000)

  it('keeps the stored state when the audit cannot be written', async () => {
    harness.failNextAudit()
    expect((await mark(admin, 'employers-imported', false)).status).toBe(500)
    expect(await stored(HOME)).toEqual([{ item_id: 'employers-imported', completed: true, completed_by: admin.id }])
    expect(await audited(HOME)).toHaveLength(1)
  }, 60_000)

  it('is closed to a member, and another organization neither sees nor moves it', async () => {
    expect((await send('GET', member)).status).toBe(403)
    expect((await mark(member, 'employers-imported', false)).status).toBe(403)
    const elsewhere = await send('GET', otherAdmin)
    expect(elsewhere.status).toBe(200)
    expect(Object.values(elsewhere.items).every((done) => done === false)).toBe(true)
    // This organization's employer is not the other's evidence.
    expect((await mark(otherAdmin, 'employers-imported')).status).toBe(409)
    // Naming another organization with one's own membership gives no administrator standing there.
    expect(await send('GET', { ...otherAdmin, organizationId: HOME }).then((r) => r.status, () => 'refused')).not.toBe(200)
    expect(await stored(HOME)).toEqual([{ item_id: 'employers-imported', completed: true, completed_by: admin.id }])
    expect(await stored(OTHER)).toEqual([])
  }, 60_000)

  it('reopens a step without evidence, and the reopening is audited and read back', async () => {
    expect((await mark(admin, 'employers-imported', false)).status).toBe(200)
    expect(await stored(HOME)).toEqual([{ item_id: 'employers-imported', completed: false, completed_by: null }])
    expect(await audited(HOME)).toHaveLength(2)
    expect((await send('GET', admin)).items['employers-imported']).toBe(false)
  }, 60_000)
})
