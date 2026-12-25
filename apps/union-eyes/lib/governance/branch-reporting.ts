import { z } from 'zod'
import type { SqlExecutor } from '@/lib/authority/store/executor'
import { AuthorityStoreError, bindSessionActor } from '@/lib/authority/store/executor'
import type { AuthorityActor } from './authority-route-support'
import type { AppointmentAudit } from '@/lib/authority/store/steward-appointment'
import { BRANCH_REPORTING_CATALOG_QUERY, branchReportingAuthorityViolations } from '@/db/auth/branch-reporting-authority'
import { BRANCH_REPORTING_HONESTY, nationalBranchReportRequestSchema } from './branch-reporting-contract'
import { guardBenchmarkClaim } from '@/lib/oci/benchmark/publicationGuard'

const publicationSchema=z.strictObject({publicationId:z.guid(),publicationMonth:z.string(),metricSet:z.literal('primary_intake_phase_counts_v1'),immutable:z.literal(true)})
const band=z.strictObject({lower:z.number().int().nonnegative(),upper:z.number().int().nonnegative()}).refine(x=>x.lower%20===0&&x.upper===x.lower+19)
const reportSchema=z.strictObject({schema:z.literal('ue.national-branch-report.v1'),branchCount:z.literal(22),publicationMonth:z.string(),purpose:z.literal('national_governance_oversight'),metricSet:z.literal('primary_intake_phase_counts_v1'),active:band,resolved:band,snapshot:z.literal(true),minimumNonzeroBranchCell:z.literal(20),contributorFloor:z.literal(5),releaseBudget:z.literal('one_lifetime_publication_per_branch')})
async function admit(exec:SqlExecutor,actor:AuthorityActor){
 await bindSessionActor(exec,actor.userId,'actor')
 if(branchReportingAuthorityViolations((await exec.query(BRANCH_REPORTING_CATALOG_QUERY)).rows).length)
  throw new AuthorityStoreError('PRECONDITION','BRANCH_REPORTING_SOURCE_REQUIRED')
}
export async function publishBranchReport(exec:SqlExecutor,actor:AuthorityActor,audit:AppointmentAudit){
 await admit(exec,actor)
 const result=publicationSchema.parse((await exec.query<{publication:unknown}>('SELECT public.ue_publish_branch_report($1) AS publication',[actor.organizationId])).rows[0]?.publication)
 await audit({organizationId:actor.organizationId,userId:actor.userId,action:'governance.branch_report.publish',resourceType:'ue_branch_reporting_snapshots',resourceId:result.publicationId,details:{publicationMonth:result.publicationMonth,metricSet:result.metricSet,immutable:true}})
 return result
}
export async function readNationalBranchReport(exec:SqlExecutor,actor:AuthorityActor,input:unknown,audit:AppointmentAudit){
 const {branchOrganizationIds}=nationalBranchReportRequestSchema.parse(input)
 await admit(exec,actor)
 const result=reportSchema.parse((await exec.query<{report:unknown}>('SELECT public.ue_read_national_branch_report($1,$2::uuid[]) AS report',[actor.organizationId,branchOrganizationIds])).rows[0]?.report)
 const publicationGuard=guardBenchmarkClaim({claimId:'fixed-national-primary-intakes',kind:'published-aggregate',form:'evidence-level-aggregate',cohort:{totalN:result.branchCount,distinctK:result.contributorFloor},honestyClauseAttached:true})
 if(publicationGuard.decision!=='publish')throw new AuthorityStoreError('DENIED','NATIONAL_PUBLICATION_UNAVAILABLE')
 // No branch identifiers/counts, source digests or record identities enter the response or this audit.
 await audit({organizationId:actor.organizationId,userId:actor.userId,action:'governance.branch_report.read',resourceType:'national_branch_aggregate',resourceId:actor.organizationId,details:{publicationMonth:result.publicationMonth,branchCount:22,metricSet:result.metricSet}})
 const rechecked=reportSchema.parse((await exec.query<{report:unknown}>('SELECT public.ue_read_national_branch_report($1,$2::uuid[]) AS report',[actor.organizationId,branchOrganizationIds])).rows[0]?.report)
 if(JSON.stringify(rechecked)!==JSON.stringify(result))throw new AuthorityStoreError('DENIED','NATIONAL_PUBLICATION_UNAVAILABLE')
 return {...result,honesty:BRANCH_REPORTING_HONESTY,publicationGuard}
}
