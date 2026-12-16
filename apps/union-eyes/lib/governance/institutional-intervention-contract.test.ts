import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { institutionalInterventionSchema, interventionScopeProblem, interventionInstrumentKey, targetReviewPowers } from './institutional-intervention-contract'
import { instrumentContentProblem } from './instrument-content'

const parent = randomUUID(), child = randomUUID(), documentId = randomUUID()
const policy = { schema: 'ue.institutional-intervention.v1', parentOrganizationId: parent, constituentOrganizationId: child,
  governingInstrument: 'Synthetic adopted constitutional instrument', evidenceReferences: [{ documentId, sha256: 'a'.repeat(64) }],
  allowedPowers: ['review_governance_recovery'], effectiveAt: '2026-01-01T00:00:00Z', expiresAt: '2027-01-01T00:00:00Z',
  maximumTermDays: 180, delegation: 'prohibited', constituentAdmission: 'independent_target_kernel_required', restoration: 'review_each_suspended_mandate' }
const proposal = { parentOrganizationId: parent, constituentOrganizationId: child, sourceInstrument: policy.governingInstrument,
  evidenceReferences: policy.evidenceReferences, requestedPowers: policy.allowedPowers, effectiveAt: '2026-06-01T00:00:00Z', expiresAt: '2026-08-01T00:00:00Z' }
const at = Date.parse('2026-07-01T00:00:00Z')
it('admits only exact adopted scope and reserves its constituent-bound instrument key', () => {
  expect(interventionScopeProblem(policy, proposal, at)).toBeNull()
  expect(instrumentContentProblem('policy', interventionInstrumentKey(child), policy)).toBeNull()
  expect(instrumentContentProblem('protocol', interventionInstrumentKey(child), policy)).not.toBeNull()
  expect(instrumentContentProblem('policy', interventionInstrumentKey(parent), policy)).not.toBeNull()
})
it.each([
  { parentOrganizationId: child }, { constituentOrganizationId: parent }, { sourceInstrument: 'Substituted source' },
  { requestedPowers: ['coordinate_governance_restoration'] }, { requestedPowers: ['review_governance_recovery', 'review_governance_recovery'] },
  { evidenceReferences: [{ documentId, sha256: 'b'.repeat(64) }] }, { evidenceReferences: [] },
  { effectiveAt: 'invalid' }, { expiresAt: '2027-02-01T00:00:00Z' },
])('refuses substituted or out-of-scope intervention %j', over => {
  expect(interventionScopeProblem(policy, { ...proposal, ...over }, at)).not.toBeNull()
})
it('refuses invalid clocks, expired instruments, arbitrary trustee powers and delegation', () => {
  expect(interventionScopeProblem(policy, proposal, Number.NaN)).not.toBeNull()
  expect(interventionScopeProblem(policy, proposal, Date.parse(policy.expiresAt))).not.toBeNull()
  for (const over of [{ delegation: 'permitted' }, { allowedPowers: ['case:read'] }, { maximumTermDays: 731 },
    { targetMandate: { id: randomUUID(), trusteeUserId: 'trustee', reviewIds: [randomUUID()], powers: ['administer_branch'] } }]) {
    expect(institutionalInterventionSchema.safeParse({ ...policy, ...over }).success).toBe(false)
  }
})

it('permits explicitly enumerated existing review powers without supplying defaults or broader authority',()=>{
  const target={id:randomUUID(),trusteeUserId:'independent-trustee',reviewIds:[randomUUID()],powers:[...targetReviewPowers]}
  expect(institutionalInterventionSchema.safeParse({...policy,targetMandate:target}).success).toBe(true)
  for(const powers of [[],['monitor','monitor'],['place_legal_hold'],['case:read'],undefined]){
    expect(institutionalInterventionSchema.safeParse({...policy,targetMandate:{...target,powers}}).success).toBe(false)
  }
})
