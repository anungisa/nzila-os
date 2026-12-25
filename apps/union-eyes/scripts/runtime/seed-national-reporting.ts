/** Owned QA bootstrap; never installs policy, approval, mandate or publication authority. */
import {createHash,randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {inArray,sql} from 'drizzle-orm'
import {db} from '../../db/db'
import {organizations} from '../../db/schema-organizations'
import {claims} from '../../db/schema/claims-schema'
import {organizationMembers} from '../../db/schema/organization-members-schema'
import {authOrganizationUsers} from '@nzila/db/schema'
import {persistAtomicAudit} from '../../lib/audit/atomic-audit'
import {readRuntimeFixtureAuth} from './fixture-auth'
import {NATIONAL_REPORTING_ACTORS as A,NATIONAL_REPORTING_SOURCE,nationalReportingPlan} from '../../tests/fixtures/national-reporting'
const rows=<T>(value:unknown):T[]=>Array.isArray(value)?value as T[]:(value as {rows:T[]}).rows
type Membership={organizationId:string;user:{userId:string;firstName:string;lastName:string;email:string};role:'vice_president'|'president'|'secretary_treasurer'|'member'}
export async function seedNationalReportingFixture(operatorUrl:string){
 if(process.env.QA_TEST_ENV!=='true'||process.env.UE_CANONICAL_BOOTSTRAP_V2!=='1'||process.env.NODE_ENV==='production'||process.env.DATABASE_URL!==operatorUrl)throw Error('Owned canonical development-mode fixture bootstrap required')
 const target=new URL(operatorUrl),fixture=readRuntimeFixtureAuth(operatorUrl),state=process.env.UE_RUNTIME_STATE_DIR
 if(target.protocol!=='postgresql:'||target.hostname!=='127.0.0.1'||target.username!=='uev2admin'||!fixture||!state||!path.isAbsolute(state))throw Error('Explicit private owned fixture required')
 const plan=nationalReportingPlan(),ids=plan.organizations.map(org=>org.id),file=path.join(state,'national-reporting-fixture.json')
 const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../../..')
 const candidateSha=execFileSync('git',['--no-optional-locks','rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim()
 const memberships:Membership[]=[]
 for(const organizationId of plan.branches)memberships.push({organizationId,user:A.publisher,role:'vice_president'},{organizationId,user:A.first,role:'president'},{organizationId,user:A.second,role:'secretary_treasurer'},{organizationId,user:A.member,role:'member'})
 memberships.push({organizationId:plan.nationalOrganizationId,user:A.recipient,role:'president'},{organizationId:plan.nationalOrganizationId,user:A.wrongRecipient,role:'president'})
 const expectedMemberships=memberships.map(m=>`${m.organizationId}:${m.user.userId}:${m.role}`).sort()
 const marker=(value:unknown)=>!!value&&typeof value==='object'&&'source'in value&&value.source===NATIONAL_REPORTING_SOURCE&&'datasetSha256'in value&&value.datasetSha256===plan.datasetSha256
 const verify=async()=>{
  const orgs=await db.select({id:organizations.id,slug:organizations.slug,settings:organizations.settings}).from(organizations).where(inArray(organizations.id,ids))
  if(orgs.length!==ids.length||orgs.some(row=>row.slug!==plan.organizations.find(org=>org.id===row.id)?.slug||!row.settings||typeof row.settings!=='object'||!('nationalReportingFixture'in row.settings)||!marker(row.settings.nationalReportingFixture)))throw Error('Conflicting or partial national reporting source; preserve it and select fresh owned runtime')
  const actual=rows<{organization_id:string;user_id:string;role:string;is_primary:boolean;is_active:boolean}>(await db.execute(sql`SELECT organization_id::text,user_id,role,is_primary,is_active FROM user_management.organization_users WHERE organization_id=ANY(${sql.param(ids)}::uuid[]) ORDER BY organization_id,user_id`))
  if(JSON.stringify(actual.map(m=>`${m.organization_id}:${m.user_id}:${m.role}`).sort())!==JSON.stringify(expectedMemberships)||actual.some(m=>m.is_primary||!m.is_active))throw Error('Declared canonical reporting memberships differ')
  const source=rows<{claim_id:string;organization_id:string;status:string;member_id:string;metadata:Record<string,unknown>}>(await db.execute(sql`SELECT claim_id::text,organization_id::text,status,member_id,metadata FROM claims WHERE organization_id=ANY(${sql.param([...plan.branches])}::uuid[]) ORDER BY claim_id`))
  const expected=new Map(plan.cases.map(row=>[row.id,row]))
  if(source.length!==expected.size||source.some(row=>{const planned=expected.get(row.claim_id);return!planned||row.organization_id!==planned.organizationId||row.status!==planned.phase||row.member_id!==A.member.userId||row.metadata?.qualificationSource!==NATIONAL_REPORTING_SOURCE||row.metadata?.datasetSha256!==plan.datasetSha256}))throw Error('Reporting intake fixture differs; no existing business state was reset')
  return{caseCount:source.length,sourceRowsSha256:createHash('sha256').update(JSON.stringify(source)).digest('hex')}
 }
 const present=await db.select({id:organizations.id}).from(organizations).where(inArray(organizations.id,ids))
 if(!present.length){
  await db.transaction(async tx=>{
   for(const org of [...plan.organizations].sort((a,b)=>a.order-b.order))await tx.insert(organizations).values({id:org.id,name:org.name,slug:org.slug,organizationType:org.organizationType,parentId:org.parentId,hierarchyPath:org.hierarchyPath,hierarchyLevel:org.hierarchyLevel,charterNumber:org.externalCode,sectors:[],clcAffiliated:false,memberCount:0,activeMemberCount:0,settings:{nationalReportingFixture:{source:NATIONAL_REPORTING_SOURCE,datasetSha256:plan.datasetSha256}},featuresEnabled:[],remittanceDay:15,fiscalYearEnd:'2024-12-31',status:'active',createdAt:new Date(),updatedAt:new Date()})
   await tx.insert(authOrganizationUsers).values(memberships.map(m=>({organizationId:m.organizationId,userId:m.user.userId,role:m.role,permissions:[],isActive:true,isPrimary:false,joinedAt:new Date(),createdAt:new Date(),updatedAt:new Date()})))
   await tx.insert(organizationMembers).values(memberships.map(m=>({id:randomUUID(),userId:m.user.userId,organizationId:m.organizationId,role:m.role,status:'active',name:`${m.user.firstName} ${m.user.lastName}`,email:m.user.email,metadata:{synthetic:true,qualificationSource:NATIONAL_REPORTING_SOURCE,datasetSha256:plan.datasetSha256},isPrimary:false,memberCategory:'full_member',exemptFromPerCapita:false,joinedAt:new Date(),createdAt:new Date(),updatedAt:new Date()})))
   for(let i=0;i<plan.cases.length;i+=100)await tx.insert(claims).values(plan.cases.slice(i,i+100).map((c):typeof claims.$inferInsert=>({id:c.id,claimId:c.id,claimNumber:c.number,organizationId:c.organizationId,memberId:A.member.userId,isAnonymous:false,claimType:'other',status:c.phase,priority:c.priority==='urgent'?'critical':c.priority,description:c.description,incidentDate:new Date(c.filedOn+'T12:00:00Z'),location:'Synthetic national reporting fixture',desiredOutcome:null,witnessesPresent:false,previouslyReported:false,filedDate:new Date(c.filedOn+'T12:00:00Z'),assignedTo:null,assignedAt:null,progress:0,claimAmount:'0',settlementAmount:'0',legalCosts:'0',courtCosts:'0',attachments:[],voiceTranscriptions:[],metadata:{synthetic:true,qualificationSource:NATIONAL_REPORTING_SOURCE,datasetSha256:plan.datasetSha256,statisticalSourceState:c.status,fixturePhaseTranslation:true},createdAt:new Date(c.filedOn+'T12:00:00Z'),updatedAt:new Date(c.filedOn+'T12:00:00Z')})))
   for(const organizationId of ids)for(const feature of ['governance_suite','grievance_case_suite'])await tx.execute(sql`INSERT INTO org_entitlements(organization_id,feature_key,status,granted_by,metadata) VALUES(${organizationId}::uuid,${feature},'active','owned-national-reporting-fixture',${JSON.stringify({synthetic:true,qualificationSource:NATIONAL_REPORTING_SOURCE})}::jsonb)`)
   await persistAtomicAudit(tx,{organizationId:plan.nationalOrganizationId,userId:A.recipient.userId,action:'qualification.national_reporting.fixture_created',resourceType:'organizations',resourceId:plan.nationalOrganizationId,details:{source:NATIONAL_REPORTING_SOURCE,datasetSha256:plan.datasetSha256,branchCount:22,caseCount:plan.cases.length,authorityInstalled:false}})
  })
 }
 const observed=await verify(),document={schema:plan.schema,source:plan.source,candidateSha,databaseFingerprint:fixture.databaseFingerprint,datasetSha256:plan.datasetSha256,nationalOrganizationId:plan.nationalOrganizationId,branches:plan.branches,...observed,authorityInstalled:false}
 if(existsSync(file)){const prior=JSON.parse(readFileSync(file,'utf8'));if(JSON.stringify(prior)!==JSON.stringify(document))throw Error('Preserve stale reporting fixture receipt; fresh runtime required')}
 else writeFileSync(file,JSON.stringify(document,null,2)+'\n',{mode:0o600,flag:'wx'})
 return document
}
