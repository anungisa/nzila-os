/** Ingress transport port: canonical request establishment/retention and identity propagation only.
 * Actual bearer/session/SQL authority is covered by separate native tests, not fabricated here. */
import { beforeEach, it, expect, vi } from 'vitest'
import { Children, isValidElement } from 'react'
import { TenantExitPanel } from '@/components/tenant-exit/tenant-exit-panel'
import { ProgrammeReviewPanel } from '@/components/tenant-exit/programme-review-panel'
const state = vi.hoisted(() => ({
  active: false,
  deny: false,
  canReviewProgramme: false,
  contexts: 0,
  commits: 0,
  calls: [] as string[],
  canonical: 'canonical-account:111',
  provider: 'entra-provider-subject:999',
  org: '11111111-1111-4111-8111-111111111111',
  denial: new Error('canonical request refused'),
}))
vi.mock('@/lib/auth/canonical-context', () => ({
  withCanonicalApiContext: async (work: () => Promise<unknown>) => {
    state.contexts++
    if (state.deny) throw state.denial
    state.active = true
    try {
      return await work()
    } finally {
      state.active = false
    }
  },
}))
vi.mock('@/lib/cases/case-authorization', () => ({
  getCaseActor: async () => {
    if (!state.active) throw Error('Identity read outside canonical request')
    return { userId: state.canonical, organizationId: state.org, role: 'steward' }
  },
  caseAuthorizationResponse: () => null,
}))
vi.mock('@/lib/api/authorization-denial', () => ({
  authorizationDenialResponse: (error: unknown) =>
    error === state.denial
      ? new Response(JSON.stringify({ error: 'unauthenticated' }), { status: 401 })
      : null,
}))
vi.mock('@/lib/db/with-rls-context', () => ({
  withRLSContext: async (work: (tx: unknown) => Promise<unknown>) => {
    if (!state.active) throw Error('Bridge ended before transaction')
    const value = await work({})
    await Promise.resolve()
    if (!state.active) throw Error('Bridge ended before commit')
    state.commits++
    return value
  },
}))
vi.mock('@/services/platform-economics/entitlement-guard', () => ({
  requireEntitlement: async () => undefined,
}))
vi.mock('@/components/tenant-exit/tenant-exit-panel', () => ({ TenantExitPanel: () => null }))
vi.mock('@/components/tenant-exit/programme-review-panel', () => ({ ProgrammeReviewPanel: () => null }))
vi.mock('@/lib/api-auth-guard', () => ({ hasMinRole: async (role: string) => {
  if (!state.active) throw Error('Programme authority read outside canonical request')
  if (role !== 'admin') throw Error('Unexpected programme review authority')
  return state.canReviewProgramme
} }))
vi.mock('@/lib/tenant-exit/candidates', () => ({
  exitCandidateCursorSchema: { parse: (v: unknown) => v },
  tenantExitCandidatesIn: async (_tx: unknown, actor: { userId: string }) => {
    state.calls.push(actor.userId)
    return { items: [], nextCursor: null }
  },
}))
vi.mock('@/lib/tenant-exit/service', () => {
  const call = async (_tx: unknown, actor: { userId: string }) => {
    state.calls.push(actor.userId)
    return { id: '22222222-2222-4222-8222-222222222222' }
  }
  return {
    TenantExitError: class extends Error {},
    createTenantExitRequestIn: call,
    listTenantExitRequestsIn: call,
    getTenantExitRequestIn: call,
    prepareTenantExitArtifactIn: call,
    acknowledgeTenantExitTransferIn: call,
    cancelTenantExitRequestIn: call,
    downloadTenantExitArtifactIn: async (_tx: unknown, actor: { userId: string }) => {
      state.calls.push(actor.userId)
      return {
        bytes: Buffer.from('{}'),
        artifactId: '22222222-2222-4222-8222-222222222222',
        sha256: 'a'.repeat(64),
        downloadToken: 'b'.repeat(64),
      }
    },
  }
})
import { GET as candidates } from '@/app/api/tenant-exit/candidates/route'
import { GET as list, POST as create } from '@/app/api/tenant-exit/requests/route'
import { GET as read } from '@/app/api/tenant-exit/requests/[id]/route'
import { POST as prepare } from '@/app/api/tenant-exit/requests/[id]/prepare/route'
import { GET as artifact } from '@/app/api/tenant-exit/requests/[id]/artifact/route'
import { POST as receipt } from '@/app/api/tenant-exit/requests/[id]/receipt/route'
import { POST as cancel } from '@/app/api/tenant-exit/requests/[id]/cancel/route'
import Page from '@/app/[locale]/dashboard/settings/tenant-exit/page'
const id = '22222222-2222-4222-8222-222222222222',
  params = { params: Promise.resolve({ id }) }
