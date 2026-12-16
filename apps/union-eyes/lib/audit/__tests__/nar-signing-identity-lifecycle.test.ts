import { randomUUID } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import { instrumentContentHash, type InstrumentVersionView } from '@/lib/authority/store/governance-instruments'
import { narSigningIdentityContentProblem, narSigningIdentityInstrumentKey, narSigningIdentityLifecycleSchema, narSigningIdentitySuccessorAllowed, type NarSigningIdentityLifecycle } from '../nar-signing-identity-contract'
const m = vi.hoisted(() => ({ administrator: vi.fn(), history: vi.fn(), approval: vi.fn(), clock: vi.fn() }))
vi.mock('@/lib/operations/control-authority', () => ({ requireOperationalAdministrator: m.administrator }))
vi.mock('@/lib/authority/store/route-adapter', () => ({ drizzleExecutor: (tx: unknown) => tx }))
vi.mock('@/lib/authority/store/facts', () => ({ loadIssuanceApproval: m.approval }))
vi.mock('@/lib/authority/store/governance-instruments', async original => ({ ...await original<typeof import('@/lib/authority/store/governance-instruments')>(), readInstrumentHistory: m.history }))
const { readNarSigningIdentityLifecycle } = await import('../nar-signing-identity-lifecycle')
const org = randomUUID(), identityId = randomUUID(), actor = { organizationId: org, userId: 'administrator' }
const now = '2026-12-16T12:00:00.000Z'
const tx = { execute: m.clock }
const evidence = () => ({ reference: 'private:controlled-qualification', sha256: 'a'.repeat(64) })
const identity = () => ({ provider: 'azure_key_vault_secret' as const, vaultOrigin: 'https://controlled-vault.vault.azure.net', secretName: 'nar-signing-secret' as const,
  providerVersion: 'b'.repeat(32), keyId: 'b'.repeat(32), signatureAlgorithm: 'hmac-sha256' as const })
const enrollment = (): NarSigningIdentityLifecycle => ({ schema: 'ue.nar-signing-identity.v1', organizationId: org, identityId,
  domain: 'union-eyes-decision-proof', identity: identity(), identitySha256: instrumentContentHash(identity()), state: 'enrolled', sequence: 1,
  predecessor: null, reason: 'Synthetic controlled signing identity enrollment', governingInstrument: evidence(), qualification: null, activationWindow: null })
const version = (content: NarSigningIdentityLifecycle, index = content.sequence): InstrumentVersionView => ({ id: randomUUID(), version: index, content,
  contentSha256: instrumentContentHash(content), sourceInstrument: 'Synthetic adopted authority', authoredBy: 'author', authoredAt: '2026-12-16T11:00:00.000Z',
  approvalRequestId: randomUUID(), approvedBy: 'reviewer', approvedAt: '2026-12-16T11:30:00.000Z' })
const successor = (previous: InstrumentVersionView, state: NarSigningIdentityLifecycle['state']): NarSigningIdentityLifecycle => ({
  ...(previous.content as NarSigningIdentityLifecycle), state, sequence: (previous.content as NarSigningIdentityLifecycle).sequence + 1,
  predecessor: { versionId: previous.id, contentSha256: previous.contentSha256 },
  qualification: { providerIdentity: evidence(), historicalVerification: evidence(), rollback: evidence() },
  activationWindow: state === 'activation_approved' ? { notBefore: '2026-12-16T11:45:00.000Z', expiresAt: '2026-12-16T12:15:00.000Z' } : null,
})
let versions: InstrumentVersionView[]
const read = () => readNarSigningIdentityLifecycle(tx as never, actor, identityId)
beforeEach(() => {
  vi.resetAllMocks(); versions = [version(enrollment())]
  m.history.mockImplementation(async () => ({ current: versions.at(-1), versions, pending: [] }))
  m.approval.mockImplementation(async (_tx, _org, id) => ({ status: 'satisfied', subjectType: 'instrument_version',
    subjectId: versions.find(v => v.approvalRequestId === id)!.id, approvingLines: ['reviewer'] }))
  m.clock.mockResolvedValue([{ now }])
})

