// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ProgrammeReviewPanel } from './programme-review-panel'

const id = '11111111-1111-4111-8111-111111111112'
const scope = vi.hoisted(() => ({ actorId: 'operator-1' as string | null }))
vi.mock('@/lib/hooks/use-canonical-actor-scope', () => ({
  useCanonicalActorScope: (organizationId: string) => ({ actorId: scope.actorId, organizationId, key: `${organizationId}:${scope.actorId}` }),
}))
const identity = { organizationId: '22222222-2222-4222-8222-222222222222', userId: 'operator-1' }
const row = { id, reason: 'Synthetic institutional exit', effective_at: '2026-12-11 14:00:00+00', phase: 'delivered',
  manifest: { gaps: ['row_visibility_bounded_by_tenant_rls'] } }
const verification = { programmeId: id, phase: 'delivered', export: { parts: 4, partsVerified: 4, contentBound: true, receiptBound: true },
  liveHolds: 2, externalTransferVerified: false, disposalAuthorizedNow: false, deletionExecutedByProduct: false,
  revocationBlockers: ['complete_organization_export_unverified', 'governed_obligations_unverified'], residualTenantPlaneAccess: { support_grants: 1 },
  decisionProofs: { state: 'observed', registeredPending: 0, registeredProcessing: 0, registeredQuarantined: 3, legacyReferences: 8 } }
const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data }))
afterEach(() => { cleanup(); vi.unstubAllGlobals(); scope.actorId = 'operator-1' })

it.each([
  ['en', 'Load exit programmes', 'Verify programme', 'Content acknowledgment verified; external transfer not verified', 'Governed obligations unverified', 'Quarantined proofs:'],
  ['fr', 'Charger les programmes de sortie', 'Vérifier le programme', 'Accusé de réception du contenu vérifié; transfert externe non vérifié', 'Obligations régies non vérifiées', 'Preuves mises en quarantaine:'],
] as const)('shows only bounded exit verification and open requirements (%s)', async (locale, load, verify, receiptText, unresolved, quarantined) => {
  const fetch = vi.fn().mockResolvedValueOnce(ok({ programmes: [row] })).mockResolvedValueOnce(ok({ programme: row, verification }))
  vi.stubGlobal('fetch', fetch)
  render(<ProgrammeReviewPanel identity={identity} locale={locale} />)
  fireEvent.click(screen.getByRole('button', { name: load }))
  fireEvent.click(await screen.findByRole('button', { name: `${verify}: ${row.reason}` }))
  expect(await screen.findByText(receiptText)).toBeInTheDocument()
  expect(screen.getByText(unresolved)).toBeInTheDocument()
  expect(screen.getByText(quarantined).nextElementSibling).toHaveTextContent('3')
  expect(screen.getByText('8')).toBeInTheDocument()
  expect(screen.getByText(/4\/4/)).toBeInTheDocument()
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/admin/tenant-exit/programmes', `/api/admin/tenant-exit/programmes/${id}`])
  expect(fetch.mock.calls.every(([, init]) => !init.method || init.method === 'GET')).toBe(true)
})

it('shows absent proof inventory as unavailable rather than zero obligations', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(ok({ programmes: [row] }))
    .mockResolvedValueOnce(ok({ programme: row, verification: { ...verification, decisionProofs: { state: 'registry_unavailable' } } })))
  render(<ProgrammeReviewPanel identity={identity} locale="en" />)
  fireEvent.click(screen.getByRole('button', { name: 'Load exit programmes' }))
  fireEvent.click(await screen.findByRole('button', { name: `Verify programme: ${row.reason}` }))
  expect(await screen.findByText('Decision proof registry was not available for review.')).toBeInTheDocument()
  expect(screen.queryByText('Pending proofs:')).not.toBeInTheDocument()
})

it('clears the rendered workspace and aborts an old operator scope before its response arrives', async () => {
  const pending = Promise.withResolvers<Response>()
  const fetch = vi.fn(() => pending.promise)
  vi.stubGlobal('fetch', fetch)
  const ui = render(<ProgrammeReviewPanel identity={identity} locale="en" />)
  fireEvent.click(screen.getByRole('button', { name: 'Load exit programmes' }))
  scope.actorId = null
  ui.rerender(<ProgrammeReviewPanel identity={identity} locale="en" />)
  await act(async () => { pending.resolve(ok({ programmes: [row] })) })
  expect(screen.queryByText(row.reason)).not.toBeInTheDocument()
})
