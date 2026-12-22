import { randomUUID } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
const ports = vi.hoisted(() => ({ history: vi.fn(), approval: vi.fn(), administrator: vi.fn(), inventory: vi.fn() }))
vi.mock('@/lib/authority/store/route-adapter', () => ({ drizzleExecutor: () => ({}) }))
vi.mock('@/lib/authority/store/governance-instruments', async original => ({
  ...(await original<typeof import('@/lib/authority/store/governance-instruments')>()), readInstrumentHistory: ports.history,
}))
vi.mock('@/lib/authority/store/facts', () => ({ loadIssuanceApproval: ports.approval }))
vi.mock('@/lib/operations/control-authority', () => ({ requireOperationalAdministrator: ports.administrator }))
vi.mock('@/lib/retention/information-inventory', () => ({ readInformationInventory: ports.inventory }))
import { instrumentContentHash } from '@/lib/authority/store/governance-instruments'
import { EXIT_ACCESS_SURFACES, EXIT_CLOSURE_PLAN_PREFIX, tenantExitClosurePlanSchema,
  tenantExitClosurePolicyProblem, type TenantExitClosurePlan } from '../closure-plan-contract'
import { readTenantExitClosurePlan } from '../closure-plan'

beforeEach(() => vi.resetAllMocks())
function fixture() {
  const now = Date.now(), organizationId = randomUUID(), id = randomUUID(), author = 'planning-administrator'
  const actor = { organizationId, userId: 'current-reviewer' }
  const programme = { id, proposedBy: 'original-proposer', approvalRequestId: randomUUID(), phase: 'delivered',
    effectiveAt: new Date(now - 1000).toISOString(), manifestSha256: 'a'.repeat(64) }
  const retained = { obligationId: randomUUID(), kind: 'legal_hold' as const, recordId: randomUUID(),
    authority: { versionId: randomUUID(), contentSha256: 'b'.repeat(64) },
    responsiblePrincipalId: 'accountable-custodian', handling: 'retain_and_review' as const, reviewAt: now + 3600_000 }
  const plan: TenantExitClosurePlan = {
    schema: 'ue.exit-closure-plan.v1', state: 'active', organizationId, programmeId: id, initiatedBy: programme.proposedBy,
    exportManifestSha256: programme.manifestSha256, informationInventory: { versionId: randomUUID(), contentSha256: 'c'.repeat(64) },
    transfer: { operationId: randomUUID(), enrollmentVersionId: randomUUID(), recipientId: 'enrolled-recipient',
      destinationId: 'enrolled-destination', objectSetSha256: 'd'.repeat(64) },
    effectiveAt: now - 1000, expiresAt: now + 86_400_000, organizationOnly: true,
    globalAccountTermination: false, retainedRecordsDeletionAuthorized: false,
    accessSurfaces: EXIT_ACCESS_SURFACES.map(surface => ({ surface, organizationId, handling: surface === 'support_grants' ? 'retain_for_residual' : 'terminate',
      residualObligationId: surface === 'support_grants' ? retained.obligationId : null, sourceInstrument: 'Institution-specific reviewed access plan fixture' })),
    providerDispositionAttestations:[],residualObligations: [retained], sourceInstrument: 'Independently adopted institutional exit plan fixture',
  }
  const version = { id: randomUUID(), version: 1, content: plan, contentSha256: instrumentContentHash(plan),
    sourceInstrument: plan.sourceInstrument, authoredBy: author, authoredAt: new Date(now - 3000).toISOString(),
    approvalRequestId: randomUUID(), approvedBy: 'independent-plan-reviewer', approvedAt: new Date(now - 2000).toISOString() }
  const approval = { status: 'satisfied', subjectType: 'instrument_version', subjectId: version.id, approvingLines: [version.approvedBy] }
  const programmeApproval = { status: 'satisfied', subjectType: 'tenant_exit', subjectId: id, approvingLines: ['executive-one', 'executive-two'] }
  ports.history.mockResolvedValue({ current: version })
  ports.approval.mockImplementation(async (_exec, _org, requestId) => requestId === programme.approvalRequestId ? programmeApproval : approval)
  ports.inventory.mockResolvedValue({ state: 'adopted', version: { id: plan.informationInventory.versionId, digest: plan.informationInventory.contentSha256 } })
  const update = () => { version.contentSha256 = instrumentContentHash(version.content) }
  return { actor, programme, plan, version, approval, programmeApproval, update,
    read: () => readTenantExitClosurePlan({} as never, actor, programme) }
}

