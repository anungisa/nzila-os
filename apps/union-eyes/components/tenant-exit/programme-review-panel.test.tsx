// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ProgrammeReviewPanel } from './programme-review-panel'
import { EXIT_ACCESS_SURFACES } from '@/lib/tenant-exit/closure-plan-contract'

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

function closurePlan() {
  return { state: 'adopted', organizationId: identity.organizationId, programmeId: id,
    versionId: '33333333-3333-4333-8333-333333333333', contentSha256: 'a'.repeat(64),
    effectiveAt: Date.parse(row.effective_at), expiresAt: Date.parse(row.effective_at) + 86_400_000,
    terminationAuthorized: false, residualReconciliationVerified: false, disposalAuthorized: false, globalAccountTermination: false,
    plannedAccessSurfaces: EXIT_ACCESS_SURFACES.map(surface => ({ surface, handling: 'terminate' })),
    residualObligations: [{ obligationId: '44444444-4444-4444-8444-444444444444', kind: 'legal_hold',
      responsiblePrincipalId: 'institutional-custodian', handling: 'retain_and_review', reviewAt: Date.parse(row.effective_at) + 3600_000 }],
  }
}

it.each([
  ['en', 'Load exit programmes', 'Verify programme', 'Current organization-specific plan adopted', 'Accountable custodian: institutional-custodian', 'Retain and review', 'Read catalogue and current approvals'],
  ['fr', 'Charger les programmes de sortie', 'Vérifier le programme', 'Plan actuel propre à l’organisation adopté', 'Responsable de la conservation: institutional-custodian', 'Conserver et réviser', 'Lire le catalogue et les approbations actuelles'],
] as const)('shows adopted institutional handling and assigned residuals without access-changing controls in %s', async (locale, load, verify, adopted, owner, handling, readWorkbench) => {
  const fetch = vi.fn().mockResolvedValueOnce(ok({ programmes: [row] }))
    .mockResolvedValueOnce(ok({ programme: row, verification: { ...verification, closurePlan: closurePlan() } }))
  vi.stubGlobal('fetch', fetch)
  render(<ProgrammeReviewPanel identity={identity} locale={locale} />)
  fireEvent.click(screen.getByRole('button', { name: load }))
  fireEvent.click(await screen.findByRole('button', { name: `${verify}: ${row.reason}` }))
  expect(await screen.findByText(adopted)).toBeInTheDocument()
  expect(screen.getByText(owner)).toBeInTheDocument()
  expect(screen.getByText(new RegExp(handling))).toBeInTheDocument()
  expect(screen.getAllByRole('button').map(button => button.getAttribute('aria-label') ?? button.textContent)).toEqual([
    load, `${verify}: ${row.reason}`, readWorkbench,
  ])
  expect(fetch.mock.calls.every(([, init]) => !init.method || init.method === 'GET')).toBe(true)
})

it('does not turn an absent adopted plan or zero declared residuals into completed closure', async () => {
  const plan = closurePlan()
  plan.residualObligations = []
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(ok({ programmes: [row] }))
    .mockResolvedValueOnce(ok({ programme: row, verification: { ...verification, closurePlan: plan } })))
  render(<ProgrammeReviewPanel identity={identity} locale="en" />)
  fireEvent.click(screen.getByRole('button', { name: 'Load exit programmes' }))
  fireEvent.click(await screen.findByRole('button', { name: `Verify programme: ${row.reason}` }))
  expect(await screen.findByText('No residual obligations were declared. This does not establish that none remain.')).toBeInTheDocument()
  expect(screen.getByText(/Access termination and residual reconciliation remain unverified/)).toBeInTheDocument()
})

it.each(['foreign-organization', 'foreign-programme', 'asserted-execution-authority'] as const)(
  'refuses a %s closure response', async kind => {
    const plan = closurePlan()
    if (kind === 'foreign-organization') plan.organizationId = '55555555-5555-4555-8555-555555555555'
    if (kind === 'foreign-programme') plan.programmeId = '55555555-5555-4555-8555-555555555555'
    if (kind === 'asserted-execution-authority') plan.terminationAuthorized = true
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(ok({ programmes: [row] }))
      .mockResolvedValueOnce(ok({ programme: row, verification: { ...verification, closurePlan: plan } })))
    render(<ProgrammeReviewPanel identity={identity} locale="en" />)
    fireEvent.click(screen.getByRole('button', { name: 'Load exit programmes' }))
    fireEvent.click(await screen.findByRole('button', { name: `Verify programme: ${row.reason}` }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.queryByText('Current organization-specific plan adopted')).not.toBeInTheDocument()
    expect(screen.queryByText(/institutional-custodian/)).not.toBeInTheDocument()
  },
)
