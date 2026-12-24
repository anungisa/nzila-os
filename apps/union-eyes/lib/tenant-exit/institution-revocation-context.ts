import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
import { canonicalAuditContentHash,type CanonicalAuditEntry } from '@/lib/audit/canonical-audit-chain'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import type { TenantExitActor } from './contract'
export interface InstitutionResidualSettlement {obligationId:string;kind:'legal_hold'|'privacy_notice'|'decision_proof'|'disposition';recordId:string;sourceVerified:true;receipt:Record<string,unknown>}
interface Invocation {actor:TenantExitActor;programmeId:string;expiresAt:number;settlements:()=>Promise<InstitutionResidualSettlement[]>;members:()=>Promise<{userId:string;membershipId:string|null}[]>;deny:(kind:'sessions'|'membership'|'local_status'|'case_count'|'business_count',target:string)=>Promise<number>;audit:(entry:CanonicalAuditEntry,outcome?:'success'|'failure')=>Promise<void>}
const executing=new AsyncLocalStorage<Readonly<Invocation>>()
/** Only the canonical critical2 SQL mint below establishes this context. The
 * existing member primitive may retain the already authenticated actor for this
 * exact institution while it revokes that actor's own organization session.
 * No client body, title or context-less callback can establish this scope.
 */
export function currentInstitutionRevocationActor(organizationId:string){
  const current=executing.getStore()
  return current&&current.expiresAt>Date.now()&&current.actor.organizationId===organizationId?current.actor.userId:null
}
export function currentInstitutionRevocationExecution(organizationId:string){const scope=executing.getStore();return scope&&scope.expiresAt>Date.now()&&scope.actor.organizationId===organizationId?scope:null}
export async function withInstitutionRevocationInvocation<T>(tx:RLSTx,actor:TenantExitActor,programmeId:string,input:{operationId:string;closureVersionId:string;closureSha256:string},work:()=>Promise<T>){
 const nonce=randomUUID(),exec=drizzleExecutor(tx)
 const capability=(await exec.query<{id:string}>('SELECT public.ue_exit_prepare_closure($1,$2,$3,$4,$5,$6) id',[actor.organizationId,programmeId,input.operationId,nonce,input.closureVersionId,input.closureSha256])).rows[0]?.id
 if(!capability)throw Error('EXIT_CLOSURE_PREBOUND_INVOCATION_REQUIRED')
 await persistAtomicAudit(tx,{organizationId:actor.organizationId,userId:actor.userId,action:'tenant_exit.termination_started',resourceType:'ue_tenant_exit_closure_capabilities',resourceId:capability,
  details:{programmeId,operationId:input.operationId,closureVersionId:input.closureVersionId,closureSha256:input.closureSha256,organizationOnly:true,globalAccountTermination:false,disposalAuthorized:false}})
 const scope:Invocation={actor:Object.freeze({...actor}),programmeId,expiresAt:Date.now()+5*60_000,
  settlements:async()=>(await exec.query<{receipts:InstitutionResidualSettlement[]}>('SELECT public.ue_exit_residual_settlements($1,$2,$3,$4) receipts',[actor.organizationId,programmeId,input.operationId,nonce])).rows[0].receipts,
  members:async()=>(await exec.query<{members:{userId:string;membershipId:string|null}[]}>('SELECT public.ue_exit_closure_members($1,$2,$3,$4) members',[actor.organizationId,programmeId,input.operationId,nonce])).rows[0].members,
  deny:async(kind,target)=>{
   // The person's lock comes before their session rows, as in platform-auth's session-principal-lock.ts.
   if(kind==='sessions')await exec.query(`SELECT pg_advisory_xact_lock(hashtextextended('ue.case-mail.principal:'||$1::text,0))`,[target])
   return (await exec.query<{n:number}>('SELECT public.ue_exit_revoke_member_auth($1,$2,$3,$4,$5,$6) n',[actor.organizationId,programmeId,input.operationId,nonce,target,kind])).rows[0].n
  },
  audit:async(entry,outcome='success')=>{
   if(entry.organizationId!==actor.organizationId||entry.userId!==actor.userId||!entry.resourceId)throw Error('EXIT_PREBOUND_AUDIT_SCOPE_CHANGED')
   const details=JSON.parse(JSON.stringify({...entry.details,programmeId,operationId:input.operationId,...(outcome==='failure'?{outcome}: {})})) as Record<string,unknown>
   const prior=(await exec.query<{head:string|null}>('SELECT public.ue_exit_closure_audit_head($1,$2,$3,$4) head',[actor.organizationId,programmeId,input.operationId,nonce])).rows[0]?.head
   if(prior!==null&&(typeof prior!=='string'||!/^[a-f0-9]{64}$/.test(prior)))throw Error('EXIT_PREBOUND_AUDIT_HEAD_INVALID')
   const hash=canonicalAuditContentHash({action:entry.action,resourceType:entry.resourceType,resourceId:entry.resourceId,userId:actor.userId,correlationId:'',details,previousHash:prior})
   await exec.query('SELECT public.ue_exit_closure_append_audit($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10)',[actor.organizationId,programmeId,input.operationId,nonce,randomUUID(),entry.action,entry.resourceId,JSON.stringify(details),hash,prior])
  }}
 const effects=await executing.run(Object.freeze(scope),work)
 let report=(await exec.query<{report:{allAccessEnded:boolean;accessCounts:Record<string,number>;residualClosureVerified:boolean}}>('SELECT public.ue_exit_readback_closure($1,$2,$3,$4) report',[actor.organizationId,programmeId,input.operationId,nonce])).rows[0]?.report
 if(!report)throw Error('EXIT_CLOSURE_READBACK_UNAVAILABLE')
 if(report.allAccessEnded){
  report=(await exec.query<{report:typeof report}>('SELECT public.ue_exit_complete_institution_closure($1,$2,$3,$4) report',[actor.organizationId,programmeId,input.operationId,nonce])).rows[0].report
  await scope.audit({organizationId:actor.organizationId,userId:actor.userId,action:'tenant_exit.closure_verified',resourceType:'ue_tenant_exit_programmes',resourceId:programmeId,details:{...report}})
 }
 return {capabilityId:capability,effects,report}
}
