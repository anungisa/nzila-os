import { refusalCodeOf } from '@/lib/api/db-client-errors'
import {withApi,ApiError,zUUID} from '@/lib/api/framework'
import {db} from '@/db/db'
import type {RLSTx} from '@/lib/db/with-rls-context'
import {readInstitutionWorkbench,proposeInstitutionWorkbench,inspectInstitutionWorkbenchDocument} from '@/lib/tenant-exit/institution-workbench'
import {institutionWorkbenchAction} from '@/lib/tenant-exit/institution-workbench-contract'
export const dynamic='force-dynamic'
function actor(organizationId:string|null|undefined,userId:string|null|undefined,id:string|undefined){if(!organizationId||!userId||!zUUID.safeParse(id).success)throw ApiError.badRequest('Exact institution and programme required');return {organizationId,userId}}
function refusal(error:unknown):never{const refused=refusalCodeOf(error,/^EXIT_[A-Z_]{1,110}$/);if(refused)throw ApiError.conflict(refused);throw error}
export const GET=withApi({auth:{required:true,minRole:'admin'},rlsOrgContext:true,openapi:{tags:['Admin','Tenant exit'],summary:'Read the actual institution catalogue, adopted keys and durable exit progress'}},async context=>{
 const a=actor(context.organizationId,context.userId,context.params.id)
 try{return await readInstitutionWorkbench(db as unknown as RLSTx,a,context.params.id!)}catch(error){refusal(error)}
})
export const POST=withApi({auth:{required:true,minRole:'admin'},rlsOrgContext:true,body:institutionWorkbenchAction,openapi:{tags:['Admin','Tenant exit'],summary:'Inspect an authorized document generation or propose exact institutional classification and key enrollment'}},async context=>{
 const a=actor(context.organizationId,context.userId,context.params.id)
 try{return context.body.action==='inspect_document'?await inspectInstitutionWorkbenchDocument(db as unknown as RLSTx,a,context.params.id!,{documentId:context.body.documentId,versionId:context.body.versionId}):await proposeInstitutionWorkbench(db as unknown as RLSTx,a,context.params.id!,context.body)}catch(error){refusal(error)}
})
