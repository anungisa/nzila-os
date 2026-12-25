import { z } from 'zod'
import { withApi } from '@/lib/api/framework'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import { GOVERNANCE_AUTHORITY_AUTH, parseBody, requireActor, runAuthority } from '@/lib/governance/authority-route-support'
import { nationalBranchReportRequestSchema } from '@/lib/governance/branch-reporting-contract'
import { publishBranchReport, readNationalBranchReport } from '@/lib/governance/branch-reporting'
export const dynamic='force-dynamic'
const bodySchema=z.discriminatedUnion('action',[
 z.strictObject({action:z.literal('publish')}),
 nationalBranchReportRequestSchema.extend({action:z.literal('read_national')}),
])
/** Both actions commit their audit atomically. There is no row or arbitrary aggregate endpoint. */
export const POST=withApi({auth:GOVERNANCE_AUTHORITY_AUTH,rlsOrgContext:false,
 openapi:{tags:['Governance'],summary:'Publish one governed branch snapshot or read the exact22-branch safe national aggregate'}},
 async({body,organizationId,userId})=>{
  const actor=requireActor({organizationId,userId}),parsed=parseBody(body,bodySchema)
  if(!parsed.ok)return parsed.response
  return runAuthority(actor,async(exec,tx)=>parsed.data.action==='publish'
   ?publishBranchReport(exec,actor,entry=>persistAtomicAudit(tx,entry))
   :readNationalBranchReport(exec,actor,{branchOrganizationIds:parsed.data.branchOrganizationIds},entry=>persistAtomicAudit(tx,entry)))
 })