const post = (body: unknown) =>
  new Request('http://localhost/api/tenant-exit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
beforeEach(() => {
  state.active = false
  state.deny = false
  state.canReviewProgramme = false
  state.contexts = 0
  state.commits = 0
  state.calls = []
})
const methods = [
  () => candidates(new Request('http://localhost/api/tenant-exit/candidates')),
  () => list(new Request('http://localhost/api/tenant-exit/requests')),
  () =>
    create(post({ operationId: id, reason: 'Canonical fixture', cases: [{ kind: 'claim', id }] })),
  () => read(new Request('http://localhost/api/tenant-exit/requests/' + id), params),
  () => prepare(post({}), params),
  () =>
    artifact(new Request('http://localhost/api/tenant-exit/requests/' + id + '/artifact'), params),
  () =>
    receipt(
      post({
        artifactId: id,
        sha256: 'a'.repeat(64),
        bytes: 2,
        confirmation: 'downloaded_and_digest_verified',
        downloadToken: 'b'.repeat(64),
      }),
      params,
    ),
  () => cancel(post({}), params),
]
it.each(methods)(
  'keeps the canonical account bridge through identity lookup, work and commit for every ingress',
  async (invoke) => {
    const response = await invoke()
    expect(response.status).toBeLessThan(300)
    expect(state.contexts).toBe(1)
    expect(state.commits).toBe(1)
    expect(state.calls).toEqual([state.canonical])
    expect(state.calls).not.toContain(state.provider)
    expect(state.active).toBe(false)
  },
)
it('handles pre-callback authentication refusal without entering any business transaction', async () => {
  state.deny = true
  const response = await candidates(new Request('http://localhost/api/tenant-exit/candidates'))
  expect(response.status).toBe(401)
  expect(state.calls).toEqual([])
  expect(state.commits).toBe(0)
})
it('binds the server page identity to the same established canonical profile, never the provider subject', async () => {
  const element = await Page({ params: Promise.resolve({ locale: 'fr' }) })
  const panels = Children.toArray(element.props.children).filter(isValidElement<{ identity: unknown; locale: string }>)
  expect(panels.map(panel => panel.type)).toEqual([TenantExitPanel])
  expect(panels[0].props.identity).toEqual({ userId: state.canonical, organizationId: state.org })
  expect(panels[0].props.locale).toBe('fr')
  expect(state.contexts).toBe(1)
  expect(state.active).toBe(false)
})
it('shows programme review only under its gate and binds both panels to the canonical identity', async () => {
  state.canReviewProgramme = true
  const element = await Page({ params: Promise.resolve({ locale: 'en-CA' }) })
  const panels = Children.toArray(element.props.children).filter(isValidElement<{ identity: unknown; locale: string }>)
  expect(panels.map(panel => panel.type)).toEqual([TenantExitPanel, ProgrammeReviewPanel])
  for (const panel of panels) {
    expect(panel.props.identity).toEqual({ userId: state.canonical, organizationId: state.org })
    expect(panel.props.locale).toBe('en')
  }
  expect(state.contexts).toBe(1)
  expect(state.active).toBe(false)
})
it('returns no page content when canonical authentication is refused', async () => {
  state.deny = true
  await expect(Page({ params: Promise.resolve({ locale: 'fr' }) })).rejects.toBe(state.denial)
  expect(state.active).toBe(false)
  expect(state.commits).toBe(0)
})

const validTransfer = {
  artifactId: id,
  sha256: 'a'.repeat(64),
  bytes: 2,
  confirmation: 'downloaded_and_digest_verified',
  downloadToken: 'b'.repeat(64),
}
it.each([
  { name: 'empty object', body: {} },
  { name: 'unknown field', body: { ...validTransfer, privateNarrative: 'must not be consumed' } },
  { name: 'invalid artifact identity', body: { ...validTransfer, artifactId: 'not-a-uuid' } },
  { name: 'invalid artifact digest', body: { ...validTransfer, sha256: 'not-a-sha256' } },
  { name: 'zero bytes', body: { ...validTransfer, bytes: 0 } },
  { name: 'fractional bytes', body: { ...validTransfer, bytes: 1.5 } },
  { name: 'out-of-bound bytes', body: { ...validTransfer, bytes: 2 * 1024 * 1024 + 1 } },
  { name: 'unverified confirmation', body: { ...validTransfer, confirmation: 'downloaded' } },
  { name: 'invalid download token', body: { ...validTransfer, downloadToken: 'not-a-token' } },
])('refuses the consumed receipt body at the route boundary: $name', async ({ body }) => {
  const response = await receipt(post(body), params)
  expect(response.status).toBe(400)
  expect(await response.json()).toEqual({ error: 'Invalid tenant exit request' })
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect(state.contexts).toBe(1)
  expect(state.active).toBe(false)
  expect(state.commits).toBe(0)
  expect(state.calls).toEqual([])
})
