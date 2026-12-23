import { beforeEach, describe, expect, it, vi } from 'vitest'

// A database guard's refusal reaches a route as the cause of the ORM's "Failed query" error. It is still the refusal, not a server fault.
const m = vi.hoisted(() => ({ decide: vi.fn(), openItem: vi.fn(), withApi: vi.fn() }))
vi.mock('@/lib/api/framework', async () => {
  const { ApiError } = await vi.importActual<typeof import('@/lib/api/errors')>('@/lib/api/errors')
  const { z } = await import('zod')
  return { ApiError, z, zUUID: z.guid(), withApi: m.withApi.mockImplementation((_config: unknown, handler: unknown) => handler) }
})
vi.mock('@/lib/ingestion/reconciliation', () => ({
  decideReconciliationItem: m.decide, openReconciliationItemForReview: m.openItem,
  ReconciliationError: class extends Error { constructor(readonly code: string) { super(code) } },
}))

const id = '11111111-1111-4111-8111-111111111111'
const context = { params: { id }, userId: 'reviewer', organizationId: '22222222-2222-4222-8222-222222222222',
  body: { decision: 'reject', reason: 'A synthetic reason', operation_id: '33333333-3333-4333-8333-333333333333' } }
const raised = (message: string) => Object.assign(new Error('Failed query: update ... params: secret-value'), { cause: Object.assign(new Error(message), { code: '42501' }) })

describe('import reconciliation decided by the administrator who ran the import', () => {
  beforeEach(() => vi.clearAllMocks())
  const decide = async () => {
    const route = await import('../admin/ingest/reconciliation/[id]/route')
    return (route.POST as unknown as (value: typeof context) => Promise<unknown>)(context)
  }
  it('is refused as forbidden when the database guard raised it', async () => {
    m.decide.mockRejectedValue(raised('UE_INGESTION_RECONCILIATION_REVIEWER_REQUIRED'))
    await expect(decide()).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
  it('stays a server fault for any other database error', async () => {
    m.decide.mockRejectedValue(raised('permission denied for table ue_ingestion_reconciliation_items'))
    await expect(decide()).rejects.toThrow(/^Failed query/)
  })
})