it('binds the exact organization, stable identity and provider digest without accepting credentials or aliases', () => {
  const content = enrollment(), key = narSigningIdentityInstrumentKey(org, identityId)
  expect(key.length).toBeLessThanOrEqual(100)
  expect(narSigningIdentityContentProblem('policy', key, content)).toBeNull()
  expect(narSigningIdentityContentProblem('interpretation', key, content)).not.toBeNull()
  expect(narSigningIdentityContentProblem('policy', narSigningIdentityInstrumentKey(randomUUID(), identityId), content)).not.toBeNull()
  expect(narSigningIdentityLifecycleSchema.safeParse({ ...content, secret: 'not-accepted' }).success).toBe(false)
  expect(narSigningIdentityLifecycleSchema.safeParse({ ...content, activationExecuted: true }).success).toBe(false)
})
it.each(['nar-default', 'latest', 'legacy-key', 'A'.repeat(32)])('refuses alias or noncanonical provider identity %s', keyId => {
  const content = enrollment(); content.identity.keyId = keyId
  content.identitySha256 = instrumentContentHash(content.identity)
  expect(narSigningIdentityLifecycleSchema.safeParse(content).success).toBe(false)
})
it.each(['http://controlled-vault.vault.azure.net', 'https://controlled-vault.vault.azure.net?sig=secret', 'https://credential@controlled-vault.vault.azure.net', 'https://controlled-vault.vault.azure.net/secrets/key'])('rejects ambiguous or credentialed provider namespace %s', vaultOrigin => {
  const content = enrollment(); content.identity.vaultOrigin = vaultOrigin; content.identitySha256 = instrumentContentHash(content.identity)
  expect(narSigningIdentityLifecycleSchema.safeParse(content).success).toBe(false)
})
it('reconciles every independently adopted predecessor, retains verification metadata and executes no activation', async () => {
  for (const state of ['qualified', 'activation_approved', 'verification_only', 'revoked'] as const) {
    versions.push(version(successor(versions.at(-1)!, state)))
    const result = await read()
    expect(result).toMatchObject({ state: 'adopted', identity: { state }, activationExecuted: false, providerVerified: false, signingAuthorized: false,
      activationApprovalEffective: state === 'activation_approved' })
  }
  expect(await read()).toMatchObject({ historicalVerificationReview: 'revocation_review_required' })
})
it('permits immediate documentary revocation before qualification, but no resurrection or direct enrollment activation', () => {
  const first = enrollment(), revoked = { ...first, state: 'revoked' as const, sequence: 2, predecessor: { versionId: randomUUID(), contentSha256: 'a'.repeat(64) } }
  expect(narSigningIdentityLifecycleSchema.safeParse(revoked).success).toBe(true)
  expect(narSigningIdentitySuccessorAllowed(first, revoked)).toBe(true)
  expect(narSigningIdentitySuccessorAllowed(first, { ...revoked, state: 'activation_approved' })).toBe(false)
  expect(narSigningIdentitySuccessorAllowed(revoked, { ...revoked, state: 'qualified', sequence: 3 })).toBe(false)
})
it.each(['missing-predecessor', 'substituted-provider', 'substituted-digest', 'skipped-state', 'changed-qualification'])('refuses %s instead of falling back to an earlier approved identity', async bad => {
  versions.push(version(successor(versions[0], 'qualified')))
  const content = successor(versions[1], 'activation_approved')
  if (bad === 'missing-predecessor') content.predecessor!.versionId = randomUUID()
  if (bad === 'substituted-provider') { content.identity = { ...content.identity, vaultOrigin: 'https://different-vault.vault.azure.net' }; content.identitySha256 = instrumentContentHash(content.identity) }
  if (bad === 'substituted-digest') content.identitySha256 = 'c'.repeat(64)
  if (bad === 'skipped-state') content.sequence++
  if (bad === 'changed-qualification') content.qualification!.rollback.sha256 = 'c'.repeat(64)
  versions.push(version(content))
  expect(await read()).toMatchObject({ state: 'adoption_required', signingAuthorized: false })
})
it.each(['wrong-subject', 'wrong-version', 'self-approval', 'unadopted', 'future-approval', 'changed-content'])('rejects %s in retained governance evidence', async bad => {
  if (bad === 'self-approval') versions[0].approvedBy = versions[0].authoredBy
  if (bad === 'future-approval') versions[0].approvedAt = '2026-12-17T12:00:00.000Z'
  if (bad === 'changed-content') (versions[0].content as NarSigningIdentityLifecycle).reason = 'Substituted documentary authority'
  if (['wrong-subject', 'wrong-version', 'unadopted'].includes(bad)) m.approval.mockResolvedValue({ status: bad === 'unadopted' ? 'open' : 'satisfied',
    subjectType: bad === 'wrong-subject' ? 'other' : 'instrument_version', subjectId: bad === 'wrong-version' ? randomUUID() : versions[0].id, approvingLines: ['reviewer'] })
  expect(await read()).toMatchObject({ state: 'adoption_required', signingAuthorized: false })
})
it('bounds activation intent by database time and refuses an unavailable clock', async () => {
  versions.push(version(successor(versions[0], 'qualified'))); versions.push(version(successor(versions[1], 'activation_approved')))
  m.clock.mockResolvedValue([{ now: '2026-12-16T12:15:00.000Z' }])
  expect(await read()).toMatchObject({ state: 'adopted', activationApprovalEffective: false, activationExecuted: false })
  m.clock.mockResolvedValue([]); await expect(read()).rejects.toThrow('CLOCK_UNAVAILABLE')
})
it('refuses an unauthorized actor before reading institutional identity or the database clock', async () => {
  m.administrator.mockRejectedValue(new Error('denied'))
  await expect(read()).rejects.toThrow('denied'); expect(m.history).not.toHaveBeenCalled(); expect(m.clock).not.toHaveBeenCalled()
})
