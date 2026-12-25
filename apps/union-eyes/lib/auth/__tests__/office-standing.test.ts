/**
 * UEQ-GOV-20: while a member's offices are suspended, their title opens nothing above membership, whichever gate asks: a route
 * wrapper, a page or handler that calls hasRole/hasMinRole, a user context whose roles are compared, or a decision that reads the
 * live role inside its own transaction.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ context: vi.fn(), suspended: vi.fn(), rls: vi.fn(), audit: vi.fn(), scope: null as unknown }))
vi.mock('@/lib/auth/canonical-context', () => ({
  getCanonicalLocalActor: async () => null,
  getCanonicalOrganizationContext: mocks.context,
}))
vi.mock('@/lib/auth/canonical-request-scope', () => ({ currentCanonicalRequest: () => mocks.scope }))
vi.mock('@nzila/platform-auth/entra/server', () => ({ auth: async () => ({ userId: 'officer-1' }), currentUser: async () => null }))
vi.mock('@/db/db', () => ({ db: {} }))
vi.mock('@/lib/db/with-rls-context', () => ({ withRLSContext: mocks.rls, withSystemContext: vi.fn() }))
vi.mock('@/lib/organization-utils', () => ({ getOrganizationIdForUser: async () => ORG }))
vi.mock('@/lib/governed-matters/office-suspension', () => ({ officeSuspendedIn: mocks.suspended }))
vi.mock('@/lib/audit-logger', async (original) => ({ ...(await original<typeof import('@/lib/audit-logger')>()), auditLog: mocks.audit }))
vi.mock('@nzila/platform-auth/invites', () => ({ canManageOrganizationInvites: async () => true }))
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }))

import { NextRequest, NextResponse } from 'next/server'
import { getUserContext, getUserContextForOrganization, getUserRole, hasMinRole, hasRole, hasRoleInOrganization, requireApiAuth, withRoleAuth } from '@/lib/api-auth-guard'
import { getUserRole as rbacRole } from '../rbac-server'
import { UserRole } from '../roles'
import { exercisableRole, officesSuspended } from '../office-standing'
import { mayManageInvitations } from '@/lib/members/invitation-authority'
import { liveMembershipRoleIn } from '@/lib/authority/store/live-membership-role'

const ORG = '33333333-3333-4333-8333-333333333333'
const tx = { tenant: true }
const officer = { userId: 'officer-1', organizationId: ORG, email: 'o@example.invalid', firstName: 'O', lastName: 'F', isSystemAdmin: false, role: 'president' }
const request = () => new NextRequest('http://localhost/api/anything', { method: 'POST' })

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('UE_CANONICAL_BOOTSTRAP_V2', '1')
  mocks.scope = null
  mocks.context.mockResolvedValue({ ...officer })
  mocks.rls.mockImplementation(async (_context: unknown, operation: (own: unknown) => Promise<unknown>) => operation(tx))
  mocks.suspended.mockResolvedValue(false)
  mocks.audit.mockResolvedValue(undefined)
})
afterEach(() => vi.unstubAllEnvs())

describe('a suspended officer', () => {
  beforeEach(() => mocks.suspended.mockResolvedValue(true))

  it('passes no title gate above membership, and still passes a member one', async () => {
    for (const role of ['steward', 'officer', 'president']) {
      expect(await hasRole(role), role).toBe(false)
      expect(await hasMinRole(role), role).toBe(false)
      expect(await hasRoleInOrganization(ORG, role, 'officer-1'), role).toBe(false)
    }
    expect(await hasRole('member')).toBe(true)
    expect(await hasMinRole('member')).toBe(true)
    expect(await hasRoleInOrganization(ORG, 'member', 'officer-1')).toBe(true)
  })

  it('is refused by a role-wrapped route, whose handler never runs', async () => {
    const handler = vi.fn(async () => NextResponse.json({ ok: true }))
    expect((await withRoleAuth('steward', handler)(request(), {} as never)).status).toBe(403)
    expect(handler).not.toHaveBeenCalled()
  })

  it('has the roles and permissions of a member wherever code compares them itself', async () => {
    expect((await getUserContext())?.roles).toEqual(['member'])
    expect((await getUserContextForOrganization(ORG))?.roles).toEqual(['member'])
    expect(await getUserRole('officer-1', ORG)).toBe('member')
    expect(await rbacRole('officer-1', ORG)).toBe('member')
    await expect(requireApiAuth({ roles: ['president'] })).rejects.toThrow(/Forbidden/)
  })

  it('manages no invitation or matching profile, though the live membership still says administrator', async () => {
    expect(await mayManageInvitations('officer-1', ORG)).toBe(false)
    mocks.suspended.mockResolvedValue(false)
    expect(await mayManageInvitations('officer-1', ORG)).toBe(true)
  })

  it('has no live office inside a decision\'s own transaction', async () => {
    const row = { user_id: 'officer-1', organization_id: ORG, role: 'president', member_active: true, user_active: true, lifecycle_state: 'active' }
    const own = { execute: vi.fn(async () => [row]) }
    expect(await liveMembershipRoleIn(own as never, ORG, 'officer-1')).toBe('member')
    expect(mocks.suspended).toHaveBeenCalledWith(own, ORG, 'officer-1')
    expect(mocks.rls).not.toHaveBeenCalled()
  })
})

describe('the title after reinstatement, and people it does not concern', () => {
  it('opens every gate again', async () => {
    expect(await hasMinRole('officer')).toBe(true)
    expect(await hasRoleInOrganization(ORG, 'officer', 'officer-1')).toBe(true)
    expect((await getUserContext())?.roles).toEqual(['president'])
    expect(await rbacRole('officer-1', ORG)).toBe('president')
    expect((await withRoleAuth('steward', async () => NextResponse.json({ ok: true }))(request(), {} as never)).status).toBe(200)
  })

  it('asks nothing about a member, a platform administrator or an unmet requirement', async () => {
    expect(await officesSuspended({ ...officer, role: 'member' })).toBe(false)
    expect(await officesSuspended({ ...officer, role: 'app_owner', isSystemAdmin: true })).toBe(false)
    mocks.context.mockResolvedValue({ ...officer, role: 'steward' })
    expect(await hasMinRole('president')).toBe(false)
    expect(mocks.suspended).not.toHaveBeenCalled()
  })

  it('asks about UserRole.CLERK, whose office ranks with membership in the generic guards', async () => {
    mocks.suspended.mockResolvedValue(true)
    expect(await exercisableRole({ ...officer, role: UserRole.CLERK })).toBe('member')
  })
})

describe('a standing that cannot be read', () => {
  it('is never permission', async () => {
    mocks.suspended.mockRejectedValue(new Error('unreadable'))
    await expect(hasMinRole('steward')).rejects.toThrow('unreadable')
    await expect(getUserContext()).rejects.toThrow('unreadable')
    expect(await hasRoleInOrganization(ORG, 'steward', 'officer-1')).toBe(false)
  })

  it('is read once for one request, and asked again after a failed read', async () => {
    mocks.scope = { profile: { ...officer }, active: true }
    mocks.suspended.mockRejectedValueOnce(new Error('unreadable'))
    await expect(hasMinRole('steward')).rejects.toThrow('unreadable')
    expect(await hasMinRole('steward')).toBe(true)
    expect(await hasMinRole('officer')).toBe(true)
    expect(mocks.suspended).toHaveBeenCalledTimes(2)
    mocks.scope = { profile: { ...officer }, active: true }
    mocks.suspended.mockResolvedValue(true)
    expect(await hasMinRole('officer')).toBe(false)
  })
})

// UEQ-SEC-05
describe('the audit record of a role-wrapped route', () => {
  it('records a success only for an answer that is one', async () => {
    const answer = (status: number) => withRoleAuth('officer', async () => NextResponse.json({}, { status }))(request(), {} as never)
    for (const status of [400, 403, 413, 429, 500, 503]) expect((await answer(status)).status).toBe(status)
    expect(mocks.audit).not.toHaveBeenCalled()
    await answer(200)
    expect(mocks.audit).toHaveBeenCalledTimes(1)
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'success', action: 'post', userId: 'officer-1' }))
  })
})
