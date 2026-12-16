// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { webcrypto } from 'node:crypto'
import '@testing-library/jest-dom/vitest'
import { TenantExitPanel } from './tenant-exit-panel'
import { TENANT_EXIT_BOUNDARIES } from '@/lib/tenant-exit/contract'
const download = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('@/lib/tenant-exit/client', async original => ({ ...(await original<typeof import('@/lib/tenant-exit/client')>()), downloadExitArtifactInParts: download.run }))
const scope = vi.hoisted(() => ({ org: '11111111-1111-4111-8111-111111111111' }))
vi.mock('@/contexts/organization-context', () => ({ useOrganizationId: () => scope.org }))
const org = '11111111-1111-4111-8111-111111111111',
  otherOrg = '22222222-2222-4222-8222-222222222222',
  caseId = '33333333-3333-4333-8333-333333333333',
  id = '44444444-4444-4444-8444-444444444444',
  identity = { organizationId: org, userId: 'canonical-actor' }
const json = (value: unknown) =>
  new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })
function view(operationId: string) {
  return {
    id,
    ...identity,
    operationId,
    reason: 'Controlled export',
    cases: [{ kind: 'claim', id: caseId }],
    status: 'requested',
    revision: 0,
    institutionDisposition: 'blocked_missing_adopted_controller_retention_holds',
    blockReason: null,
    artifactId: null,
    transfer: null,
    createdAt: '2026-11-30T00:00:00.000001Z',
    updatedAt: '2026-11-30T00:00:00.000001Z',
    boundaries: TENANT_EXIT_BOUNDARIES,
  }
}
function install(post?: (body: Record<string, unknown>) => Promise<Response>) {
  const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') return post ? post(JSON.parse(String(init.body))) : json({})
    return String(url).includes('/candidates')
      ? json({
          items: [{ id: caseId, claimNumber: 'CASE-1', claimType: 'other' }],
          nextCursor: null,
        })
      : json({ items: [], nextCursor: null })
  })
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}
async function fill() {
  await screen.findByRole('checkbox', { name: 'CASE-1' })
  const user = userEvent.setup()
  await user.click(screen.getByRole('checkbox', { name: 'CASE-1' }))
  await user.type(
    screen.getByRole('textbox', { name: 'Reason for this export' }),
    'Controlled export',
  )
  return user
}
beforeEach(() => {
  scope.org = org
  sessionStorage.clear()
  download.run.mockReset()
  vi.stubGlobal('crypto', webcrypto)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
describe('requester-private selected-case export UI', () => {
  it('retains the exact operation/body after lost acknowledgement and resumes without a new request', async () => {
    const posts: Record<string, unknown>[] = [],
      fetcher = install(async (body) => {
        posts.push(body)
        if (posts.length === 1) throw Error('lost response after commit')
        return json(view(String(body.operationId)))
      })
    render(<TenantExitPanel identity={identity} locale="en" />)
    const user = await fill()
    await user.click(screen.getByRole('button', { name: 'Record request' }))
    await screen.findByRole('button', { name: 'Resume saved request' })
    expect(sessionStorage.length).toBe(1)
    await user.click(screen.getByRole('button', { name: 'Resume saved request' }))
    await screen.findByText('Requested')
    expect(posts).toHaveLength(2)
    expect(posts[1]).toEqual(posts[0])
    expect(sessionStorage.length).toBe(0)
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(2)
  })
  it('does not send any request when the recovery receipt cannot be stored', async () => {
    const fetcher = install()
    render(<TenantExitPanel identity={identity} locale="en" />)
    const user = await fill()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw Error('blocked storage')
    })
    await user.click(screen.getByRole('button', { name: 'Record request' }))
    await screen.findByText('Session storage is unavailable. No request was sent.')
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0)
  })
  it('refuses a foreign response and keeps the pending operation', async () => {
    install(async (body) => json({ ...view(String(body.operationId)), organizationId: otherOrg }))
    render(<TenantExitPanel identity={identity} locale="en" />)
    const user = await fill()
    await user.click(screen.getByRole('button', { name: 'Record request' }))
    await screen.findByRole('button', { name: 'Resume saved request' })
    expect(sessionStorage.length).toBe(1)
    expect(screen.queryByText('Requested')).not.toBeInTheDocument()
  })
  it('clears stale data when the active organization switches and admits no new calls in that scope', async () => {
    const fetcher = install()
    const mounted = render(<TenantExitPanel identity={identity} locale="en" />)
    await screen.findByRole('checkbox', { name: 'CASE-1' })
    scope.org = otherOrg
    mounted.rerender(<TenantExitPanel identity={identity} locale="en" />)
    await screen.findByText('The active organization changed. Reload this page to continue.')
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    const calls = fetcher.mock.calls.length
    await waitFor(() => expect(fetcher.mock.calls.length).toBe(calls))
  })
  it('shows truthful partial and blocked boundaries in French', async () => {
    install()
    render(<TenantExitPanel identity={identity} locale="fr" />)
    expect(
      screen.getByRole('heading', { name: 'Exporter les dossiers sélectionnés' }),
    ).toBeVisible()
    expect(screen.getByRole('note')).toHaveTextContent('Aucun dossier ne sera supprimé')
    await screen.findByRole('checkbox', { name: 'CASE-1' })
    expect(screen.getByRole('button', { name: 'Enregistrer la demande' })).toBeDisabled()
  })
})