it('reads the exact current adopted institution-only plan and assigned continuity without granting execution authority', async () => {
  const f = fixture(), result = await f.read()
  expect(result).toMatchObject({ state: 'adopted', organizationId: f.actor.organizationId, programmeId: f.programme.id,
    versionId: f.version.id, contentSha256: f.version.contentSha256, terminationAuthorized: false,
    residualReconciliationVerified: false, disposalAuthorized: false, globalAccountTermination: false,
    residualObligations: [{ obligationId: f.plan.residualObligations[0].obligationId, responsiblePrincipalId: 'accountable-custodian' }],
  })
  expect(ports.history).toHaveBeenCalledWith({}, { organizationId: f.actor.organizationId, kind: 'policy', key: EXIT_CLOSURE_PLAN_PREFIX + f.programme.id })
  expect(ports.inventory).toHaveBeenCalledWith({}, f.actor)
})

it('requires current scoped administration before reading the plan or residual owners', async () => {
  const f = fixture()
  ports.administrator.mockRejectedValue(Error('controlled administrator denial'))
  await expect(f.read()).rejects.toThrow('controlled administrator denial')
  expect(ports.history).not.toHaveBeenCalled()
  expect(ports.inventory).not.toHaveBeenCalled()
})

it('does not substitute an older approved plan for a missing or revoked current plan', async () => {
  const f = fixture()
  ports.history.mockResolvedValueOnce({ current: null, versions: [f.version] })
  expect(await f.read()).toMatchObject({ state: 'adoption_required', terminationAuthorized: false })
  f.plan.state = 'revoked'; f.update()
  expect(await f.read()).toMatchObject({ state: 'revoked', terminationAuthorized: false })
})

it.each(['hash', 'self-approval', 'author-line', 'initiator-line', 'unsatisfied', 'wrong-subject', 'wrong-version',
  'future-approval', 'foreign-organization', 'foreign-programme', 'foreign-initiator', 'expired'] as const)(
  'refuses %s planning authority without inferring authorization from historical metadata', async kind => {
    const f = fixture()
    if (kind === 'self-approval') f.version.approvedBy = f.version.authoredBy
    if (kind === 'author-line') f.approval.approvingLines.push(f.version.authoredBy)
    if (kind === 'initiator-line') f.approval.approvingLines.push(f.plan.initiatedBy)
    if (kind === 'unsatisfied') f.approval.status = 'open'
    if (kind === 'wrong-subject') f.approval.subjectType = 'tenant_exit'
    if (kind === 'wrong-version') f.approval.subjectId = randomUUID()
    if (kind === 'future-approval') f.version.approvedAt = new Date(Date.now() + 3600_000).toISOString()
    if (kind === 'foreign-organization') f.plan.organizationId = randomUUID()
    if (kind === 'foreign-programme') f.plan.programmeId = randomUUID()
    if (kind === 'foreign-initiator') f.plan.initiatedBy = 'foreign-proposer'
    if (kind === 'expired') { f.plan.effectiveAt = Date.now() - 3000; f.plan.expiresAt = Date.now() - 1000 }
    f.update()
    if (kind === 'hash') f.version.contentSha256 = 'f'.repeat(64)
    expect(await f.read()).toMatchObject({ state: 'invalid_authority', terminationAuthorized: false })
    expect(ports.inventory).not.toHaveBeenCalled()
  },
)

