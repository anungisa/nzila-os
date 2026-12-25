import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const ports = vi.hoisted(() => ({ identity: vi.fn(), scope: vi.fn(), audit: vi.fn(), db: vi.fn(), suspended: vi.fn() }))
vi.mock('@/lib/api-auth-guard', async (original) => ({ ...(await original<typeof import('@/lib/api-auth-guard')>()), getCurrentUser: ports.identity }))
vi.mock('@/lib/auth/office-standing', () => ({ officesSuspended: ports.suspended }))
vi.mock('@/lib/db/with-rls-context', () => ({ withRLSContext: ports.scope, withSystemContext: vi.fn(), validateRLSContext: vi.fn() }))
vi.mock('@/db/db', () => ({ db: new Proxy({}, { get: () => ports.db }) }))
vi.mock('@/lib/audit/atomic-audit', () => ({ persistAtomicAudit: ports.audit }))
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))

const ORG = '11111111-1111-4111-8111-111111111111'
const BATCH = '22222222-2222-4222-8222-222222222222'
const send = async () => (await import('../admin/ingest/retry/route')).POST(new NextRequest('http://localhost/api/admin/ingest/retry', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ batch_id: BATCH }),
}))

beforeEach(() => {
  vi.clearAllMocks()
  ports.suspended.mockResolvedValue(false)
  ports.scope.mockImplementation(async (_scope: unknown, work: (tx: unknown) => unknown) => work({}))
})

describe('POST /api/admin/ingest/retry', () => {
  it('answers 501 to an administrator and queues nothing, since nothing would process the queue', async () => {
    ports.identity.mockResolvedValue({ id: 'admin-1', role: 'admin', organizationId: ORG })
    const response = await send()
    expect(response.status).toBe(501)
    expect(JSON.stringify(await response.json())).toContain('imported again from their source file')
    expect(ports.audit).not.toHaveBeenCalled()
    expect(ports.db).not.toHaveBeenCalled()
  })

  it.each([['steward', 403], [null, 401]] as const)('still refuses %s before saying anything about the capability', async (role, status) => {
    ports.identity.mockResolvedValue(role ? { id: 'someone', role, organizationId: ORG } : null)
    expect((await send()).status).toBe(status)
  })
})
