import { beforeEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ userId: 'admin' as string | null, lookups: 0, executed: vi.fn() }))

// The remembered answer, exactly as entra/server.ts keeps it.
vi.mock('../entra/server', async () => {
  const { resolveActorOnce } = await import('../actor-resolution')
  return {
    auth: () => resolveActorOnce('auth', async () => {
      state.lookups++
      return { userId: state.userId, identityProvider: 'nzila-password' }
    }, (result) => result.userId !== null),
  }
})
vi.mock('@nzila/db/auth-client', () => ({ executeAuthContext: state.executed, lockInviterAuthority: vi.fn() }))

const { auth } = await import('../entra/server')
const { withActorResolution } = await import('../actor-resolution')
const { withAuthenticatedAuthContext, withTenantAuthContext } = await import('../auth-db')
const { suspendUser } = await import('../lifecycle/service')

beforeEach(() => {
  state.userId = 'admin'; state.lookups = 0; state.executed.mockReset()
})

it.each([
  ['tenant administration', () => withTenantAuthContext('admin', 'org', async () => 'written')],
  ['own identity', () => withAuthenticatedAuthContext('admin', async () => 'written')],
  ['account suspension', () => suspendUser('someone', 'admin')],
])('refuses %s when the session is revoked after the request was admitted', async (_name, write) => {
  await withActorResolution(async () => {
    expect((await auth()).userId).toBe('admin')
    state.userId = null
    expect((await auth()).userId).toBe('admin')
    await expect(write()).rejects.toThrow(/Authenticated/)
  })
  expect(state.lookups).toBe(2)
  expect(state.executed).not.toHaveBeenCalled()
})
