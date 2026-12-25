import { describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/api-auth-guard', async (original) => ({
  ...(await original<typeof import('@/lib/api-auth-guard')>()),
  getCurrentUser: async () => ({ id: 'steward-1', role: 'steward', organizationId: '11111111-1111-4111-8111-111111111111' }),
}))
vi.mock('@/lib/auth/office-standing', () => ({ officesSuspended: async () => false }))
vi.mock('@/lib/audit/atomic-audit', () => ({ persistAtomicAudit: audit }))
const audit = vi.hoisted(() => vi.fn())
import { PATCH, POST } from '../communications/campaigns/[id]/schedule/route'

describe('scheduling a campaign', () => {
  it.each([['POST', POST], ['PATCH', PATCH]] as const)('%s answers 501 and queues nothing: no job would deliver it', async (method, handler) => {
    const id = '22222222-2222-4222-8222-222222222222'
    const response = await handler(
      new NextRequest(`http://localhost/api/communications/campaigns/${id}/schedule`, { method, body: JSON.stringify({ scheduledAt: '2026-12-31T00:00:00Z' }), headers: { 'content-type': 'application/json' } }),
      { params: Promise.resolve({ id }) },
    )
    expect(response.status).toBe(501)
    expect(await response.text()).toContain('Nothing was scheduled and nothing was sent')
    expect(audit).not.toHaveBeenCalled()
  })
})
