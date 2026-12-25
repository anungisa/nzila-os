/** Controlled-port component evidence; no native session, provider or recipient authority is fabricated here. */
import { createHash, randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const ports = vi.hoisted(() => ({ query: vi.fn(), administrator: vi.fn(), history: vi.fn(), approval: vi.fn(),
  inventory: vi.fn(), decideCase: vi.fn(), lock: vi.fn(), assertScope: vi.fn(), profile: vi.fn(), privacy: vi.fn(), currentVersion: vi.fn() }))
vi.mock('@/db/auth/tenant-exit-portability-privacy', () => ({ assertExitPortabilityPrivacyIn: ports.privacy, exitPortabilityVersionGuardIn: ports.currentVersion }))
vi.mock('@/lib/authority/store/route-adapter', () => ({ drizzleExecutor: () => ({ query: ports.query }), decideCase: ports.decideCase, kernelDeps: {} }))
vi.mock('@/lib/authority/store/governance-instruments', async original => ({
  ...(await original<typeof import('@/lib/authority/store/governance-instruments')>()), readInstrumentHistory: ports.history,
}))
vi.mock('@/lib/authority/store/facts', () => ({ loadIssuanceApproval: ports.approval }))
vi.mock('@/lib/authority/store/read-lock', () => ({ lockAuthorityReadSet: ports.lock, assertAuthorityReadSetScope: ports.assertScope }))
vi.mock('@/lib/operations/control-authority', () => ({ requireOperationalAdministrator: ports.administrator }))
vi.mock('@/lib/retention/information-inventory', () => ({ readInformationInventory: ports.inventory }))
vi.mock('../portability-profiles', async original => ({ ...(await original<typeof import('../portability-profiles')>()), readPortabilityProfileIn: ports.profile }))
import { instrumentContentHash } from '@/lib/authority/store/governance-instruments'
import { DATA_CLASS_IDS } from '@/lib/retention/data-classes'
import { EXIT_PORTABILITY_PREFIX, portabilityClassificationSchema, portabilityClassificationPolicyProblem, type PortabilityClassification } from '../portability-contract'
import { portabilityProfileCommitment } from '../portability-profiles'
import { admitPortabilityCaptureIn, captureAdmittedPortabilityIn, readCurrentPortabilityClassificationIn } from '../portability-admission'

beforeEach(() => { vi.resetAllMocks(); ports.decideCase.mockResolvedValue({ effect: 'allow' }); ports.lock.mockResolvedValue({}); ports.currentVersion.mockResolvedValue(true) })
afterEach(() => vi.useRealTimers())
function fixture() {
  const tx = {} as never, now = Date.now(), organizationId = randomUUID(), programmeId = randomUUID()
  const actor = { organizationId, userId: 'canonical-exporter' }
  const profiles = [randomUUID(), randomUUID()].map(caseId => ({ profile: 'case_record_v1', caseId,
    record: { claimId: caseId, organizationId, claimNumber: 'SYNTHETIC', claimType: 'other', status: 'open', priority: 'low',
      incidentDate: null, location: null, description: 'Synthetic case projection', desiredOutcome: null,
      filedDate: null, resolvedAt: null, closedAt: null, createdAt: null, updatedAt: null } }))
  const plan: PortabilityClassification = {
    schema: 'ue.exit-portability-classification.v1', state: 'active', organizationId, programmeId, capturePrincipalId: actor.userId,
    scope: 'explicit_contents_only', organizationComplete: false,
    purpose: { mode: 'requester_copy', statement: 'A verified copy for this current requester only', authorityReference: 'fixture:requester-copy' },
    recipient: { principalId: actor.userId, institutionId: organizationId }, destination: { kind: 'requester_download' },
    informationInventory: { versionId: randomUUID(), contentSha256: 'b'.repeat(64) }, validFrom: now - 3000, expiresAt: now + 3_600_000,
    classes: DATA_CLASS_IDS.map(dataClass => ({ dataClass, disposition: dataClass === 'case_file' ? 'portable_exact_contents' : 'retain', authorityReference: 'fixture:classification' })),
    contents: profiles.map(profile => ({ profile: 'case_record_v1', dataClass: 'case_file', caseId: profile.caseId,
      sourceSha256: portabilityProfileCommitment(profile).sha256, sourceBytes: portabilityProfileCommitment(profile).bytes.length })),
    sourceInstrument: 'Controlled independently adopted exact-content classification fixture',
  }
  const version = { id: randomUUID(), version: 1, content: plan, contentSha256: instrumentContentHash(plan),
    authoredBy: 'classification-author', approvedBy: 'independent-reviewer', approvedAt: new Date(now - 2000).toISOString(), approvalRequestId: randomUUID() }
  const programme = { id: programmeId, organization_id: organizationId, proposed_by: 'original-exit-proposer', approval_request_id: randomUUID(), phase: 'authorized' }
  const approval = { status: 'satisfied', subjectType: 'instrument_version', subjectId: version.id, approvingLines: [version.approvedBy] }
  const programmeApproval = { status: 'satisfied', subjectType: 'tenant_exit', subjectId: programmeId, approvingLines: ['executive-one', 'executive-two'] }
  const clock = { now }, view = { versionVisible: true, programmeVisible: true }
  ports.query.mockImplementation(async (sql: string) => ({ rows: sql.includes(' AS now_ms') ? [{ now_ms: String(clock.now) }]
    : sql.includes('FROM public.ue_tenant_exit_programmes') ? view.programmeVisible ? [programme] : []
    : sql.includes('ORDER BY version DESC LIMIT 1') ? view.versionVisible ? [version] : [] : [] }))
  ports.history.mockResolvedValue({ current: version })
  ports.approval.mockImplementation(async (_exec, _org, id) => id === programme.approval_request_id ? programmeApproval : approval)
  ports.inventory.mockResolvedValue({ state: 'adopted', version: { id: plan.informationInventory.versionId, digest: plan.informationInventory.contentSha256 } })
  ports.profile.mockImplementation(async (_tx, _actor, item) => profiles.find(profile => profile.caseId === item.caseId) ?? null)
  const update = () => { version.contentSha256 = instrumentContentHash(version.content) }
  const admit = () => admitPortabilityCaptureIn(tx, actor, programmeId)
  return { tx, actor, programmeId, plan, version, programme, approval, programmeApproval, profiles, now, clock, view, update, admit }
}

it('keeps adopted classification metadata separate from actual content admission', async () => {
  const f = fixture()
  expect(await readCurrentPortabilityClassificationIn(f.tx, f.actor, f.programmeId)).toMatchObject({
    state: 'adopted', contentCount: 2, currentSourceAuthorityVerified: false, captureAuthorized: false,
    organizationComplete: false, institutionalTransferAuthorized: false,
  })
  expect(ports.decideCase).not.toHaveBeenCalled(); expect(ports.profile).not.toHaveBeenCalled()
  const lockQueries = ports.query.mock.calls.filter(([text]) => text.includes('FOR SHARE') && text.includes('ue_governance_instrument_versions'))
  expect(lockQueries).toHaveLength(1)
  expect(lockQueries.every(([text]) => text.includes('ORDER BY version FOR SHARE'))).toBe(true)
})

it('refuses an absent exact private store or a hidden newer current version before protected source reads', async () => {
  const f = fixture()
  ports.privacy.mockRejectedValueOnce(Error('EXIT_PORTABILITY_PRIVATE_STORAGE_REQUIRED'))
  await expect(f.admit()).rejects.toThrow('EXIT_PORTABILITY_PRIVATE_STORAGE_REQUIRED')
  ports.currentVersion.mockResolvedValue(false)
  await expect(f.admit()).rejects.toMatchObject({ code: 'classification_invalid' })
  expect(ports.profile).not.toHaveBeenCalled(); expect(ports.decideCase).not.toHaveBeenCalled()
})

it('admits only exact current actor copies and captures one bounded fixed profile at a time with a completion digest', async () => {
  const f = fixture(), admission = await f.admit()
  expect(admission).toMatchObject({ captureAuthorizedFor: 'requester_copy_only', contentCount: 2,
    classificationVersionId: f.version.id, organizationComplete: false, institutionalTransferAuthorized: false })
  expect(ports.lock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ principalUserId: f.actor.userId,
    resourceIds: [f.programmeId, ...f.profiles.map(profile => profile.caseId)] }))
  let inFlight = 0, peak = 0
  ports.profile.mockImplementation(async (_tx, _actor, item) => {
    ++inFlight; peak = Math.max(peak, inFlight); await Promise.resolve(); --inFlight
    return f.profiles.find(profile => profile.caseId === item.caseId)
  })
  const capture = captureAdmittedPortabilityIn(f.tx, f.actor, admission)
  const one = await capture.next(), two = await capture.next(), complete = await capture.next()
  expect(one.done).toBe(false); expect(two.done).toBe(false); expect(complete.done).toBe(true); expect(peak).toBe(1)
  if (one.done || two.done || !complete.done) throw Error('Expected two parts and completion')
  for (const part of [one.value, two.value]) {
    expect(part.plaintext.length).toBeLessThan(384 * 1024)
    const body = JSON.parse(part.plaintext.toString())
    expect(body).toMatchObject({ organizationComplete: false, institutionalTransferAuthorized: false,
      recipient: { principalId: f.actor.userId }, purpose: { mode: 'requester_copy' } })
    expect(body.content.record).not.toHaveProperty('notes')
    expect(body.content.record).not.toHaveProperty('attachments')
  }
  expect(complete.value).toEqual({ contentCount: 2, bytes: one.value.plaintext.length + two.value.plaintext.length,
    contentSha256: createHash('sha256').update(one.value.plaintext).update(two.value.plaintext).digest('hex'),
    organizationComplete: false, institutionalTransferAuthorized: false })
})

