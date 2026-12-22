/** Actual route + withApi composition with controlled principal facts, tenant
 * transactions and domain/provider services. No native/session/kernel/provider
 * qualification is claimed by these HTTP wrapper component tests. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  user: vi.fn(), transaction: vi.fn(), retention: vi.fn(), providerCopy: vi.fn(), custody: vi.fn(),
  prepare: vi.fn(), upload: vi.fn(), verify: vi.fn(), terminate: vi.fn(), runtime: vi.fn(),
  workbench: vi.fn(), inspect: vi.fn(), queue: vi.fn(), revoke: vi.fn(), dispatch: vi.fn(), reconcile: vi.fn(),
  tx: { source: 'controlled-tenant-transaction' }, executor: { source: 'controlled-tenant-executor' },
}))
vi.mock('@/lib/api-auth-guard', async original => ({ ...await original<typeof import('@/lib/api-auth-guard')>(), getCurrentUser: h.user }))
vi.mock('@/db/db', () => ({ db: h.tx }))
// getCurrentUser is the declared principal-facts port. Its unrelated query and
// audit imports are not exercised; keep the real role hierarchy/normalizer.
vi.mock('@/db/schema', () => ({ organizationMembers: {}, organizations: {} }))
vi.mock('@/db/schema/domains/member', () => ({ users: {} }))
vi.mock('@nzila/db/schema', () => ({ authOrganizationUsers: {} }))
vi.mock('@/db/queries/enhanced-rbac-queries', () => ({ getMemberRoles: vi.fn(), getMemberHighestRoleLevel: vi.fn(), getMemberEffectivePermissions: vi.fn(), logPermissionCheck: vi.fn() }))
vi.mock('@/lib/organization-utils', () => ({ getOrganizationIdForUser: vi.fn() }))
vi.mock('@/lib/audit-logger', () => ({ AuditEventType: {}, AuditSeverity: {}, auditLog: vi.fn() }))
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }))
vi.mock('@/lib/db/with-rls-context', () => ({ withRLSContext: h.transaction, validateRLSContext: vi.fn() }))
vi.mock('@/db/tenant-context-storage', () => ({ getActiveTenantDb: () => undefined }))
vi.mock('@/lib/auth/canonical-context', () => ({ withCanonicalApiContext: (work: () => unknown) => work() }))
vi.mock('@/lib/governed-matters/office-suspension', () => ({ officeSuspendedIn: async () => false }))
vi.mock('@/lib/rate-limiter', () => ({ checkRateLimit: async () => ({ allowed: true }), createRateLimitHeaders: () => ({}), RATE_LIMITS: { DEFAULT_API_ORG: {} } }))
vi.mock('@/services/platform-economics/entitlement-guard', () => ({ requireEntitlement: vi.fn() }))
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('next/server', async original => ({ ...await original<typeof import('next/server')>(), after: vi.fn() }))
vi.mock('@/lib/authority/store/route-adapter', () => ({ drizzleExecutor: () => h.executor }))
vi.mock('@/lib/encryption', () => ({ encryptSecret: vi.fn(), decryptSecret: vi.fn() }))
vi.mock('@/lib/retention/retention-obligation', () => ({ executeRetentionObligation: h.retention, retentionObligationReadback: vi.fn() }))
vi.mock('@/lib/retention/document-provider-disposition', () => ({ executeProviderCopyDisposition: h.providerCopy }))
vi.mock('@/lib/tenant-exit/institution-residuals', () => ({ acceptInstitutionResidualCustody: h.custody }))
vi.mock('@/lib/tenant-exit/institution-runtime', () => ({ institutionExitRuntime: h.runtime }))
vi.mock('@/lib/tenant-exit/institution-transfer', () => ({ prepareInstitutionTransfer: h.prepare, uploadInstitutionTransfer: h.upload, verifyAndSettleInstitutionTransfer: h.verify }))
vi.mock('@/lib/tenant-exit/institution-termination', () => ({ terminateInstitutionAccess: h.terminate }))
vi.mock('@/lib/tenant-exit/institution-workbench', () => ({ readInstitutionWorkbench: vi.fn(), proposeInstitutionWorkbench: h.workbench, inspectInstitutionWorkbenchDocument: h.inspect }))
vi.mock('@/lib/operations/privacy-notice-delivery', () => ({ privacyDeliveryDetails: vi.fn(), queuePrivacyNotice: h.queue, revokePrivacyNoticeDelivery: h.revoke, processPrivacyNoticeDelivery: h.dispatch, reconcilePrivacyNoticeDelivery: h.reconcile }))
vi.mock('@/lib/operations/privacy-notice-provider', () => ({ configuredPrivacyNoticeProvider: () => null }))

const retention = await import('../admin/retention/obligations/[id]/route')
const custody = await import('../admin/tenant-exit/programmes/[id]/custody/route')
const lifecycle = await import('../admin/tenant-exit/programmes/[id]/lifecycle/route')
const workbench = await import('../admin/tenant-exit/programmes/[id]/workbench/route')
const privacy = await import('../admin/operations/incidents/[id]/notices/[noticeId]/delivery/route')
const ORG = '11111111-1111-4111-8111-111111111111', ID = '22222222-2222-4222-8222-222222222222'
const OPERATION = '33333333-3333-4333-8333-333333333333', NOTICE = '44444444-4444-4444-8444-444444444444'
const actor = { organizationId: ORG, userId: 'controlled-current-workflow-actor' }
const endpoints = [
  { name: 'retention', route: retention.POST, role: 'president', service: h.retention, body: { operationId: OPERATION, relationOffset: 0 } },
  { name: 'custody', route: custody.POST, role: 'member', service: h.custody, body: { operationId: OPERATION, obligationId: NOTICE } },
  { name: 'lifecycle', route: lifecycle.POST, role: 'admin', service: h.prepare, body: { action: 'prepare_transfer', operationId: OPERATION } },
  { name: 'workbench', route: workbench.POST, role: 'admin', service: h.inspect, body: { action: 'inspect_document', documentId: NOTICE, versionId: OPERATION } },
  { name: 'privacy', route: privacy.POST, role: 'president', service: h.queue, body: { action: 'queue', content: 'Controlled synthetic privacy notice content.' } },
] as const
const services = [h.retention, h.providerCopy, h.custody, h.prepare, h.upload, h.verify, h.terminate, h.workbench, h.inspect, h.queue, h.revoke, h.dispatch, h.reconcile]
function request(endpoint: typeof endpoints[number], body: unknown = endpoint.body, id = ID) {
  return endpoint.route(new NextRequest('https://example.test/api/source-component/' + endpoint.name, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-ue-expected-organization': ORG }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id, noticeId: NOTICE }) })
}
const untouched = () => { for (const service of services) expect(service).not.toHaveBeenCalled() }
async function refusal(response: Response, status: number, code: string) {
  expect(response.status).toBe(status)
  expect((await response.json()).code).toBe(code)
}
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv('UE_CANONICAL_BOOTSTRAP_V2', '1')
  h.user.mockResolvedValue({ id: actor.userId, role: 'member', organizationId: ORG, isSystemAdmin: false })
  h.transaction.mockImplementation(async (_scope, work) => work(h.tx))
  h.runtime.mockReturnValue({ source: 'controlled-provider-ports' })
  for (const service of services) service.mockResolvedValue({ operationId: OPERATION, componentOnly: true })
})
afterEach(() => vi.unstubAllEnvs())

it.each(endpoints)('$name refuses an absent principal through the actual wrapper before any service effect', async endpoint => {
  h.user.mockResolvedValue(null)
  await refusal(await request(endpoint), 401, 'AUTH_REQUIRED')
  untouched(); expect(h.transaction).not.toHaveBeenCalled()
})
it.each(endpoints.filter(endpoint => endpoint.name !== 'custody'))('$name refuses a member below its declared floor before any service effect', async endpoint => {
  await refusal(await request(endpoint), 403, 'INSUFFICIENT_PERMISSIONS')
  untouched(); expect(h.runtime).not.toHaveBeenCalled()
})
it.each(endpoints)('$name forwards only parsed intent and the controlled authenticated actor to its domain boundary', async endpoint => {
  h.user.mockResolvedValue({ id: actor.userId, role: endpoint.role, organizationId: ORG, isSystemAdmin: false })
  const response = await request(endpoint)
  expect(response.status).toBe(200)
  expect(endpoint.service).toHaveBeenCalledTimes(1)
  const args = endpoint.service.mock.calls[0]
  expect(args[1]).toEqual(actor); expect(args[2]).toBe(ID)
  if (endpoint.name === 'retention') expect(args).toEqual([h.tx, actor, ID, endpoint.body])
  if (endpoint.name === 'custody') expect(args).toEqual([h.tx, actor, ID, endpoint.body])
  if (endpoint.name === 'lifecycle') expect(args).toEqual([{ source: 'controlled-provider-ports' }, actor, ID, OPERATION])
  if (endpoint.name === 'workbench') expect(args).toEqual([h.tx, actor, ID, { documentId: NOTICE, versionId: OPERATION }])
  if (endpoint.name === 'privacy') { expect(args.slice(0, 5)).toEqual([h.executor, actor, ID, NOTICE, endpoint.body.content]); expect(h.dispatch).not.toHaveBeenCalled() }
})
it.each(endpoints)('$name refuses caller-supplied tenant or authority fields before any service effect', async endpoint => {
  h.user.mockResolvedValue({ id: actor.userId, role: endpoint.role, organizationId: ORG, isSystemAdmin: false })
  await refusal(await request(endpoint, { ...endpoint.body, organizationId: NOTICE, authorized: true }), 400, 'VALIDATION_ERROR')
  untouched()
})
it('keeps conditional privacy provider unavailability separate from actual queue and revoke support', async () => {
  h.user.mockResolvedValue({ id: actor.userId, role: 'president', organizationId: ORG, isSystemAdmin: false })
  await refusal(await request(endpoints[4], { action: 'dispatch' }), 501, 'NOT_IMPLEMENTED')
  untouched()
  expect((await request(endpoints[4])).status).toBe(200)
  expect(h.queue).toHaveBeenCalledTimes(1); expect(h.dispatch).not.toHaveBeenCalled()
  expect((await request(endpoints[4], { action: 'revoke' })).status).toBe(200)
  expect(h.revoke).toHaveBeenCalledExactlyOnceWith(h.executor, actor, ID, NOTICE)
  expect(h.dispatch).not.toHaveBeenCalled(); expect(h.reconcile).not.toHaveBeenCalled()
})
