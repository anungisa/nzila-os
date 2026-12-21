import {revokeSupportAccessIn} from '@/lib/support-access/support-access-service'
import {revokeInboundSource,revokeSourceCredential} from '@/lib/integrations/inbound/inbound-source-admin'
import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import { readTenantExitClosurePlan } from './closure-plan'
import { memberAccessRevoker } from './member-revocation'
import { EXIT_BUSINESS_ACCESS_SURFACES } from './access-surfaces'
import { readInstitutionResidualContinuity } from './institution-residuals'
import { withInstitutionRevocationInvocation,currentInstitutionRevocationExecution } from './institution-revocation-context'
import type { InstitutionTransferPorts } from './institution-transfer'
import type { TenantExitActor } from './contract'
/** Canonical current approval and exact adopted plan are consumed before the
 * existing member primitive ends the initiating administrator's own session.
 * An independent closed aggregate reader then measures all fourteen surfaces
 * in the same prebound invocation, even when membership cannot bind anew.
 * The outcome is durable; partial side effects are reported and never promoted
 * to successful termination or residual closure.
 */
export async function terminateInstitutionAccess(ports:Pick<InstitutionTransferPorts,'transaction'>,actor:TenantExitActor,programmeId:string,operationId:string){
 return ports.transaction(async tx=>{
  const exec=drizzleExecutor(tx)
  const programme=(await exec.query<{id:string;proposedBy:string;approvalRequestId:string;phase:string;effectiveAt:string;manifestSha256:string}>(`SELECT id::text,proposed_by AS "proposedBy",approval_request_id::text AS "approvalRequestId",phase,effective_at::text AS "effectiveAt",manifest_sha256 AS "manifestSha256" FROM public.ue_tenant_exit_programmes WHERE organization_id=$1 AND id=$2`,[actor.organizationId,programmeId])).rows[0]
  if(!programme||programme.phase!=='delivered')throw Error('EXIT_TERMINATION_DELIVERY_REQUIRED')
  const plan=await readTenantExitClosurePlan(tx,actor,programme)
  if(plan.state!=='adopted'||plan.effectiveAt>Date.now()||plan.expiresAt<=Date.now())throw Error('EXIT_TERMINATION_ADOPTED_CURRENT_PLAN_REQUIRED')
  if(plan.plannedAccessSurfaces.some(surface=>surface.handling==='retain_for_residual'))throw Error('EXIT_NARROW_RESIDUAL_ACCESS_ADAPTER_REQUIRED')
  return withInstitutionRevocationInvocation(tx,actor,programmeId,{operationId,closureVersionId:plan.versionId,closureSha256:plan.contentSha256},async()=>{
   await readInstitutionResidualContinuity(tx,actor,programmeId)
   const failures:unknown[]=[]
   const attempts:{surface:string;status:'revoked'|'retained'|'refused';reason?:string}[]=[]
   for(const [index,surface] of EXIT_BUSINESS_ACCESS_SURFACES.entries()){
    const handling=plan.plannedAccessSurfaces.find(s=>s.surface===surface.surface)?.handling
    if(handling!=='terminate'){attempts.push({surface:surface.surface,status:'retained'});continue}
    const savepoint='exit_surface_'+index
    await exec.query('SAVEPOINT '+savepoint)
    try{
     // Source-owned writers preserve their exact row authority and audit contract.
     // The remaining fixed surfaces retain their existing guards and deny-only delta.
     const rows=(await exec.query<Record<string,string>>(`SELECT id::text${surface.surface==='inbound_sources'?',source_key':surface.surface==='inbound_credentials'?',key_id':''} FROM public.${surface.table} WHERE organization_id=$1 AND ${surface.live} ORDER BY id LIMIT 5001`,[actor.organizationId])).rows
     if(rows.length>5000)throw Error('EXIT_BUSINESS_SURFACE_BOUNDS')
     for(const row of rows){
      if(surface.surface==='inbound_sources')await revokeInboundSource(tx,{organizationId:actor.organizationId,sourceKey:row.source_key,actorId:actor.userId,reason:'Governed institutional exit'})
      else if(surface.surface==='inbound_credentials')await revokeSourceCredential(tx,{organizationId:actor.organizationId,keyId:row.key_id,actorId:actor.userId})
      else if(surface.surface==='support_grants')await revokeSupportAccessIn(tx,{organizationId:actor.organizationId,grantId:row.id,revokedBy:actor.userId})
      else{
       await exec.query(`UPDATE public.${surface.table} SET ${surface.revoke} WHERE organization_id=$1 AND id=$3 AND ${surface.live}`,[actor.organizationId,actor.userId,row.id])
       await persistAtomicAudit(tx,{organizationId:actor.organizationId,userId:actor.userId,action:'tenant_exit.access_binding_revoked',resourceType:surface.table,resourceId:row.id,details:{programmeId,operationId,surface:surface.surface,organizationOnly:true}})
      }
     }
     if(surface.surface==='support_grants'){
      // This existing deferred guard requires a currently active administrator.
      // Check its exact source-owned constraint before ending that actor's session.
      await exec.query('SET CONSTRAINTS public.ue_support_grant_atomic_audit IMMEDIATE')
      await exec.query('SET CONSTRAINTS public.ue_support_grant_atomic_audit DEFERRED')
     }
     await persistAtomicAudit(tx,{organizationId:actor.organizationId,userId:actor.userId,action:'tenant_exit.access_surface_revoked',resourceType:surface.table,resourceId:programmeId,details:{programmeId,operationId,surface:surface.surface,organizationOnly:true}})
     await exec.query('RELEASE SAVEPOINT '+savepoint);attempts.push({surface:surface.surface,status:'revoked'})
    }catch(error){
     failures.push({surface:surface.surface,error})
     await exec.query('ROLLBACK TO SAVEPOINT '+savepoint);await exec.query('RELEASE SAVEPOINT '+savepoint)
     attempts.push({surface:surface.surface,status:'refused',reason:typeof error==='object'&&error!==null&&'code' in error?String(error.code):'SOURCE_WRITER_REFUSED'})
    }
   }
   if(attempts.some(attempt=>attempt.status==='refused'))throw Object.assign(Error('EXIT_BUSINESS_SURFACE_WRITER_REFUSED'),{cause:failures})
   if(await currentInstitutionRevocationExecution(actor.organizationId)!.deny('business_count',actor.userId)!==0)throw Error('EXIT_BUSINESS_ACCESS_REMAINS')
   const memberships=await memberAccessRevoker(tx)(actor.organizationId,actor.userId)
   return {attempts,memberships}
  })
 })
}
