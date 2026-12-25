import { randomUUID } from 'node:crypto'
import { PgDialect } from 'drizzle-orm/pg-core'
import { getDecisionType } from '@nzila/decision-core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { authorizePlatformDecision } from '../platform-decision-obligation'
import { createNarProviderQualificationAdmission } from '../nar-provider-qualification-admission'
const m=vi.hoisted(()=>({execute:vi.fn(),active:vi.fn()}))
vi.mock('@/db/system-context-storage',()=>({getActiveSystemDb:m.active}))
vi.mock('@/lib/db/system-transaction-scope',()=>({withSystemContext:(fn:(tx:unknown)=>unknown)=>fn({execute:m.execute})}))
const now=Date.parse('2026-12-16T12:00:00.000Z'),org=randomUUID(),candidate='a'.repeat(40)
function fixture(recovery=false){
 const scenarios=(['ledger_failure_orphan','same_decision_concurrency']as const).map(id=>{
  const claimId=randomUUID()
  const envelope=authorizePlatformDecision('union.case.escalated',claimId,{organizationId:org,resourceId:claimId,actionType:'case:escalate',
   actor:{id:'synthetic-owner-member',type:'user',authorityScope:['case:escalate']},authorityScope:['case:escalate'],input:{caseId:claimId,reason:'escalated_to_grievance'},
   policy:{id:'labour.case.escalation',version:'1.0.0',domain:'labour'}},{operation:'POST /api/cases/[caseId]/escalate'})
  const lease={decisionId:envelope.decisionId,leaseId:randomUUID(),...(recovery?{recoveryAttemptId:randomUUID(),recoveryGeneration:2}:{})}
  return {id,decisionId:envelope.decisionId,envelope,lease}
 })
 const nativeSettlement={contract:'ue.nar.native-settlement-qualification.v1',canonicalDatabaseName:'ue_nar_qualification_canonical_fixture',platformDatabaseName:'ue_nar_qualification_platform_fixture',fixtureOrganizationId:org,maxNewObjects:2,cases:scenarios}
 const plan={contract:'ue.nar.provider-recovery-qualification.v1',candidate,authorizationReference:'owner:synthetic',expiresAt:'2026-12-16T13:00:00.000Z',
  account:'ownedfixture',container:'ue-nar-qualification-owned',fixtureOrganizationId:org,acceptsNonDisposableImmutableObjects:true,retentionYears:7,maxNewObjects:3,
  cases:[{id:'create_locked',mode:'create_only',expected:'verified',envelope:{record:{organizationId:org,decisionType:'nar.provider.qualification',resourceType:'qualification'}}}],nativeSettlement}
 const selected=scenarios[0],decision=selected.envelope.decision
 const context={decisionType:selected.envelope.decisionType,actionType:selected.envelope.actionType,entry:getDecisionType(selected.envelope.decisionType)!}
 const row={organizationId:org,claimId:decision.resourceId,operation:'escalation',actorId:decision.actor.id,envelope:selected.envelope,digest:selected.envelope.envelopeDigest}
 const database={database:nativeSettlement.canonicalDatabaseName,role:'union_eyes_system',version:'160006'}
 return {plan,selected,decision,context,row,database}
}
function transport(f:ReturnType<typeof fixture>,options:{database?:unknown[];producer?:unknown[]}={}){
 m.execute.mockImplementation(async statement=>{
  const q=new PgDialect().sqlToQuery(statement)
  return {rows:q.sql.includes('current_database()')?options.database??[f.database]:options.producer??[f.row]}
 })
}
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(now);vi.resetAllMocks();m.active.mockReturnValue(undefined)})
afterEach(()=>vi.useRealTimers())
it('adds actual native identity and immutable original-lease admission to the exact captured owner plan',async()=>{
 const f=fixture();transport(f);const a=createNarProviderQualificationAdmission(f.plan,candidate)
 await expect(a.admit(f.selected.lease,f.decision,f.context)).resolves.toBeUndefined()
 const queries=m.execute.mock.calls.map(([statement])=>new PgDialect().sqlToQuery(statement))
 expect(queries).toHaveLength(2);expect(queries[0].sql).toContain('current_database()')
 expect(queries[1].sql).toContain("status = 'processing' AND lease_expires_at > statement_timestamp()")
 expect(queries[1].params).toEqual([f.selected.decisionId,f.selected.lease.leaseId])
 f.plan.candidate='b'.repeat(40)
 await expect(a.admit(f.selected.lease,f.decision,f.context)).resolves.toBeUndefined()
})
it('retains the real CR-25 recovery-generation/live-authority fence without original-lease fallback',async()=>{
 const f=fixture(true);transport(f)
 await createNarProviderQualificationAdmission(f.plan,candidate).admit(f.selected.lease,f.decision,f.context)
 const q=new PgDialect().sqlToQuery(m.execute.mock.calls[1][0])
 expect(q.sql).toContain('public.ue_decision_proof_recovery_live(a.id) IS TRUE')
 expect(q.params).toEqual([f.selected.decisionId,f.selected.lease.recoveryAttemptId,2,f.selected.lease.leaseId])
})
it('checks both sides of provider work through fresh native and producer reads',async()=>{
 const f=fixture();transport(f);const provider=vi.fn().mockResolvedValue('read-back')
 await expect(createNarProviderQualificationAdmission(f.plan,candidate).aroundProvider(f.selected.lease,f.decision,f.context,provider)).resolves.toBe('read-back')
 expect(provider).toHaveBeenCalledTimes(1);expect(m.execute).toHaveBeenCalledTimes(4)
})
it.each([{database:'foreign_database'},{role:'union_eyes_runtime'},{version:'150006'}])('refuses substituted native scope %j before reading a producer lease',async override=>{
 const f=fixture();transport(f,{database:[{...f.database,...override}]})
 await expect(createNarProviderQualificationAdmission(f.plan,candidate).admit(f.selected.lease,f.decision,f.context)).rejects.toThrow('OWNED_NATIVE_DATABASE_REQUIRED')
 expect(m.execute).toHaveBeenCalledTimes(1)
})
it.each([{rows:[]},{rows:[{},{}]}])('refuses absent or ambiguous native scope %j',async({rows})=>{
 const f=fixture();transport(f,{database:rows})
 await expect(createNarProviderQualificationAdmission(f.plan,candidate).admit(f.selected.lease,f.decision,f.context)).rejects.toThrow('OWNED_NATIVE_DATABASE_REQUIRED')
})
it('refuses a valid-looking owner scenario when its actual canonical lease has expired',async()=>{
 const f=fixture();transport(f,{producer:[]})
 await expect(createNarProviderQualificationAdmission(f.plan,candidate).admit(f.selected.lease,f.decision,f.context)).rejects.toThrow('SIGNING_LEASE_NOT_CURRENT')
 expect(m.execute).toHaveBeenCalledTimes(2)
})
it('refuses a substituted actual immutable producer despite a self-consistent caller plan',async()=>{
 const f=fixture();transport(f,{producer:[{...f.row,digest:'f'.repeat(64)}]})
 await expect(createNarProviderQualificationAdmission(f.plan,candidate).admit(f.selected.lease,f.decision,f.context)).rejects.toThrow('SIGNING_BINDING_INVALID')
})
it.each(['decision','organization','lease','context']as const)('refuses undeclared %s scope before any native read',async field=>{
 const f=fixture();transport(f);const a=createNarProviderQualificationAdmission(f.plan,candidate)
 const decision={...f.decision,...(field==='decision'?{id:randomUUID()}:field==='organization'?{organizationId:randomUUID()}:{})}
 const lease={...f.selected.lease,...(field==='lease'?{leaseId:randomUUID()}:{})}
 const context={...f.context,...(field==='context'?{actionType:'forged-action'}:{})}
 await expect(a.admit(lease,decision,context)).rejects.toThrow(/DECLARED_(LEASE|PRODUCER)_REQUIRED/)
 expect(m.execute).not.toHaveBeenCalled()
})
it('refuses ambient uncommitted authority before provider work',async()=>{
 const f=fixture();transport(f);m.active.mockReturnValue({});const provider=vi.fn()
 await expect(createNarProviderQualificationAdmission(f.plan,candidate).aroundProvider(f.selected.lease,f.decision,f.context,provider)).rejects.toThrow('COMMITTED_LEASE_REQUIRED')
 expect(provider).not.toHaveBeenCalled();expect(m.execute).not.toHaveBeenCalled()
})
it('rechecks finite owner expiry after provider work instead of treating successful I/O as admission',async()=>{
 const f=fixture();transport(f);const a=createNarProviderQualificationAdmission(f.plan,candidate)
 await expect(a.aroundProvider(f.selected.lease,f.decision,f.context,async()=>{vi.setSystemTime(now+3_600_000);return 'unadmitted-result'})).rejects.toThrow('CURRENT_BOUNDED_OWNER_AUTHORITY_REQUIRED')
 expect(m.execute).toHaveBeenCalledTimes(2)
})
it('refuses a lease lost during failed provider work through the actual live-lease check',async()=>{
 const f=fixture();transport(f);const a=createNarProviderQualificationAdmission(f.plan,candidate)
 await expect(a.aroundProvider(f.selected.lease,f.decision,f.context,async()=>{transport(f,{producer:[]});throw Error('untrusted-provider-detail')})).rejects.toThrow('SIGNING_LEASE_NOT_CURRENT')
 expect(m.execute).toHaveBeenCalledTimes(4)
})
it('refuses an owner plan for another candidate before returning runtime hooks',()=>{
 const f=fixture();expect(()=>createNarProviderQualificationAdmission(f.plan,'b'.repeat(40))).toThrow('CANDIDATE_MISMATCH')
 expect(m.execute).not.toHaveBeenCalled()
})

it('refuses any undeclared scenario-to-lease binding before returning a native provider hook',()=>{
 const f=fixture();f.plan.nativeSettlement.cases[1].lease.decisionId=randomUUID()
 expect(()=>createNarProviderQualificationAdmission(f.plan,candidate)).toThrow('DECLARED_PRODUCER_REQUIRED')
 expect(m.execute).not.toHaveBeenCalled()
})
