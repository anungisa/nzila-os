import type {APIRequestContext} from '@playwright/test'
import {beforeEach,describe,expect,it,vi} from 'vitest'
const fixture=vi.hoisted(()=>({query:vi.fn(),inspect:vi.fn()}))
vi.mock('../db-inspect',()=>({queryOwnedRuntime:fixture.query}))
vi.mock('@/lib/audit/canonical-case-proof-status',()=>({inspectCanonicalCaseProof:fixture.inspect}))
import {refuseInvalidInvitation,verifyInvitationFirstCase} from '../../../e2e/helpers/invitation-evidence'
const id='11111111-1111-4111-8111-111111111111',auditId='22222222-2222-4222-8222-222222222222',userId='actual-invited-user'
const state={invitations:[{id,accepted_at:null}],users:[],memberships:[],sessions:[]}
const api=(status:number,error='Invalid or expired invite')=>({post:vi.fn().mockResolvedValue({status:()=>status,json:async()=>({error})})}) as unknown as APIRequestContext
const filing=()=>({claimId:id,filing:{state:'committed'},evidence:{state:'verified',resubmissionRequired:false},decision:{proof:{auditRecordId:auditId}}})
const settling=(sql:string)=>sql.includes('business-org-binding')
/** What the database holds before and after the refused request, once no page request is open. */
const committed=(before:unknown[],after=before)=>{const answers=[before,after];fixture.query.mockReset().mockImplementation(async(sql:string)=>settling(sql)?[{open:0,total:3}]:answers.shift())}
beforeEach(()=>{vi.resetAllMocks()})
describe('invitation browser evidence refuses false acceptance',()=>{
 it('accepts only the exact business refusal with unchanged committed invitation, identity, membership and session authority',async()=>{
  committed([state])
  expect((await refuseInvalidInvitation(api(400),'synthetic@example.test',{token:'fixture-only'})).status()).toBe(400)
  const snapshots=fixture.query.mock.calls.filter(([sql])=>!settling(sql))
  expect(snapshots).toHaveLength(2)
  expect(snapshots[0][0]).toContain('user_management.user_sessions')
  expect(snapshots[0][0]).toContain('user_management.organization_users')
 })
 it.each([500,401,403])('refuses HTTP %s as proof that an invalid invitation was correctly rejected',async status=>{
  committed([state])
  await expect(refuseInvalidInvitation(api(status),'synthetic@example.test',{token:'fixture-only'})).rejects.toThrow('INVALID_INVITATION_MUST_RETURN_BUSINESS_REFUSAL')
 })
 it('refuses the right status with the wrong business reason or any changed native authority',async()=>{
  committed([state])
  await expect(refuseInvalidInvitation(api(400,'Internal server error'),'synthetic@example.test',{token:'fixture-only'})).rejects.toThrow()
  committed([state],[{...state,memberships:[{role:'admin'}]}])
  await expect(refuseInvalidInvitation(api(400),'synthetic@example.test',{token:'fixture-only'})).rejects.toThrow('REFUSED_INVITATION_CHANGED_COMMITTED_AUTHORITY')
 })
 it('refuses to compare anything while a request of the page left behind is still open',async()=>{
  vi.useFakeTimers()
  try{
   fixture.query.mockImplementation(async(sql:string)=>settling(sql)?[{open:1,total:3}]:[state])
   const client=api(400),refused=expect(refuseInvalidInvitation(client,'synthetic@example.test',{token:'fixture-only'})).rejects.toThrow('PAGE_REQUESTS_DID_NOT_SETTLE')
   await vi.runAllTimersAsync();await refused
   expect(client.post).not.toHaveBeenCalled()
  }finally{vi.useRealTimers()}
 })
 it('refuses a truthy proof placeholder and any pending or recovered filing as a first sealed case',async()=>{
  for(const value of [{...filing(),decision:{proof:true}},{...filing(),evidence:{state:'pending',resubmissionRequired:false}},{...filing(),filing:{state:'recovered'}}])
   await expect(verifyInvitationFirstCase(value,userId,id)).rejects.toThrow()
  expect(fixture.query).not.toHaveBeenCalled()
 })
 it('requires the actual persisted proof actor, independent verification and returned audit identity',async()=>{
  const row={stage:'intake',auditRecordId:auditId,actorId:userId,resourceType:'grievance',record:{fixture:true}}
  fixture.query.mockResolvedValue([row]);fixture.inspect.mockResolvedValue({state:'verified',auditRecordId:auditId,decisionId:id})
  expect(await verifyInvitationFirstCase(filing(),userId,id)).toMatchObject({state:'verified',auditRecordId:auditId})
  expect(fixture.inspect).toHaveBeenCalledWith([row],'intake',{organizationId:id,claimId:id})
  fixture.query.mockResolvedValue([{...row,actorId:'foreign-user'}])
  await expect(verifyInvitationFirstCase(filing(),userId,id)).rejects.toThrow('INVITED_MEMBER_PROOF_ACTOR_REQUIRED')
  fixture.query.mockResolvedValue([row]);fixture.inspect.mockResolvedValue({state:'reconciliation_required'})
  await expect(verifyInvitationFirstCase(filing(),userId,id)).rejects.toThrow('ACTUAL_CANONICAL_INVITATION_FILING_SEAL_REQUIRED')
  fixture.inspect.mockResolvedValue({state:'verified',auditRecordId:id})
  await expect(verifyInvitationFirstCase(filing(),userId,id)).rejects.toThrow('RETURNED_PROOF_MUST_BE_THE_ACTUAL_PERSISTED_RECORD')
  fixture.query.mockResolvedValue([row,row])
  await expect(verifyInvitationFirstCase(filing(),userId,id)).rejects.toThrow('ONE_ACTUAL_CANONICAL_INTAKE_PROOF_REQUIRED')
 })
})
