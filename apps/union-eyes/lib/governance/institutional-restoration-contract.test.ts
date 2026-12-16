import { randomUUID } from 'node:crypto'
import { expect,it } from 'vitest'
import { institutionalRestorationSchema, restorationPolicyKey } from './institutional-restoration-contract'
import { instrumentContentProblem } from './instrument-content'
const org=randomUUID(),mandate=randomUUID(),review=randomUUID()
const plan={schema:'ue.institutional-restoration.v1',organizationId:org,purpose:'restore_offices',
  predecessor:{policyVersionId:randomUUID(),policyContentSha256:'a'.repeat(64),mandateId:mandate},
  recorderUserId:'recorder',recorderMandateId:randomUUID(),recorderScopeSha256:'b'.repeat(64),reason:'Synthetic exact restoration plan',
  reviewDispositions:[{reviewId:review,disposition:'closed'}],suspendedMandateIds:[],
  officeMandates:[{mandateId:randomUUID(),holderUserId:'office-holder',scopeSha256:'c'.repeat(64)}]}
it('requires exact target-bound closure, recorder office and current restored office scope commitments',()=>{
  expect(institutionalRestorationSchema.safeParse(plan).success).toBe(true)
  expect(instrumentContentProblem('policy',restorationPolicyKey(org),plan)).toBeNull()
  expect(instrumentContentProblem('policy',restorationPolicyKey(randomUUID()),plan)).not.toBeNull()
  expect(instrumentContentProblem('interpretation',restorationPolicyKey(org),plan)).not.toBeNull()
})
it.each([
  {...plan,officeMandates:[]}, {...plan,recorderMandateId:undefined}, {...plan,recorderScopeSha256:'invalid'},
  {...plan,officeMandates:[{mandateId:randomUUID(),holderUserId:'office-holder'}]},
  {...plan,reviewDispositions:[...plan.reviewDispositions,...plan.reviewDispositions]},
  {...plan,reviewDispositions:[{reviewId:review,disposition:'transfer_to_successor'}]},
  {...plan,acceptedOffices:true},
  {...plan,purpose:'successor',successor:{...plan.predecessor}},
])('refuses unbound authority, unsupported assurances and incomplete transition facts %#',invalid=>{
  expect(institutionalRestorationSchema.safeParse(invalid).success).toBe(false)
})
