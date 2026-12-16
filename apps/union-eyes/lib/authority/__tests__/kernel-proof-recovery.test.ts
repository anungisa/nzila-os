import { expect, it } from 'vitest'
import { decide } from '../kernel'
import type { AuthorityFacts, ProofObligationFacts } from '../ontology'
import { NOW, ORG, ORG_B, CASE_ID, REVIEW_ID, U, ago, ahead, facts, mandate, recusal, ref, request } from './fixtures'

const proof: ProofObligationFacts = { kind: 'proof_obligation', id: REVIEW_ID, organizationId: ORG, claimId: CASE_ID,
  status: 'quarantined', envelopeDigest: 'a'.repeat(64), failureCode: 'PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED',
  attempts: 12, recoveryGeneration: 0, lifetimeAttempts: 12, generationBudget: 12, activeRecoveryId: null }
const authorization = () => mandate({ principalUserId: U.reviewer, kind: 'governance_review', powers: ['recover_proof'],
  scope: { resourceIds: [REVIEW_ID] }, acceptedAt: ago(1000), requiresAcceptance: true })
const authorized = () => facts(U.reviewer, ['governance_reviewer'], { mandates: [authorization()] })
const check = (f = authorized(), metadata = proof, action: 'proof:inspect' | 'proof:recover' = 'proof:recover') =>
  decide(request(U.reviewer, action, ref('proof_obligation', REVIEW_ID)), f, metadata, NOW)

it('admits only the exact explicitly powered accepted mandate and records the actual authority source', () => {
  expect(check()).toMatchObject({ effect: 'allow', authority: [{ kind: 'mandate', id: authorization().id }] })
  expect(check(authorized(), proof, 'proof:inspect')).toMatchObject({ effect: 'allow', obligations: expect.arrayContaining(['read_only', 'audit_required']) })
})
it.each(['member', 'officer', 'executive', 'governance_reviewer'] as const)('a %s title alone grants no proof metadata or recovery', capacity => {
  const f = facts(U.reviewer, [capacity])
  expect(check(f).effect).toBe('deny'); expect(check(f, proof, 'proof:inspect').effect).toBe('deny')
})
it.each([
  { powers: ['monitor'] }, { scope: { resourceIds: [CASE_ID] } }, { acceptedAt: null },
  { acceptedAt: ahead(1) }, { status: 'revoked', revokedAt: ago(1) }, { status: 'suspended' },
  { expiresAt: ago(1) }, { effectiveAt: ahead(1) }, { grantedBy: U.reviewer },
  { scope: { resourceIds: 'not-an-array' } },
])('refuses missing, substituted, malformed, unaccepted or revoked recovery authority: %j', changes => {
  const m = { ...authorization(), ...changes } as ReturnType<typeof authorization>
  expect(check(facts(U.reviewer, ['governance_reviewer'], { mandates: [m] })).effect).toBe('deny')
})
it('refuses cross-organization scope and original-case or obligation recusals', () => {
  expect(check(authorized(), { ...proof, organizationId: ORG_B }).effect).toBe('deny')
  for (const resource of [ref('proof_obligation', REVIEW_ID), ref('case', CASE_ID)]) {
    expect(check({ ...authorized(), recusals: [recusal({ principalUserId: U.reviewer, resource })] }).effect).toBe('deny')
  }
})
it('refuses a delegated recovery even if the holder independently has this mandate', () => {
  const req = request(U.reviewer, 'proof:recover', ref('proof_obligation', REVIEW_ID), { delegationId: authorization().id })
  expect(decide(req, authorized(), proof, NOW).effect).toBe('deny')
})
it('preserves governance-review segregation from a simultaneous operational office', () => {
  const operational = mandate({ id: CASE_ID, principalUserId: U.reviewer, kind: 'executive_office', powers: ['approve'], scope: {} })
  expect(check({ ...authorized(), mandates: [authorization(), operational] }).effect).toBe('deny')
})
it('refuses removed membership and unauthenticated or mismatched principals', () => {
  for (const f of [
    { ...authorized(), memberships: [] },
    { ...authorized(), principal: { userId: U.reviewer, authenticated: false } },
    { ...authorized(), principal: { userId: U.other, authenticated: true } },
    { ...authorized(), memberships: authorized().memberships.map(m => ({ ...m, status: 'revoked' })) },
  ] as AuthorityFacts[]) expect(check(f).effect).toBe('deny')
})
it.each(['pending', 'processing', 'settled'] as const)('permits scoped inspection of %s but refuses a recovery transition', status => {
  expect(check(authorized(), { ...proof, status }).effect).toBe('deny')
  expect(check(authorized(), { ...proof, status }, 'proof:inspect').effect).toBe('allow')
})
it.each([
  { envelopeDigest: 'unverified' }, { generationBudget: 0 }, { attempts: 13 },
  { recoveryGeneration: -1 }, { lifetimeAttempts: 0 }, { lifetimeAttempts: Number.POSITIVE_INFINITY },
])('refuses contradictory source metadata: %j', changed => {
  expect(check(authorized(), { ...proof, ...changed }).effect).toBe('deny')
})
