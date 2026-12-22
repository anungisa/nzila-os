import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/services/member-access-revocation-service', () => ({ revokeMemberAccess: vi.fn() }))

const { memberAccessRevoker } = await import('../member-revocation')

describe('tenant exit member revocation through the auth plane', () => {
  it('offboards every membership through revokeMemberAccess and counts one whose auth membership stayed live as remaining', async () => {
    const tx = { execute: vi.fn().mockResolvedValue({ rows: [{ id: 'm1', user_id: 'u1' }, { id: 'm2', user_id: 'u2' }, { id: 'm3', user_id: 'actor' }] }) }
    const revoke = vi.fn(async (input: { authUserId: string }) => ({ success: true, sessionsRevoked: true,
      authMembershipDisabled: input.authUserId !== 'u2', intentRecorded: true, localStatusUpdated: true }))
    const result = await memberAccessRevoker(tx as never, revoke as never)('org-1', 'actor')
    expect(result).toEqual({ live: 3, remaining: 1 })
    expect(revoke.mock.calls.map(([input]) => input)).toEqual([
      { membershipId: 'm1', authUserId: 'u1', organizationId: 'org-1', newLocalStatus: 'inactive', sessionScope: 'organization', actorUserId: 'actor' },
      { membershipId: 'm2', authUserId: 'u2', organizationId: 'org-1', newLocalStatus: 'inactive', sessionScope: 'organization', actorUserId: 'actor' },
      { membershipId: 'm3', authUserId: 'actor', organizationId: 'org-1', newLocalStatus: 'inactive', sessionScope: 'organization', actorUserId: 'actor' },
    ])
  })
})