function readyView() {
  return { ...view(id), status: 'partial_ready', artifactId: caseId,
    artifact: { state: 'stored_verified', id: caseId, sha256: 'a'.repeat(64), bytes: 6,
      inventory: [{ kind: 'claim', id: caseId, disposition: 'included' }], downloadRequiresCurrentCaseAuthority: true } }
}
function installReady() {
  const row = readyView()
  vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => String(url).includes('/candidates')
    ? json({ items: [], nextCursor: null })
    : String(url).endsWith('/' + id) ? json(row) : json({ items: [row], nextCursor: null })))
  const NativeURL = URL
  vi.stubGlobal('URL', class extends NativeURL { static createObjectURL = vi.fn(() => 'blob:owned-export'); static revokeObjectURL = vi.fn() })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
}
it.each(['en', 'fr'] as const)('retains a failed download checkpoint and provides accessible resume controls in %s', async locale => {
  installReady()
  const progress = { organizationId: org, userId: identity.userId, requestId: id, artifactId: caseId, sha256: 'a'.repeat(64),
    totalBytes: 6, offset: 3, chunks: [new Uint8Array([1,2,3])], checkpoint: { nextOffset: 3 } }
  download.run.mockImplementationOnce(async (_row, _signal, prior, update) => { expect(prior).toBeNull(); update(progress); throw Error('owned interrupted download') })
  download.run.mockImplementationOnce(async (_row, _signal, prior) => {
    expect(prior).toEqual(progress)
    return { bytes: new Uint8Array([1,2,3,4,5,6]), receipt: { artifactId: caseId, sha256: 'a'.repeat(64), bytes: 6, confirmation: 'downloaded_and_digest_verified', downloadToken: 'b'.repeat(64) } }
  })
  render(<TenantExitPanel identity={identity} locale={locale} />)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: locale === 'en' ? 'Download and verify' : 'Télécharger et vérifier' }))
  const resume = await screen.findByRole('button', { name: locale === 'en' ? 'Resume download and verify' : 'Reprendre le téléchargement et vérifier' })
  expect(screen.getByRole('progressbar', { name: locale === 'en' ? 'Verified download progress' : 'Progression du téléchargement vérifiée' })).toHaveAttribute('value', '3')
  expect(sessionStorage.length).toBe(0)
  await user.click(resume)
  await screen.findByRole('button', { name: locale === 'en' ? 'I saved this verified file' : 'J’ai sauvegardé ce fichier vérifié' })
  expect(download.run).toHaveBeenCalledTimes(2)
})
it.each(['organization', 'principal'] as const)('aborts a changed %s download, erases retained progress and ignores its late response', async kind => {
  installReady()
  let release!: () => void
  const blocked = new Promise<void>(resolve => { release = resolve })
  let signal: AbortSignal | undefined
  download.run.mockImplementation(async (_row, current: AbortSignal, _prior, update) => {
    signal = current
    update({ totalBytes: 6, offset: 3, chunks: [], checkpoint: {} })
    await blocked
    return { bytes: new Uint8Array([1]), receipt: { artifactId: caseId } }
  })
  const rendered = render(<TenantExitPanel identity={identity} locale="en" />)
  await userEvent.setup().click(await screen.findByRole('button', { name: 'Download and verify' }))
  await screen.findByRole('progressbar')
  if (kind === 'organization') {
    scope.org = otherOrg
    rendered.rerender(<TenantExitPanel identity={identity} locale="en" />)
    await screen.findByText('The active organization changed. Reload this page to continue.')
  } else rendered.rerender(<TenantExitPanel identity={{ ...identity, userId: 'second-canonical-user' }} locale="en" />)
  await waitFor(() => expect(signal?.aborted).toBe(true))
  await act(async () => release())
  await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument())
  expect(screen.queryByRole('button', { name: 'I saved this verified file' })).not.toBeInTheDocument()
  expect(URL.createObjectURL).not.toHaveBeenCalled()
})


it('pauses an active part request and retains the last verified prefix for an explicit retry', async () => {
  installReady()
  let signal: AbortSignal | undefined
  download.run.mockImplementation(async (_row, current: AbortSignal, _prior, update) => {
    signal = current
    update({ totalBytes: 6, offset: 3, chunks: [], checkpoint: {} })
    await new Promise((_resolve, reject) => current.addEventListener('abort', () => reject(new DOMException('paused', 'AbortError')), { once: true }))
  })
  render(<TenantExitPanel identity={identity} locale="en" />)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Download and verify' }))
  await user.click(await screen.findByRole('button', { name: 'Pause download' }))
  expect(signal?.aborted).toBe(true)
  await waitFor(() => expect(screen.getByRole('button', { name: 'Resume download and verify' })).toBeEnabled())
  expect(screen.getByRole('progressbar')).toHaveAttribute('value', '3')
  expect(screen.queryByRole('button', { name: 'I saved this verified file' })).not.toBeInTheDocument()
})
