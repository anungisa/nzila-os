import { beforeEach, describe, expect, it, vi } from 'vitest'

const ORG = '11111111-1111-4111-8111-111111111111'
const m = vi.hoisted(() => ({ context: vi.fn(), mandate: vi.fn(), audit: vi.fn(), values: vi.fn() }))
vi.mock('@/lib/api/framework', async () => {
  const { z } = await import('zod')
  const fail = (status: number) => (message: string) => Object.assign(new Error(message), { status })
  return { z, zUUID: z.guid(), ApiError: { forbidden: fail(403), badRequest: fail(400), notFound: fail(404) },
    withApi: (config: any, handler: (context: any) => unknown) => Object.assign((context: any) => handler(context), { config }) }
})
vi.mock('@/lib/db/with-rls-context', () => ({ withRLSContext: m.context }))
vi.mock('@/lib/finance/require-live-financial-mandate', () => ({ requireLiveFinancialMandate: m.mandate }))
vi.mock('@/lib/audit/atomic-audit', () => ({ persistAtomicAudit: m.audit }))
import { DATA_SOURCES } from '@/lib/report-executor'
import { POST } from '../reports/field-grants/route'

const post = POST as unknown as ((context: any) => Promise<any>) & { config: { body: { safeParse: (value: unknown) => { success: boolean; data?: any; error?: { issues: { path: unknown[] }[] } } } } }
const source = DATA_SOURCES.find((candidate) => candidate.table !== 'organization_members') ?? DATA_SOURCES[0]
const grant = () => ({ principalUserId: 'recipient', dataSourceId: source.id, purpose: 'Annual audit', allowedFields: [`${source.table}.${source.fields[0].column}`],
  allowedClasses: ['operational'], approvalReference: 'Motion 12', expiresAt: new Date(Date.now() + 86_400_000).toISOString() })

beforeEach(() => {
  vi.clearAllMocks()
  m.values.mockReturnValue({ returning: async () => [{ id: 'grant-1' }] })
  m.context.mockImplementation(async (_identity: unknown, run: (tx: unknown) => unknown) => run({ insert: () => ({ values: m.values }) }))
})

describe('report field grant purpose', () => {
  it.each([['absent', undefined], ['blank', '   '], ['too short', 'ab'], ['too long', 'x'.repeat(101)], ['not text', 7]])('refuses a grant whose purpose is %s', (_name, purpose) => {
    const parsed = post.config.body.safeParse({ ...grant(), purpose })
    expect(parsed.success).toBe(false)
    expect(parsed.error?.issues.map((issue) => issue.path[0])).toEqual(['purpose'])
  })
  it('stores and audits the stated purpose after the approver proves a live mandate', async () => {
    const parsed = post.config.body.safeParse(grant())
    expect(parsed.success).toBe(true)
    await post({ organizationId: ORG, userId: 'approver', body: parsed.data })
    expect(m.values).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ORG, purpose: 'Annual audit', approvedBy: 'approver' }))
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'report.field_grant.issue', details: expect.objectContaining({ purpose: 'Annual audit' }) }))
    expect(m.mandate.mock.invocationCallOrder[0]).toBeLessThan(m.values.mock.invocationCallOrder[0])
  })
  it('never lets an approver grant fields to themselves', async () => {
    await expect(post({ organizationId: ORG, userId: 'recipient', body: grant() })).rejects.toMatchObject({ status: 403 })
    expect(m.context).not.toHaveBeenCalled()
  })
})
