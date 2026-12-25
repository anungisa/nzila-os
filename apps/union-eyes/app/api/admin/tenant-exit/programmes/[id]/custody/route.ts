import {z} from 'zod'
import {withApi,ApiError,zUUID} from '@/lib/api/framework'
import {db} from '@/db/db'
import type {RLSTx} from '@/lib/db/with-rls-context'
import {acceptInstitutionResidualCustody} from '@/lib/tenant-exit/institution-residuals'
export const POST=withApi({auth:{required:true,minRole:'member'},rlsOrgContext:true,body:z.strictObject({operationId:z.uuid(),obligationId:z.uuid()}),openapi:{tags:['Tenant exit'],summary:'Accept my exact named continuing obligation'}},async context=>{
 if(!context.organizationId||!context.userId||!zUUID.safeParse(context.params.id).success)throw ApiError.badRequest('Exact institution and programme required')
 return acceptInstitutionResidualCustody(db as unknown as RLSTx,{organizationId:context.organizationId,userId:context.userId},context.params.id!,context.body)
})