it('requires the canonical current administrator before touching classification or protected source', async () => {
  const f = fixture(); ports.administrator.mockRejectedValue(Error('controlled canonical denial'))
  await expect(f.admit()).rejects.toThrow('controlled canonical denial')
  expect(ports.history).not.toHaveBeenCalled(); expect(ports.query).not.toHaveBeenCalled(); expect(ports.profile).not.toHaveBeenCalled()
})

it.each(['missing', 'hash', 'revoked', 'future', 'expired', 'foreign-actor', 'foreign-organization', 'foreign-programme', 'self-approval', 'author-line', 'actor-line', 'wrong-subject', 'wrong-version', 'unsatisfied', 'programme-one-line', 'programme-duplicate-line', 'programme-proposer-line'] as const)(
  'refuses %s adoption or historical approval without protected source reads', async kind => {
    const f = fixture()
    if (kind === 'missing') f.view.versionVisible = false
    if (kind === 'revoked') f.plan.state = 'revoked'
    if (kind === 'future') f.plan.validFrom = Date.now() + 1000
    if (kind === 'expired') { f.plan.validFrom = Date.now() - 3000; f.plan.expiresAt = Date.now() - 1000 }
    if (kind === 'foreign-actor') f.plan.capturePrincipalId = f.plan.recipient.principalId = 'other-actor'
    if (kind === 'foreign-organization') f.plan.organizationId = f.plan.recipient.institutionId = randomUUID()
    if (kind === 'foreign-programme') f.plan.programmeId = randomUUID()
    if (kind === 'self-approval') f.version.approvedBy = f.version.authoredBy
    if (kind === 'author-line') f.approval.approvingLines.push(f.version.authoredBy)
    if (kind === 'actor-line') f.approval.approvingLines.push(f.actor.userId)
    if (kind === 'wrong-subject') f.approval.subjectType = 'tenant_exit'
    if (kind === 'wrong-version') f.approval.subjectId = randomUUID()
    if (kind === 'unsatisfied') f.approval.status = 'open'
    if (kind === 'programme-one-line') f.programmeApproval.approvingLines = ['executive-one']
    if (kind === 'programme-duplicate-line') f.programmeApproval.approvingLines = ['executive-one', 'executive-one']
    if (kind === 'programme-proposer-line') f.programmeApproval.approvingLines = ['executive-one', f.programme.proposed_by]
    f.update(); if (kind === 'hash') f.version.contentSha256 = 'f'.repeat(64)
    await expect(f.admit()).rejects.toMatchObject({ code: kind === 'missing' ? 'classification_unavailable' : 'classification_invalid' })
    expect(ports.profile).not.toHaveBeenCalled()
  },
)

