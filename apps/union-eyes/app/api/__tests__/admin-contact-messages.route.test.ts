/** GET /api/admin/contact-messages: visitors' personal data, for platform staff only. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const m = vi.hoisted(() => ({ authority: vi.fn(), list: vi.fn() }))
vi.mock('@/lib/api/framework', async () => (await import('./support/with-api-stub')).frameworkModule)
vi.mock('@/lib/platform/platform-staff', () => ({ requirePlatformStaffAuthority: m.authority }))
vi.mock('@/lib/contact/submissions', () => ({ listContactMessages: m.list }))

const { caller, declared, resetCaller } = await import('./support/with-api-stub')
const { GET } = await import('../admin/contact-messages/route')
const get = (query = '') => GET(new NextRequest(`http://localhost/api/admin/contact-messages${query}`), { params: Promise.resolve({}) } as never)

describe('GET /api/admin/contact-messages', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetCaller()
    caller.role = 'platform_lead'
    m.authority.mockResolvedValue(undefined)
    m.list.mockResolvedValue({ messages: [], more: false })
  })

  it('asks for the platform authority before it reads anything', async () => {
    m.authority.mockRejectedValue(Object.assign(new Error('refused'), { status: 403, statusCode: 403 }))
    await get().catch(() => undefined)
    expect(m.authority).toHaveBeenCalledWith(expect.objectContaining({ userId: caller.userId }), 'platform.pilot.manage')
    expect(m.list).not.toHaveBeenCalled()
  })

  it('reads one page, after the last message of the page before', async () => {
    await get()
    expect(m.list).toHaveBeenLastCalledWith({ limit: 50, before: undefined })
    const id = '11111111-1111-4111-8111-111111111111'
    await get(`?beforeAt=2026-12-01T10:00:00.000Z&beforeId=${id}`)
    expect(m.list).toHaveBeenLastCalledWith({ limit: 50, before: { receivedAt: new Date('2026-12-01T10:00:00.000Z'), id } })
  })

  it('is closed to every role of a customer organization, and runs outside the tenant transaction', async () => {
    caller.role = 'admin'
    expect((await get()).status).toBe(403)
    expect(m.authority).not.toHaveBeenCalled()
    expect(declared).toEqual([expect.objectContaining({ auth: { required: true, minRole: 'platform_lead' }, rlsOrgContext: false })])
  })
})
