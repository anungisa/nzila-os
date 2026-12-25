/** A flag is readable only inside an organization's transaction: a caller that has none open gets one, and an open one is reused. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ canonical: true, active: undefined as unknown, inside: false, scopes: [] as string[] }))
vi.mock('@/lib/auth/canonical-bootstrap', () => ({ currentStateContextEnabled: () => state.canonical }))
vi.mock('@/db/tenant-context-storage', () => ({ getActiveTenantDb: () => (state.inside ? {} : state.active) }))
vi.mock('@/lib/db/with-rls-context', () => ({
  withRLSContext: async ({ organizationId }: { organizationId: string }, read: () => Promise<unknown>) => {
    state.scopes.push(organizationId)
    state.inside = true
    try { return await read() } finally { state.inside = false }
  },
}))
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }))
vi.mock('@/db/db', () => ({
  db: {
    query: {
      featureFlags: {
        // What PostgreSQL answers a role without use of the schema.
        findFirst: async () => {
          if (state.canonical && !state.inside && !state.active) throw new Error('relation "feature_flags" does not exist')
          return { name: 'f', enabled: true, type: 'boolean' }
        },
      },
    },
  },
}))

const { evaluateFeatures, isFeatureEnabled } = await import('../feature-flags')

describe('reading a feature flag', () => {
  beforeEach(() => Object.assign(state, { canonical: true, active: undefined, inside: false, scopes: [] }))

  it('opens the organization\'s own transaction for a caller that has none', async () => {
    expect(await isFeatureEnabled('f', { userId: 'u', organizationId: 'org-1' })).toBe(true)
    expect(state.scopes).toEqual(['org-1'])
  })
  it('reads several flags in one transaction', async () => {
    expect(await evaluateFeatures(['f', 'g'], { organizationId: 'org-1' })).toEqual({ f: true, g: true })
    expect(state.scopes).toEqual(['org-1'])
  })
  it('reuses a transaction that is already open, and opens none in the legacy lineage', async () => {
    state.active = {}
    expect(await isFeatureEnabled('f', { organizationId: 'org-1' })).toBe(true)
    Object.assign(state, { canonical: false, active: undefined })
    expect(await isFeatureEnabled('f', { organizationId: 'org-1' })).toBe(true)
    expect(state.scopes).toEqual([])
  })
  it('stays off when no organization is named', async () => {
    expect(await isFeatureEnabled('f', {})).toBe(false)
  })
})
