import { privateAuthorTransitionKey } from '@/lib/governance/private-author-transition-key'
/** Governed private metadata author handover, using the existing policy/version and approval stores. */
import { z } from 'zod'
import { isPrivateGovernanceKey } from '@/db/auth/private-governance-authority'
import { privateAuthorTransitionAllowedIn } from '@/db/auth/private-author-transition'
import { EXIT_PORTABILITY_PREFIX } from '@/lib/tenant-exit/portability-contract'
import { PRIVATE_AUTHOR_ACCEPTANCE_MODE, PRIVATE_AUTHOR_ACCEPTANCE_PREFIX, privateAuthorTransitionSchema, privateAuthorAcceptanceSchema } from '@/lib/governance/private-author-transition-contract'
import { appendInstrumentVersion, instrumentContentHash, readInstrumentHistory } from './governance-instruments'
import { AuthorityStoreError, bindSessionActor, type SqlExecutor } from './executor'
import type { EnforcementDeps } from './enforce'
import type { AppointmentAudit } from './steward-appointment'
type Actor={organizationId:string;userId:string}
function refuse(code:string):never{throw new AuthorityStoreError('PRECONDITION',code)}
function namespace(key:string){if(!isPrivateGovernanceKey(key)&&!key.startsWith(EXIT_PORTABILITY_PREFIX))refuse('PRIVATE_AUTHOR_NAMESPACE_REQUIRED');if(key.startsWith('private-author-'))refuse('PRIVATE_AUTHOR_CONTROL_NAMESPACE_RESERVED')}
async function lock(exec:SqlExecutor,actor:Actor,key:string){await bindSessionActor(exec,actor.userId);namespace(key);for(const name of [key,privateAuthorTransitionKey(key)].sort())await exec.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`ue_instrument:${actor.organizationId}:policy:${name}`])}
export const privateAuthorProposalBody=z.strictObject({instrumentKey:z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,99}$/),predecessorVersionId:z.guid(),predecessorContentSha256:z.string().regex(/^[a-f0-9]{64}$/),newAuthorId:z.string().min(1).max(255).regex(/^[^\s\u0000-\u001f\u007f]+$/),namedApproverIds:z.array(z.string().min(1).max(255).regex(/^[^\s\u0000-\u001f\u007f]+$/)).min(2).max(10),purpose:z.string().trim().min(10).max(1000),windowHours:z.number().int().min(1).max(24),includeVisibleHistory:z.boolean()})
export async function proposePrivateAuthorTransition(exec:SqlExecutor,deps:EnforcementDeps,actor:Actor,body:z.infer<typeof privateAuthorProposalBody>,audit:AppointmentAudit){
 const input=privateAuthorProposalBody.parse(body);await lock(exec,actor,input.instrumentKey)
 const history=await readInstrumentHistory(exec,{organizationId:actor.organizationId,kind:'policy',key:input.instrumentKey}),prior=history.current
 if(!prior||prior.id!==input.predecessorVersionId||prior.contentSha256!==input.predecessorContentSha256||prior.authoredBy!==actor.userId)refuse('PRIVATE_AUTHOR_EXACT_PREDECESSOR_AUTHOR_REQUIRED')
 const refs=input.includeVisibleHistory?history.versions.filter(v=>v.approvedAt!==null&&v.id!==prior.id).map(v=>({versionId:v.id,contentSha256:v.contentSha256})):[]
 if(refs.length>16)refuse('PRIVATE_AUTHOR_HISTORY_REFERENCE_BOUND_EXCEEDED')
 const clock=(await exec.query<{now:string}>('SELECT clock_timestamp()::text AS now')).rows[0]?.now,now=Date.parse(clock??'')
 if(!Number.isFinite(now))refuse('PRIVATE_AUTHOR_CLOCK_UNAVAILABLE')
 const content=privateAuthorTransitionSchema.parse({schema:'ue.private-author-transition.v1',organizationId:actor.organizationId,instrumentKey:input.instrumentKey,
  newAuthorId:input.newAuthorId,predecessor:{versionId:prior.id,version:prior.version,contentSha256:prior.contentSha256},historicalReferences:refs,
  purpose:input.purpose,disclosure:'exact_predecessor_and_declared_history',notBefore:new Date(now).toISOString(),expiresAt:new Date(now+input.windowHours*3600000).toISOString()})
 return appendInstrumentVersion(exec,deps,{organizationId:actor.organizationId,authorUserId:actor.userId,kind:'policy',key:privateAuthorTransitionKey(input.instrumentKey),content,approval:'kernel',namedApproverIds:input.namedApproverIds},audit)
}
export async function readPrivateAuthorTransition(exec:SqlExecutor,actor:Actor,key:string){
 await lock(exec,actor,key)
 const history=await readInstrumentHistory(exec,{organizationId:actor.organizationId,kind:'policy',key:privateAuthorTransitionKey(key)})
 const current=history.current
 if(!current)return{transitionKey:privateAuthorTransitionKey(key),current:null,pending:history.pending,acceptance:null,grantsAuthority:false as const}
 const plan=privateAuthorTransitionSchema.parse(current.content)
 if(plan.organizationId!==actor.organizationId||plan.instrumentKey!==key||instrumentContentHash(plan)!==current.contentSha256)refuse('PRIVATE_AUTHOR_PLAN_BINDING_INVALID')
 const rows=(await exec.query<{id:string;content:unknown;content_sha256:string;authored_by:string;approved_at:unknown;approval_request_id:unknown}>(`SELECT id::text,content,content_sha256,authored_by,approved_at,approval_request_id FROM public.ue_governance_instrument_versions
  WHERE organization_id=$1 AND instrument_kind='policy' AND instrument_key=$2 ORDER BY version`,[actor.organizationId,PRIVATE_AUTHOR_ACCEPTANCE_PREFIX+current.id])).rows
 let acceptance:null|{id:string;acceptedAt:string;newAuthorId:string}=null
 if(rows.length){const row=rows[0],p=privateAuthorAcceptanceSchema.safeParse(row.content)
  if(rows.length!==1||!p.success||row.approved_at!==null||row.approval_request_id!==null||row.authored_by!==plan.newAuthorId||instrumentContentHash(row.content)!==row.content_sha256||p.data.organizationId!==actor.organizationId||p.data.instrumentKey!==key||p.data.transitionVersionId!==current.id||p.data.transitionContentSha256!==current.contentSha256||p.data.newAuthorId!==plan.newAuthorId)refuse('PRIVATE_AUTHOR_ACCEPTANCE_RECONCILIATION_REQUIRED')
  acceptance={id:row.id,acceptedAt:p.data.acceptedAt,newAuthorId:p.data.newAuthorId}
 }
 return{transitionKey:privateAuthorTransitionKey(key),current,pending:history.pending,acceptance,grantsAuthority:false as const}
}
export async function acceptPrivateAuthorTransition(exec:SqlExecutor,deps:EnforcementDeps,actor:Actor,input:{instrumentKey:string;transitionVersionId:string;transitionContentSha256:string},audit:AppointmentAudit){
 const view=await readPrivateAuthorTransition(exec,actor,input.instrumentKey),version=view.current
 if(!version||version.id!==input.transitionVersionId||version.contentSha256!==input.transitionContentSha256)refuse('PRIVATE_AUTHOR_CURRENT_PLAN_REQUIRED')
 const plan=privateAuthorTransitionSchema.parse(version.content)
 if(plan.newAuthorId!==actor.userId)refuse('PRIVATE_AUTHOR_NOMINEE_REQUIRED')
 if(view.acceptance)return{acceptanceVersionId:view.acceptance.id,transitionVersionId:version.id,newAuthorId:actor.userId,replayed:true,grantsAuthority:false as const}
 if(!(await privateAuthorTransitionAllowedIn(exec,actor.organizationId,input.instrumentKey,version.id,version.contentSha256,'accept')))refuse('PRIVATE_AUTHOR_CURRENT_ACCEPTANCE_REQUIRED')
 const clock=(await exec.query<{now:string}>('SELECT clock_timestamp()::text AS now')).rows[0]?.now
 if(!clock||!Number.isFinite(Date.parse(clock)))refuse('PRIVATE_AUTHOR_CLOCK_UNAVAILABLE')
 const content=privateAuthorAcceptanceSchema.parse({schema:'ue.private-author-acceptance.v1',organizationId:actor.organizationId,instrumentKey:input.instrumentKey,
  transitionVersionId:version.id,transitionContentSha256:version.contentSha256,newAuthorId:actor.userId,acceptedAt:new Date(clock).toISOString(),grantsAuthority:false})
 const saved=await appendInstrumentVersion(exec,deps,{organizationId:actor.organizationId,authorUserId:actor.userId,kind:'policy',key:PRIVATE_AUTHOR_ACCEPTANCE_PREFIX+version.id,content,approval:PRIVATE_AUTHOR_ACCEPTANCE_MODE},audit)
 return{acceptanceVersionId:saved.versionId,transitionVersionId:version.id,newAuthorId:actor.userId,replayed:false,grantsAuthority:false as const}
}
