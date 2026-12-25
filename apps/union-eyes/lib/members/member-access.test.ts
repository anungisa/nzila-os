import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  row: undefined as undefined | { id: string; userId: string; status: string; role: string },
  titles: [] as Array<{ role: string }>,
  admin: vi.fn(), revoke: vi.fn(), restore: vi.fn(),
}))
vi.mock('@/lib/db/with-rls-context', () => ({
  withRLSContext: async (_scope: unknown, run: (tx: unknown) => unknown) => run({
    select: () => ({ from: () => ({ where: () => ({ limit: async () => (h.row ? [h.row] : []) }) }) }),
  }),
}))
vi.mock('@/lib/authority/store/route-adapter', () => ({ drizzleExecutor: () => ({ query: async () => ({ rows: h.titles }) }) }))
vi.mock('@/lib/membership/lifecycle/service', () => ({ organizationMemberAdminIn: h.admin }))
vi.mock('@/lib/services/member-access-revocation-service', () => ({ revokeMemberAccess: h.revoke, reactivateMemberAccess: h.restore }))
vi.mock('@/lib/api-auth-guard', () => ({ ROLE_HIERARCHY: { member: 20, steward: 50, officer: 60, admin: 140 } }))
import { changeMemberAccess, memberAccessCommand, readMemberAccess } from './member-access'

const actor = { organizationId: '22222222-2222-4222-8222-222222222222', userId: 'admin-1' }
const ID = '11111111-1111-4111-8111-111111111111'
const row = (over: Partial<NonNullable<typeof h.row>> = {}) => ({ id: ID, userId: 'member-1', status: 'active', role: 'member', ...over })

beforeEach(() => {
  vi.clearAllMocks()
  h.row = row()
  h.titles = [{ role: 'member' }]
  h.admin.mockResolvedValue(undefined)
  h.revoke.mockResolvedValue({ success: true, errors: [] })
  h.restore.mockResolvedValue({ success: true, errors: [], dormantAuthority: 0 })
})

describe('an administrator ends and restores a member’s access', () => {
  it('ends it for this organization only, under the administrator’s name and reason', async () => {
    await expect(changeMemberAccess(actor, ID, { action: 'end', reason: 'Left the unit' })).resolves.toMatchObject({ access: 'ended' })
    expect(h.revoke).toHaveBeenCalledWith({ membershipId: ID, authUserId: 'member-1', organizationId: actor.organizationId, actorUserId: 'admin-1', reason: 'Left the unit', newLocalStatus: 'inactive', sessionScope: 'organization' })
  })

  it('refuses whoever is not the membership administrator before anything is read or changed', async () => {
    h.admin.mockRejectedValue(new Error('not an administrator'))
    await expect(readMemberAccess(actor, ID)).rejects.toThrow('not an administrator')
    await expect(changeMemberAccess(actor, ID, { action: 'end', reason: 'Left the unit' })).rejects.toThrow('not an administrator')
    expect(h.revoke).not.toHaveBeenCalled()
  })

  it('answers not found for a person outside the organization and for a malformed id', async () => {
    h.row = undefined
    await expect(changeMemberAccess(actor, ID, { action: 'end', reason: 'Left the unit' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(readMemberAccess(actor, 'x')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('never lets anyone change their own access', async () => {
    h.row = row({ userId: 'admin-1' })
    for (const action of ['end', 'restore'] as const) await expect(changeMemberAccess(actor, ID, { action, reason: 'Myself' })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(h.revoke).not.toHaveBeenCalled()
    expect(h.restore).not.toHaveBeenCalled()
  })

  it('never claims an incomplete end is done, and lets it be repeated', async () => {
    h.revoke.mockResolvedValueOnce({ success: false, errors: ['session_revocation_failed: x'] })
    await expect(changeMemberAccess(actor, ID, { action: 'end', reason: 'Left the unit' })).rejects.toMatchObject({ code: 'EXTERNAL_SERVICE_ERROR' })
    h.row = row({ status: 'inactive' })
    await expect(changeMemberAccess(actor, ID, { action: 'end', reason: 'Left the unit' })).resolves.toMatchObject({ access: 'ended' })
    expect(h.revoke).toHaveBeenCalledTimes(2)
  })

  it('restores an ordinary member, and neither an office holder nor an unknown role', async () => {
    h.row = row({ status: 'inactive' })
    await expect(changeMemberAccess(actor, ID, { action: 'restore', reason: 'Back' })).resolves.toMatchObject({ access: 'open' })
    for (const role of ['officer', 'admin', 'an unknown title']) {
      h.row = row({ status: 'inactive', role })
      await expect(changeMemberAccess(actor, ID, { action: 'restore', reason: 'Back' }), role).rejects.toMatchObject({ code: 'CONFLICT' })
    }
    expect(h.restore).toHaveBeenCalledTimes(1)
  })

  it('goes by the title access is decided on, not by the directory copy an accepted invitation leaves behind', async () => {
    h.row = row({ status: 'inactive', role: 'member' })
    h.titles = [{ role: 'admin' }]
    await expect(readMemberAccess(actor, ID)).resolves.toMatchObject({ office: true })
    await expect(changeMemberAccess(actor, ID, { action: 'restore', reason: 'Back' })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(h.restore).not.toHaveBeenCalled()
  })

  it('says what stands in the way when a restoration is refused', async () => {
    h.row = row({ status: 'inactive' })
    h.restore.mockResolvedValueOnce({ success: false, errors: ['dormant_authority_requires_disposition: 2'], dormantAuthority: 2 })
    await expect(changeMemberAccess(actor, ID, { action: 'restore', reason: 'Back' })).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('mandates') })
    h.restore.mockResolvedValueOnce({ success: false, errors: ['reactivation_transaction_failed: auth_membership_row_not_found'], dormantAuthority: 0 })
    await expect(changeMemberAccess(actor, ID, { action: 'restore', reason: 'Back' })).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('invitation') })
    h.row = row()
    await expect(changeMemberAccess(actor, ID, { action: 'restore', reason: 'Back' })).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('requires a reason and nothing else', () => {
    expect(memberAccessCommand.safeParse({ action: 'end', reason: ' ' }).success).toBe(false)
    expect(memberAccessCommand.safeParse({ action: 'end', reason: 'Left', organizationId: 'x' }).success).toBe(false)
  })
})
