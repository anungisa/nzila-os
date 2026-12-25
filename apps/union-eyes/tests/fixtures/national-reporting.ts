/** Declared synthetic source only. Policies, votes and publications are never fixture rows. */
import {createHash} from 'node:crypto'
import {buildSyntheticDataset,NATIONAL_PROFILE} from '../../scripts/provisioning/synthetic-dataset'
import {UE_TEST_USERS as U} from './test-users'
export const NATIONAL_REPORTING_SEED='ue-step2-frozen-demo05-national-source-v1'
export const NATIONAL_REPORTING_SOURCE='qualification/national-reporting/v1'
export const NATIONAL_REPORTING_ACTORS={publisher:U.officerPrimary,first:U.executivePrimary,second:U.financePreparer,member:U.memberPrimary,recipient:U.adminPrimary,wrongRecipient:U.memberSecondary} as const
export function nationalReportingPlan(){
 const dataset=buildSyntheticDataset(NATIONAL_REPORTING_SEED,NATIONAL_PROFILE),tenant=dataset.tenants[0]
 const branches=tenant.organizations.filter(org=>org.role==='branch').map(org=>org.id).sort()
 if(branches.length!==22)throw Error('Exact national reporting fixture requires22branches')
 // Explicit translation of the statistical fixture into primary-intake labels;
 // this does not manufacture a historical resolution decision or proof.
 const cases=tenant.cases.filter(row=>branches.includes(row.organizationId)).map(row=>({...row,phase:row.status==='settled'?'resolved' as const:'submitted' as const}))
 for(const branch of branches){const rows=cases.filter(row=>row.organizationId===branch);for(const phase of ['submitted','resolved']){const count=rows.filter(row=>row.phase===phase).length;if(count>0&&count<20)throw Error('Synthetic source fails unchanged minimum nonzero cell20')}}
 const value={schema:'ue.national-reporting-fixture.v1',source:NATIONAL_REPORTING_SOURCE,seed:NATIONAL_REPORTING_SEED,organizations:tenant.organizations,branches,nationalOrganizationId:tenant.governingOrganizationId,cases}
 return{...value,datasetSha256:createHash('sha256').update(JSON.stringify(value)).digest('hex')}
}
export type NationalReportingPlan=ReturnType<typeof nationalReportingPlan>
