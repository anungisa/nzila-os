// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hasWorkspace } from '@/components/workspace/workspace-persona-availability'
import { getRoleLandingPath } from '@/lib/dashboard/role-experience'
import { ROLE_HIERARCHY } from '@/lib/api-auth-guard'

const session = vi.hoisted(() => ({ role: null as string | null }))
vi.mock('@nzila/platform-auth/entra/server', () => ({ auth: async () => ({ userId: 'u-1', orgId: 'org-1', orgRole: session.role }) }))
vi.mock('@/lib/auth/rbac-server', () => ({ getUserRole: async () => null }))
vi.mock('@/lib/organization-utils', () => ({ getOrganizationIdForUser: async () => 'org-1' }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`) } }))
vi.mock('@/components/workspace/workspace-shell', () => ({ WorkspaceShell: () => null }))

import WorkspacePage from './page'

const open = (role: string | null) => {
  session.role = role
  return WorkspacePage({ params: Promise.resolve({ locale: 'fr-CA' }) })
}

beforeEach(() => { session.role = null })

describe('the workspace hub', () => {
  const without = Object.keys(ROLE_HIERARCHY).filter((role) => !hasWorkspace(role))

  it('has roles for whom no section is in role', () => {
    expect(without).toEqual(expect.arrayContaining(['admin', 'bargaining_committee', 'health_safety_rep']))
  })

  it.each(['member', ...without])('sends %s, for whom no section is in role, to their own first page', async (role) => {
    await expect(open(role)).rejects.toThrow(`redirect /fr-CA${getRoleLandingPath(role)}`)
  })

  it.each(['steward', 'chief_steward'])('shows a %s the hub', async (role) => {
    await expect(open(role)).resolves.toMatchObject({ props: { role } })
  })
})