it.each(['single-line', 'duplicate-line', 'proposer-line', 'wrong-subject', 'wrong-programme', 'unsatisfied'] as const)(
  'refuses an original programme with %s approval', async kind => {
    const f = fixture()
    if (kind === 'single-line') f.programmeApproval.approvingLines = ['executive-one']
    if (kind === 'duplicate-line') f.programmeApproval.approvingLines = ['executive-one', 'executive-one']
    if (kind === 'proposer-line') f.programmeApproval.approvingLines = ['executive-one', f.programme.proposedBy]
    if (kind === 'wrong-subject') f.programmeApproval.subjectType = 'instrument_version'
    if (kind === 'wrong-programme') f.programmeApproval.subjectId = randomUUID()
    if (kind === 'unsatisfied') f.programmeApproval.status = 'open'
    expect(await f.read()).toMatchObject({ state: 'invalid_authority', terminationAuthorized: false })
  },
)

it.each(['cancelled', 'access_revoked', 'proposed', 'missing-manifest', 'changed-manifest', 'changed-effective-date'] as const)(
  'refuses %s current programme binding', async kind => {
    const f = fixture()
    if (kind === 'missing-manifest') f.programme.manifestSha256 = ''
    else if (kind === 'changed-manifest') f.programme.manifestSha256 = 'e'.repeat(64)
    else if (kind === 'changed-effective-date') f.programme.effectiveAt = new Date(f.plan.effectiveAt + 1).toISOString()
    else f.programme.phase = kind
    expect(await f.read()).toMatchObject({ state: 'programme_binding_unavailable', terminationAuthorized: false })
  },
)

it.each(['missing', 'superseded', 'changed-digest'] as const)('refuses %s governing information inventory', async kind => {
  const f = fixture()
  ports.inventory.mockResolvedValue(kind === 'missing' ? { state: 'adoption_required' }
    : { state: 'adopted', version: { id: kind === 'superseded' ? randomUUID() : f.plan.informationInventory.versionId,
      digest: kind === 'changed-digest' ? 'f'.repeat(64) : f.plan.informationInventory.contentSha256 } })
  expect(await f.read()).toMatchObject({ state: 'information_inventory_unverified', terminationAuthorized: false })
})

it.each(['missing-surface', 'duplicate-surface', 'foreign-access-scope', 'global-account-termination', 'deletion',
  'missing-residual', 'wrong-residual-handling', 'duplicate-residual', 'unbounded-residuals', 'unassigned-owner'] as const)(
  'refuses %s plan content rather than deriving coverage or obligation closure from omissions', kind => {
    const f = fixture(), plan = structuredClone(f.plan)
    if (kind === 'missing-surface') plan.accessSurfaces.pop()
    if (kind === 'duplicate-surface') plan.accessSurfaces[1] = plan.accessSurfaces[0]
    if (kind === 'foreign-access-scope') plan.accessSurfaces[0].organizationId = randomUUID()
    if (kind === 'global-account-termination') Object.assign(plan, { globalAccountTermination: true })
    if (kind === 'deletion') Object.assign(plan, { retainedRecordsDeletionAuthorized: true })
    if (kind === 'missing-residual') plan.residualObligations = []
    if (kind === 'wrong-residual-handling') plan.residualObligations[0].handling = 'settle_before_termination'
    if (kind === 'duplicate-residual') plan.residualObligations.push(plan.residualObligations[0])
    if (kind === 'unbounded-residuals') plan.residualObligations = Array.from({ length: 501 }, () => ({ ...plan.residualObligations[0], obligationId: randomUUID(), recordId: randomUUID() }))
    if (kind === 'unassigned-owner') plan.residualObligations[0].responsiblePrincipalId = ''
    expect(tenantExitClosurePlanSchema.safeParse(plan).success).toBe(false)
  },
)

