import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ memberships: [] as { organizationId: string; role: string }[], activeIds: [] as string[] }))
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222'

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('@nzila/platform-auth/entra/server', () => ({ auth: async () => ({ userId: 'person', identityProvider: 'entra', orgId: A }) }))
vi.mock('@nzila/platform-auth/auth-execution', () => ({
  withAuthContext: (_context: unknown, operation: () => unknown) => operation(),
  authDb: { select: () => ({ from: () => ({ where: () => ({
    limit: async () => [{ isSystemAdmin: false }],
    orderBy: async () => state.memberships.map((row, index) => ({ id: `m${index}`, userId: 'person', isPrimary: index === 0, joinedAt: null, createdAt: null, ...row })),
  }) }) }) },
}))
vi.mock('@/lib/db/with-rls-context', () => ({
  withSystemContext: (operation: (tx: unknown) => unknown) => operation({ select: () => ({ from: () => ({ where: async () =>
    state.activeIds.map(id => ({ id, name: id, slug: id, hierarchyPath: [], hierarchyLevel: 0, memberCount: 1, status: 'active', createdAt: new Date(0), updatedAt: new Date(0) })) }) }) }),
}))
import { getCanonicalOrganizationChoices } from '../canonical-organization-selection'

beforeEach(() => { state.activeIds = [A, B] })

describe('organization choices with an unselectable membership role', () => {
  it.each(['treasurer', 'app_owner', 'system_admin'])('omits only the organization whose membership role is %s', async role => {
    state.memberships = [{ organizationId: A, role: 'secretary_treasurer' }, { organizationId: B, role }]
    const choices = await getCanonicalOrganizationChoices()
    expect(choices.memberships.map(row => row.organizationId)).toEqual([A])
    expect(choices.activeOrganizationId).toBe(A)
  })
  it('never activates an omitted organization, even when it is the requested one', async () => {
    state.memberships = [{ organizationId: A, role: 'platform_lead' }, { organizationId: B, role: 'member' }]
    const choices = await getCanonicalOrganizationChoices()
    expect(choices.memberships.map(row => row.organizationId)).toEqual([B])
    expect(choices.activeOrganizationId).toBeNull()
  })
  it('still refuses a person who holds no usable role anywhere', async () => {
    state.memberships = [{ organizationId: A, role: 'treasurer' }]
    await expect(getCanonicalOrganizationChoices()).rejects.toMatchObject({ code: 'ROLE_REQUIRED' })
  })
})