it.each(['inventory-missing', 'inventory-superseded', 'inventory-digest', 'programme-missing', 'programme-cancelled', 'programme-foreign'] as const)(
  'refuses %s binding before any content authority or source read', async kind => {
    const f = fixture()
    if (kind === 'inventory-missing') ports.inventory.mockResolvedValue({ state: 'adoption_required' })
    if (kind === 'inventory-superseded') f.plan.informationInventory.versionId = randomUUID()
    if (kind === 'inventory-digest') f.plan.informationInventory.contentSha256 = 'c'.repeat(64)
    if (kind === 'programme-missing') f.view.programmeVisible = false
    if (kind === 'programme-cancelled') f.programme.phase = 'cancelled'
    if (kind === 'programme-foreign') f.programme.organization_id = randomUUID()
    f.update()
    await expect(f.admit()).rejects.toMatchObject({ code: kind.startsWith('inventory') ? 'information_inventory_unverified' : 'programme_unavailable' })
    expect(ports.decideCase).not.toHaveBeenCalled(); expect(ports.profile).not.toHaveBeenCalled()
  },
)

it('does not infer external recipient/purpose disclosure authority from an adopted policy, inventory or enrolled destination', async () => {
  const f = fixture()
  f.plan.purpose.mode = 'institutional_successor'
  f.plan.recipient = { principalId: 'enrolled-recipient', institutionId: randomUUID() }
  f.plan.destination = { kind: 'enrolled_destination', destinationId: 'enrolled-destination', enrollmentVersionId: randomUUID() }
  f.update()
  await expect(f.admit()).rejects.toMatchObject({ code: 'recipient_purpose_authority_unavailable' })
  expect(ports.decideCase).not.toHaveBeenCalled(); expect(ports.profile).not.toHaveBeenCalled()
})