it('reserves exact programme policy keys and refuses an authority assertion added to the plan', () => {
  const f = fixture()
  expect(tenantExitClosurePolicyProblem(EXIT_CLOSURE_PLAN_PREFIX + f.programme.id, f.plan)).toBeNull()
  expect(tenantExitClosurePolicyProblem(EXIT_CLOSURE_PLAN_PREFIX + randomUUID(), f.plan)).toBe('TENANT_EXIT_CLOSURE_PLAN_INVALID')
  expect(tenantExitClosurePolicyProblem(EXIT_CLOSURE_PLAN_PREFIX + f.programme.id, { ...f.plan, terminationAuthorized: true })).toBe('TENANT_EXIT_CLOSURE_PLAN_INVALID')
  expect(tenantExitClosurePolicyProblem('unrelated-policy', {})).toBeNull()
})

it('binds a documentary provider claim to the exact independently adopted disposition without manufacturing automated evidence',()=>{
 const f=fixture(),obligationId=randomUUID(),authority={versionId:randomUUID(),contentSha256:'a'.repeat(64)},retentionObligationId=randomUUID(),now=Date.now(),sha='e'.repeat(64)
 f.plan.residualObligations.push({obligationId,kind:'disposition',recordId:retentionObligationId,authority,responsiblePrincipalId:'accountable-custodian',handling:'settle_before_termination',reviewAt:now+3600000})
 const attestation={retentionObligationId,retentionPlanVersionId:authority.versionId,retentionPlanSha256:authority.contentSha256,copyId:randomUUID(),resourceId:randomUUID(),documentId:randomUUID(),custodyReceiptId:randomUUID(),sourceSha256:sha,custodySha256:sha,providerReceipt:{provider:'azure_blob' as const,origin:'https://syntheticaccount.blob.core.windows.net',container:'union-eyes',objectName:'documents/synthetic/exact-version',versionId:'synthetic.exact.version',etag:'"synthetic-etag"',contentSha256:sha,sizeBytes:10,verifiedAt:new Date(now-10000).toISOString()},outcome:'exact_version_absent' as const,attestorPrincipalId:'synthetic-independent-external-witness',attestorAuthorityReference:'Synthetic external witness authority, not a genuine institution attestation',evidence:{kind:'external_immutable_document' as const,reference:'synthetic:external-receipt-document',versionId:'synthetic.exact.receipt.version',contentSha256:sha},providerEvidenceReference:'synthetic:exact-external-receipt',providerEvidenceSha256:sha,priorOperationId:randomUUID(),observedAt:new Date(now-5000).toISOString(),expiresAt:new Date(now+3600000).toISOString(),verification:'external_attestation_for_independent_review' as const}
 const plan={...f.plan,providerDispositionAttestations:[attestation]}
 expect(tenantExitClosurePlanSchema.parse(plan).providerDispositionAttestations[0].verification).toBe('external_attestation_for_independent_review')
 for(const change of [
  {retentionPlanVersionId:randomUUID()}, {retentionPlanSha256:'b'.repeat(64)}, {retentionObligationId:randomUUID()},
  {evidence:{...attestation.evidence,contentSha256:'c'.repeat(64)}},
  {expiresAt:new Date(now+2*86400000).toISOString()}, {observedAt:new Date(now-20000).toISOString()},
  {automatedProviderAbsenceVerified:true},
 ])expect(tenantExitClosurePlanSchema.safeParse({...plan,providerDispositionAttestations:[{...attestation,...change}]}).success).toBe(false)
 expect(tenantExitClosurePlanSchema.safeParse({...plan,providerDispositionAttestations:[attestation,attestation]}).success).toBe(false)
 expect(tenantExitClosurePlanSchema.safeParse({...plan,residualObligations:f.plan.residualObligations.filter(o=>o.kind!=='disposition')}).success).toBe(false)
})