it('does not authorize document bytes from labels, paths or caller-supplied version commitments', async () => {
  const f = fixture()
  f.plan.contents = [{ profile: 'document_bytes_v1', dataClass: 'document', caseId: f.profiles[0].caseId,
    documentId: randomUUID(), versionId: randomUUID(), informationClass: 'union_working', sourceSha256: 'c'.repeat(64), sourceBytes: 100 }]
  f.plan.classes = DATA_CLASS_IDS.map(dataClass => ({ dataClass, disposition: dataClass === 'document' ? 'portable_exact_contents' : 'retain', authorityReference: 'fixture:classification' }))
  f.update()
  await expect(f.admit()).rejects.toMatchObject({ code: 'source_adapter_unavailable' })
  expect(ports.decideCase).not.toHaveBeenCalled(); expect(ports.profile).not.toHaveBeenCalled()
})

it.each(['case:export_sealed_evidence', 'case:read_internal'] as const)('refuses missing %s before any protected source read', async action => {
  const f = fixture()
  ports.decideCase.mockImplementation(async (_tx, input) => ({ effect: input.action === action && input.caseId === f.profiles[1].caseId ? 'deny' : 'allow' }))
  await expect(f.admit()).rejects.toMatchObject({ code: 'source_authority_unavailable' })
  expect(ports.profile).not.toHaveBeenCalled()
})

it.each(['missing', 'changed-digest', 'changed-byte-count', 'scope-lost'] as const)('refuses %s exact source and permits a new clean admission', async kind => {
  const f = fixture()
  if (kind === 'missing') ports.profile.mockResolvedValueOnce(null)
  if (kind === 'changed-digest') ports.profile.mockResolvedValueOnce({ ...f.profiles[0], injected: true })
  if (kind === 'changed-byte-count') { f.plan.contents[0].sourceBytes++; f.update() }
  if (kind === 'scope-lost') ports.assertScope.mockRejectedValueOnce(Error('controlled transaction scope lost'))
  await expect(f.admit()).rejects.toThrow()
  if (kind === 'changed-byte-count') { f.plan.contents[0].sourceBytes--; f.update() }
  expect(await f.admit()).toMatchObject({ captureAuthorizedFor: 'requester_copy_only' })
})

it.each(['forged', 'different-transaction', 'different-actor', 'different-organization', 'already-consumed'] as const)(
  'refuses %s capture admission before yielding content', async kind => {
    const f = fixture(), admission = await f.admit()
    if (kind === 'already-consumed') await captureAdmittedPortabilityIn(f.tx, f.actor, admission).next()
    const stream = captureAdmittedPortabilityIn(kind === 'different-transaction' ? {} as never : f.tx,
      kind === 'different-actor' ? { ...f.actor, userId: 'changed-actor' }
        : kind === 'different-organization' ? { ...f.actor, organizationId: randomUUID() } : f.actor,
      kind === 'forged' ? { ...admission } : admission)
    await expect(stream.next()).rejects.toMatchObject({ code: 'admission_context_changed' })
  },
)

it.each(['revoked', 'superseded', 'expired', 'source-changed', 'kernel-revoked'] as const)(
  'rechecks %s authority and exact content after admission before yielding', async kind => {
    const f = fixture(), admission = await f.admit()
    if (kind === 'revoked') f.plan.state = 'revoked'
    if (kind === 'superseded') { f.version.id = randomUUID(); f.approval.subjectId = f.version.id }
    if (kind === 'expired') f.clock.now = f.plan.expiresAt
    if (kind === 'source-changed') ports.profile.mockResolvedValueOnce({ ...f.profiles[0], changed: true })
    if (kind === 'kernel-revoked') ports.decideCase.mockResolvedValue({ effect: 'deny' })
    f.update()
    await expect(captureAdmittedPortabilityIn(f.tx, f.actor, admission).next()).rejects.toThrow()
  },
)

it('uses the database wall clock for adopted windows even when the Node clock is ahead or behind', async () => {
  const f = fixture()
  vi.useFakeTimers(); vi.setSystemTime(f.now + 86_400_000)
  const admission = await f.admit()
  vi.setSystemTime(f.now - 86_400_000)
  const stream = captureAdmittedPortabilityIn(f.tx, f.actor, admission)
  expect((await stream.next()).done).toBe(false)
  f.clock.now = f.plan.expiresAt
  await expect(stream.next()).rejects.toMatchObject({ code: 'classification_invalid' })
})

it('refuses a changed current classification after the last yielded part instead of issuing a completion digest', async () => {
  const f = fixture(), admission = await f.admit(), stream = captureAdmittedPortabilityIn(f.tx, f.actor, admission)
  expect((await stream.next()).done).toBe(false); expect((await stream.next()).done).toBe(false)
  f.plan.state = 'revoked'; f.update()
  await expect(stream.next()).rejects.toMatchObject({ code: 'classification_invalid' })
})

it.each(['source', 'kernel'] as const)('refuses %s changes after the last yielded part instead of completing stale capture', async kind => {
  const f = fixture(), admission = await f.admit(), stream = captureAdmittedPortabilityIn(f.tx, f.actor, admission)
  expect((await stream.next()).done).toBe(false); expect((await stream.next()).done).toBe(false)
  if (kind === 'source') ports.profile.mockResolvedValueOnce({ ...f.profiles[0], changed: true })
  else ports.decideCase.mockResolvedValue({ effect: 'deny' })
  await expect(stream.next()).rejects.toMatchObject({ code: kind === 'source' ? 'source_commitment_changed' : 'source_authority_unavailable' })
})

it.each(['missing-class', 'duplicate-class', 'unknown-class', 'duplicate-content', 'unbounded-content', 'unclassified-content', 'guessed-sql', 'whole-organization', 'foreign-requester', 'provider-requester-destination'] as const)(
  'rejects %s classification content', kind => {
    const f = fixture(), plan = structuredClone(f.plan)
    if (kind === 'missing-class') plan.classes.pop()
    if (kind === 'duplicate-class') plan.classes[1] = plan.classes[0]
    if (kind === 'unknown-class') plan.classes[0].dataClass = 'guessed_secret_relation'
    if (kind === 'duplicate-content') plan.contents[1] = plan.contents[0]
    if (kind === 'unbounded-content') plan.contents = Array.from({ length: 11 }, () => ({ ...plan.contents[0], caseId: randomUUID() }))
    if (kind === 'unclassified-content') plan.classes.find(entry => entry.dataClass === 'case_file')!.disposition = 'retain'
    if (kind === 'guessed-sql') Object.assign(plan.contents[0], { relation: 'public.claims', where: 'organization_id=$1' })
    if (kind === 'whole-organization') Object.assign(plan, { organizationComplete: true })
    if (kind === 'foreign-requester') plan.recipient.principalId = 'external-principal'
    if (kind === 'provider-requester-destination') plan.destination = { kind: 'enrolled_destination', destinationId: 'provider', enrollmentVersionId: randomUUID() }
    expect(portabilityClassificationSchema.safeParse(plan).success).toBe(false)
  },
)

it('reserves the exact programme policy key and rejects capture-authority assertions in adopted JSON', () => {
  const f = fixture(), key = EXIT_PORTABILITY_PREFIX + f.programmeId
  expect(portabilityClassificationPolicyProblem(key, f.plan)).toBeNull()
  expect(portabilityClassificationPolicyProblem(EXIT_PORTABILITY_PREFIX + randomUUID(), f.plan)).toBe('EXIT_PORTABILITY_CLASSIFICATION_INVALID')
  expect(portabilityClassificationPolicyProblem(key, { ...f.plan, captureAuthorized: true })).toBe('EXIT_PORTABILITY_CLASSIFICATION_INVALID')
  expect(portabilityClassificationPolicyProblem('unrelated-policy', {})).toBeNull()
})
