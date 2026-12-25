/** The missing frozen12 cells. Every cell executes its own real ceremony.
 * Native observer is read-only; no fixture outcome, role, clock or audit is rewritten.
 * Private reporter/runner owns source admission, execution identity and encrypted custody. */
import {waitForVisualReadiness} from '../helpers/visual-acceptance'
import {requirePrivateQualifiedTest} from '../../../../tooling/scripts/lib/ue-c01-private-run.cjs'
import {createHash,randomUUID} from 'node:crypto'
import {test,expect,type APIResponse,type Page,type TestInfo} from '@playwright/test'
import {computeTotp} from '@nzila/platform-auth/mfa'
import {prepareFrozenDemo,demoData,demoArray} from '../helpers/frozen-demo-runtime'
import {rehearsalCell,rehearsalObject as object,rehearsalId as id,readPacketPrerequisite,validateRehearsalReceipt,rehearsalAttachment,type RehearsalDemo,type RehearsalLocale} from '../helpers/frozen-demo-rehearsal'
import {runtimeRequestAs,loginRuntimePage} from '../helpers/runtime-auth'
import {registerOptionalCookieRejection,settleOptionalCookieNotice} from '../helpers/auth'
import {runAxe,blockingViolations,walkTabOrder,findKeyboardTrap} from '../helpers/accessibility'
import {inspectCanonicalFiling} from '../../scripts/runtime/db-inspect'
import {requireCommittedFilingProof} from '../../scripts/runtime/filing-proof-evidence'
import {ownedRuntimeOperatorUrl,readRuntimeFixtureAuth} from '../../scripts/runtime/fixture-auth'
import {financeBoundarySnapshot} from '../../scripts/runtime/runtime-fixture-observations'
import {DEFAULT_ISSUANCE_TEMPLATES} from '../../lib/authority/issuance'
import {UE_TEST_USERS as U,UE_TEST_USER_PASSWORD} from '../../tests/fixtures/test-users'
import {UE_TEST_ORGS} from '../../tests/fixtures/test-orgs'
import {UE_TEST_CASES} from '../../tests/fixtures/test-cases'
import {CANONICAL_ORGANIZATION_AUTHORITY} from '../../lib/auth/organization-authority'
import en from '../../messages/en-CA.json'
import fr from '../../messages/fr-CA.json'
const locales=['en-CA','fr-CA'] as const
const copy={'en-CA':en,'fr-CA':fr}
type Demo=Awaited<ReturnType<typeof prepareFrozenDemo>>
async function surface(page:Page,locale:RehearsalLocale,route:string){
 const response=await page.goto(`/${locale}${route}`,{waitUntil:'domcontentloaded'});expect(response?.status()).toBe(200)
 expect(new URL(page.url()).pathname).toBe(`/${locale}${route}`)
 await expect(page.getByRole('main')).toHaveCount(1);await expect(page.locator('html')).toHaveAttribute('lang',locale)
 await expect(page.locator('input[type=password]')).toHaveCount(0)
 const measured=await page.evaluate(()=>({width:innerWidth,height:innerHeight,clientWidth:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth,lang:document.documentElement.lang}))
 expect(measured.scrollWidth).toBeLessThanOrEqual(measured.clientWidth+1);return measured
}
async function record(page:Page,info:TestInfo,d:Demo,demoId:RehearsalDemo,locale:RehearsalLocale,actorCapacity:string,expected:string,actual:Record<string,unknown>,accessibility:Record<string,unknown>,prerequisites?:Record<string,unknown>){
 const cell=rehearsalCell(demoId,locale,info.project.name),viewport=page.viewportSize()
 expect(viewport).toEqual(cell.viewport)
 const measuredViewport=await page.evaluate(()=>({width:innerWidth,height:innerHeight,clientWidth:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth}))
 const domLanguage=await page.locator('html').getAttribute('lang')
 const receipt=validateRehearsalReceipt({schema:'UE_UX05_REHEARSAL_CELL/1',...cell,scenarioRunId:d.runId,candidateSha:d.candidateSha,
  buildEnvironment:'owned_local_canonical',servedBuild:d.servedBuild,sourceFingerprint:d.receipt('','','',{}).fingerprint,databaseFingerprint:d.receipt('','','',{}).fingerprint,
  viewport,measuredViewport,domLanguage,browserObservation:{viewport,measuredViewport,domLanguage,accessibility},actorCapacity,expected,actual,httpOrDbReceipt:true,...(prerequisites?{prerequisites}:{}),
  disposition:'EXECUTED',qualification:'SERVED_COHORT_EXECUTION_ONLY',acceptance:'NOT_ASSERTED'})
 await info.attach(rehearsalAttachment,{body:JSON.stringify(receipt),contentType:'application/json'})
}
async function observePage(page:Page){
 // The optional cookie notice is a modal dialog that opens a moment after the page: decline it first, or the keyboard walk measures the notice.
 await settleOptionalCookieNotice(page);await expect(page.getByRole('main')).toBeVisible()
 // Measure the finished page: contrast sampled during the entry fade is not the contrast anyone reads.
 await waitForVisualReadiness(page)
 const axe=await runAxe(page),blocking=blockingViolations(axe.violations);expect(blocking).toEqual([])
 const stops=await walkTabOrder(page),trap=findKeyboardTrap(stops),missingVisibleFocus=stops.filter(s=>!s.visibleIndicator).map(s=>({tag:s.tag,name:s.name}))
 expect(stops.length).toBeGreaterThan(0);expect(trap).toBeNull();expect(missingVisibleFocus).toEqual([])
 const geometry=await page.evaluate(()=>({width:innerWidth,height:innerHeight,clientWidth:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth}))
 expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth+1)
 return {axe:{blockingViolations:blocking,violations:axe.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.length}))},keyboard:{tabStopCount:stops.length,missingVisibleFocus,trap},geometry}
}
async function refused(response:APIResponse,status:number,code:string){
 expect(response.status(),'exact source refusal, never a fixture/validation/server failure').toBe(status)
 const body=object(await response.json());expect(body.success).not.toBe(true);expect(body.code??body.error).toBe(code)
 return {status:response.status(),body}
}
function caseIds(raw:unknown){
 const body=object(raw),rows=body.data??body.cases
 const list=Array.isArray(rows)?rows:object(rows).data
 expect(Array.isArray(list)).toBe(true)
 return (list as unknown[]).map(v=>{const r=object(v);return String(r.claimId??r.id)})
}
async function caseSnapshot(d:Demo,caseId:string){
 const rows=(await d.db.query('SELECT claim_id::text,organization_id::text,member_id,status,attachments,metadata FROM public.claims WHERE claim_id=$1 AND organization_id=$2',[caseId,d.organizationId])).rows
 expect(rows).toHaveLength(1);return rows[0]
}
for(const locale of locales){
 test(`Demo01 qualified MFA filing and unrelated-member boundary · ${locale}`,async({page},info)=>{
  requirePrivateQualifiedTest(info)
  const d=await prepareFrozenDemo(info),text=copy[locale],cell=rehearsalCell('Demo-01',locale,info.project.name)
  try{
   const fixtureId=`ue-qa-frozen01-${locale==='fr-CA'?'fr':'en'}-${info.project.name}`
   const actors=Object.values(U).filter(u=>u.userId===fixtureId);expect(actors,'Each cell needs its own bootstrap-admitted ordinary member').toHaveLength(1)
   const actor=actors[0];expect(actor).toMatchObject({role:'member',status:'active',orgId:d.organizationId})
   const memberships=(await d.db.query('SELECT user_id,organization_id::text,role,status FROM public.organization_members WHERE user_id=$1 AND organization_id=$2',[actor.userId,d.organizationId])).rows
   expect(memberships).toHaveLength(1);expect(memberships[0]).toMatchObject({user_id:actor.userId,status:'active',role:'member'})
   const initialOpenClaims=(await d.db.query("SELECT claim_id::text,status FROM public.claims WHERE member_id=$1 AND organization_id=$2 AND status NOT IN('closed','resolved') ORDER BY claim_id",[actor.userId,d.organizationId])).rows
   expect(initialOpenClaims,'Never erase or reuse an earlier cell’s cases to manufacture its starting state').toEqual([])
   expect(page.viewportSize()).toEqual(cell.viewport);await registerOptionalCookieRejection(page)
   await page.goto(`/${locale}/login`);await expect(page.locator('html')).toHaveAttribute('lang',locale)
   await page.locator('input[type=email],input[name=email]').first().fill(actor.email)
   await page.locator('input[type=password]').first().fill(UE_TEST_USER_PASSWORD)
   const login=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/auth/login'&&r.request().method()==='POST')
   await page.getByRole('button',{name:text.loginForm.signIn,exact:true}).click();expect((await login).status()).toBe(200)
   const code=page.getByLabel(text.loginForm.authenticatorCode);await expect(code).toBeVisible()
   const secret=readRuntimeFixtureAuth(ownedRuntimeOperatorUrl())?.users[actor.userId]?.mfaSecret
   if(!secret)throw Error('PRIVATE_MEMBER_MFA_FIXTURE_REQUIRED')
   await code.fill(computeTotp(secret))
   const mfa=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/auth/mfa/challenge'&&r.request().method()==='POST')
   await page.getByRole('button',{name:text.loginForm.verify,exact:true}).click();const confirmation=await mfa
   expect(confirmation.status()).toBe(200);expect(await confirmation.json()).toMatchObject({ok:true,userId:actor.userId})
   await page.waitForURL(new RegExp(`/${locale}/dashboard`))
   const selected=await page.request.post('/api/organizations/switch',{data:{organizationId:d.organizationId}})
   expect(selected.status()).toBe(200);expect(await selected.json()).toMatchObject({activeOrganizationId:d.organizationId,organizationAuthority:CANONICAL_ORGANIZATION_AUTHORITY})
   await surface(page,locale,'/dashboard/claims/new')
   const form=page.getByTestId('new-claim-form');await expect(form).toHaveAttribute('data-hydrated','true')
   const title=`Synthetic frozen01 ${d.runId}`
   await form.locator('#new-case-title').fill(title);await form.locator('#new-case-category').selectOption('Safety');await form.locator('#new-case-priority').selectOption('medium')
   await form.locator('#new-case-description').fill('Synthetic frozen rehearsal case. No actual employment facts or institutional determination. '+d.runId)
   await form.locator('#new-case-incident-date').fill('2026-10-01');await form.locator('#new-case-location').fill('Owned synthetic rehearsal')
   const submitted=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/cases/intake'&&r.request().method()==='POST')
   await form.locator('button[type=submit]').click();const response=await submitted;expect(response.status()).toBe(201)
   const filing=object(await response.json()),caseId=id(filing.claimId)
   // Assert the actual acknowledgement before the source-owned2second redirect.
   await expect(page.getByRole('heading',{name:text.claims.submitSuccess,exact:true})).toBeVisible()
   await expect(page.getByText(text.claims.submitSuccessMessage,{exact:true})).toBeVisible()
   expect(await page.locator('body').innerText()).not.toMatch(/SQL|ECONN|stack trace|undefined|\[object Object\]/i)
   const persisted=await inspectCanonicalFiling(caseId,d.organizationId)
   expect(persisted.claim).toMatchObject({member_id:actor.userId,organization_id:d.organizationId,status:'submitted'})
   const proof=requireCommittedFilingProof(filing,persisted.canonicalIntakeProof,{claimId:caseId,organizationId:d.organizationId,actorId:actor.userId})
   await expect(page).toHaveURL(new RegExp(`/dashboard/claims/${caseId}(?:$|[?#])`))
   await surface(page,locale,'/dashboard/claims');const own=page.locator(`a[href="/${locale}/dashboard/claims/${caseId}"]:visible`).first();await expect(own).toBeVisible();await own.click()
   await expect(page.getByRole('heading',{name:String(filing.claimNumber),exact:true})).toBeVisible()
   const targetCaseId=UE_TEST_CASES.primarySubmitted.claimId,before=await caseSnapshot(d,targetCaseId)
   expect(before.organization_id).toBe(d.organizationId);expect(before.member_id).not.toBe(actor.userId)
   const read=await refused(await page.request.get(`/api/cases/${targetCaseId}`),404,'NOT_FOUND')
   const list=await page.request.get('/api/cases');expect(list.status()).toBe(200);const listed=caseIds(await list.json());expect(listed).not.toContain(targetCaseId);expect(listed).toContain(caseId)
   const attach=await refused(await page.request.post(`/api/cases/${targetCaseId}/evidence`,{multipart:{file:{name:'synthetic.txt',mimeType:'text/plain',buffer:Buffer.from('Must refuse before upload '+d.runId)}}}),404,'NOT_FOUND')
   const after=await caseSnapshot(d,targetCaseId);expect(after).toEqual(before)
   const accessibility=await observePage(page)
   await record(page,info,d,'Demo-01',locale,'Actual fresh ordinary member password/MFA self-filing; same member has no authority on another member’s case',
    'Samecase201, verified canonical committed proof, safe acknowledgement and unrelated read/list/attachment denial',
    {actorUserId:actor.userId,initialOwnOpenCaseCount:initialOpenClaims.length,initialState:{memberships,openClaims:initialOpenClaims},authentication:{loginStatus:200,mfaStatus:200,confirmedUserId:actor.userId,selectedOrganizationId:d.organizationId},caseId,filing,proof,persisted:persisted.claim,safeAcknowledgement:{heading:text.claims.submitSuccess,message:text.claims.submitSuccessMessage},boundary:{actorUserId:actor.userId,targetCaseId,targetOwnerUserId:before.member_id,read,list:{status:200,caseIds:listed},attach,before,after},retention:'Owned committed case retained as evidence; no deletion endpoint or DB cleanup used'},accessibility)
  }finally{await d.close()}
 })
 test(`Demo08 qualified independent appointment and atomic succession · ${locale}`,async({page},info)=>{
  requirePrivateQualifiedTest(info)
  const d=await prepareFrozenDemo(info),rules:string[]=[],mandates:string[]=[],assignments:string[]=[],delegations:string[]=[]
  const president=await d.api(U.executivePrimary),vice=await d.api(U.governanceApprover),treasurer=await d.api(U.financePreparer),steward=await d.api(U.stewardPrimaryTwo)
  const post=async(api:typeof president,url:string,body:unknown={},status=200)=>demoData(await api.post(url,{data:body}),status)
  const audit=async(action:string,table:string,key:string,userId:string)=>{
   expect(['ue_authority_mandates','ue_authority_approval_decisions','ue_authority_delegations','ue_authority_acceptances','steward_assignments','ue_authority_issuance_rules']).toContain(table)
   const rows=(await d.db.query(`SELECT a.id::text,a.user_id,a.action,a.resource_id,a.content_hash,a.xmin::text AS audit_xmin,t.xmin::text AS row_xmin FROM public.audit_logs a JOIN public.${table} t ON t.id::text=a.resource_id WHERE a.organization_id=$1 AND a.resource_type=$2 AND a.resource_id=$3 AND a.action=$4 ORDER BY a.created_at DESC LIMIT 1`,[d.organizationId,table,key,action])).rows
   expect(rows).toHaveLength(1);expect(rows[0].user_id).toBe(userId);expect(rows[0].content_hash).toMatch(/^[a-f0-9]{64}$/);expect(rows[0].audit_xmin).toBe(rows[0].row_xmin);return rows[0]
  }
  const decision=async(api:typeof president,requestId:string,userId:string)=>{const result=await post(api,`/api/governance/authority/approvals/${requestId}/decisions`,{decision:'approved'},201);expect(result.approvalRequestId).toBe(requestId);await audit('authority.approval.approved','ue_authority_approval_decisions',id(result.decisionId),userId);return result}
  let appointmentId:string|undefined
  try{
   await registerOptionalCookieRejection(page);await loginRuntimePage(page,U.executivePrimary.userId,d.organizationId)
   await surface(page,locale,'/dashboard/governance/authority');await expect(page.getByRole('heading',{name:locale==='fr-CA'?'Pouvoirs de gouvernance':'Governance authority',exact:true})).toBeVisible()
   const active=(await d.db.query("SELECT id FROM public.ue_authority_issuance_rules WHERE organization_id=$1 AND status='active' AND domain IN('executive_office','delegation')",[d.organizationId])).rows
   expect(active,'Never replace another ceremony’s live rule').toEqual([])
   const prior=(await d.db.query('SELECT id FROM public.ue_authority_mandates WHERE organization_id=$1 AND principal_user_id=$2 AND revoked_at IS NULL UNION ALL SELECT id FROM public.ue_authority_delegations WHERE organization_id=$1 AND delegator_user_id=$2 AND revoked_at IS NULL',[d.organizationId,U.governanceApprover.userId])).rows
   expect(prior,'Succession may revoke only this cell’s owned outgoing authority').toEqual([])
   for(const [domain,operation]of [['executive_office','issue'],['executive_office','revoke'],['delegation','issue'],['delegation','revoke']]){
    const template=DEFAULT_ISSUANCE_TEMPLATES.find(t=>t.domain===domain&&t.operation===operation);expect(template).toBeTruthy()
    const {rationale:_rationale,...body}=template!
    const draft=await post(president,'/api/governance/authority/rules',body,201),ruleId=id((draft.ruleIds as unknown[])[0]);rules.push(ruleId)
    const request=await post(president,`/api/governance/authority/rules/${ruleId}/adoption`,{sourceInstrument:`Synthetic frozen08 ${d.runId}`,namedApproverIds:[U.governanceApprover.userId,U.financePreparer.userId]},201)
    const requestId=id(request.approvalRequestId);await decision(vice,requestId,U.governanceApprover.userId);await decision(treasurer,requestId,U.financePreparer.userId)
    await post(vice,`/api/governance/authority/rules/${ruleId}/activate`,{approvalRequestId:requestId})
   }
   const now=new Date((await d.db.query('SELECT clock_timestamp() AS now')).rows[0].now),expiresAt=new Date(now.getTime()+3600000).toISOString()
   const fields=(holderUserId:string)=>({holderUserId,kind:'executive_office',powers:['approve'],sourceInstrument:`Synthetic frozen08 ${d.runId}`,effectiveAt:new Date(now.getTime()-1000).toISOString(),expiresAt})
   const outgoingId=randomUUID(),outgoing=fields(U.governanceApprover.userId)
   const req=await post(president,`/api/governance/authority/mandates/${outgoingId}/approval-request`,{...outgoing,namedApproverIds:[U.financePreparer.userId]},201)
   const outgoingRequestId=id(req.approvalRequestId);const outgoingDecision=await decision(treasurer,outgoingRequestId,U.financePreparer.userId)
   const issued=await post(president,'/api/governance/authority/mandates',{...outgoing,id:outgoingId,approvalRequestId:outgoingRequestId},201);mandates.push(outgoingId);expect(issued.mandateId).toBe(outgoingId)
   await post(vice,`/api/governance/authority/mandates/${outgoingId}/accept`)
   const unrelated=object(await (async()=>{const r=await d.member.post('/api/cases/intake',{data:{memberId:U.memberPrimary.userId,caseType:'safety',priority:'medium',title:`Synthetic08 unrelated ${d.runId}`,description:'Fresh synthetic case; directory appointment must not grant access.',incidentDate:now.toISOString(),location:'Owned rehearsal'}});expect(r.status()).toBe(201);return r.json()})())
   const unrelatedCase=id(unrelated.claimId);const unrelatedBefore=await refused(await steward.get(`/api/cases/${unrelatedCase}`),404,'NOT_FOUND')
   const proposed=await post(president,'/api/stewards',{stewardUserId:U.stewardPrimaryTwo.userId,stewardType:'steward',startDate:now.toISOString().slice(0,10),endDate:new Date(now.getTime()+30*86400000).toISOString().slice(0,10)},201)
   appointmentId=id(proposed.assignmentId);assignments.push(appointmentId);const appointmentRequest=id(proposed.approvalRequestId)
   const pending=(await d.db.query('SELECT id::text,status,steward_id FROM public.steward_assignments WHERE id=$1',[appointmentId])).rows[0];expect(pending.status).toBe('pending_approval')
   const premature=await refused(await president.post(`/api/stewards/${appointmentId}/activate`,{data:{}}),409,'APPROVAL_NOT_SATISFIED')
   const appointmentDecision=await decision(vice,appointmentRequest,U.governanceApprover.userId)
   const activation=await post(president,`/api/stewards/${appointmentId}/activate`);expect(activation.assignmentId).toBe(appointmentId)
   const unrelatedAfter=await refused(await steward.get(`/api/cases/${unrelatedCase}`),404,'NOT_FOUND')
   const appointmentAudit=await audit('stewards.appointment.activate','steward_assignments',appointmentId,U.executivePrimary.userId)
   const delegation=await post(vice,'/api/governance/authority/delegations',{delegateUserId:U.financePreparer.userId,office:`Synthetic owned ${d.runId}`,actions:['governance:approve'],resourceTypes:['approval_request'],effectiveAt:new Date(now.getTime()-1000).toISOString(),expiresAt},201)
   const delegationId=id(delegation.delegationId);delegations.push(delegationId);await post(treasurer,`/api/governance/authority/delegations/${delegationId}/accept`)
   const incomingId=randomUUID(),incoming=fields(U.financePreparer.userId)
   const incomingReq=await post(president,`/api/governance/authority/mandates/${incomingId}/approval-request`,{...incoming,namedApproverIds:[U.stewardPrimaryTwo.userId]},201)
   const requestId=id(incomingReq.approvalRequestId),incomingDecision=await decision(steward,requestId,U.stewardPrimaryTwo.userId)
   const {kind:_kind,...incomingBody}=incoming
   const succession=await post(president,'/api/governance/authority/succession',{outgoingUserId:U.governanceApprover.userId,incoming:{...incomingBody,id:incomingId,approvalRequestId:requestId}},201);mandates.push(incomingId)
   expect(succession.revokedMandates).toContain(outgoingId);expect(succession.revokedDelegations).toContain(delegationId)
   const observed=(await d.db.query('SELECT id::text,principal_user_id,status,revoked_at,approval_request_id::text,xmin::text AS write_xid FROM public.ue_authority_mandates WHERE id=ANY($1::uuid[]) ORDER BY id',[[outgoingId,incomingId]])).rows
   expect(observed.find(r=>r.id===outgoingId)).toMatchObject({status:'revoked'});expect(observed.find(r=>r.id===outgoingId)?.revoked_at).not.toBeNull()
   const revokedDelegation=(await d.db.query('SELECT id::text,status,revoked_at,xmin::text AS write_xid FROM public.ue_authority_delegations WHERE id=$1',[delegationId])).rows[0];expect(revokedDelegation.status).toBe('revoked')
   expect(new Set([...observed.map(r=>r.write_xid),revokedDelegation.write_xid]).size,'actual atomic succession').toBe(1)
   const successionAudits=await Promise.all([audit('authority.mandate.issue','ue_authority_mandates',incomingId,U.executivePrimary.userId),audit('authority.mandate.revoke','ue_authority_mandates',outgoingId,U.executivePrimary.userId),audit('authority.delegation.revoke','ue_authority_delegations',delegationId,U.executivePrimary.userId)])
   await post(treasurer,`/api/governance/authority/mandates/${incomingId}/accept`)
   const incomingList=await demoDataList(await treasurer.get('/api/governance/authority/mandates'));expect(incomingList.find(r=>r.id===incomingId)?.effective).toBe(true)
   const draft=await post(await d.api(U.officerPrimary),'/api/voting/sessions',{title:`Synthetic draft ${d.runId}`,description:'Documentary draft only; not a certified election.',type:'election',meetingType:'executive_board',governance:{conduct:{method:'external',timeZone:'America/Toronto',appealWindowDays:7,tieRule:'refer_to_adopted_procedure',acclamationWhenUnopposed:false}}},201)
   const result=await demoData(await(await d.api(U.officerPrimary)).get(`/api/governance/elections/sessions/${id(draft.id)}/results`));expect(result).toMatchObject({resultsWithheld:true,certification:'NOT_CERTIFIED',totalVotes:null,results:[]})
   const appointmentEnd=await post(treasurer,`/api/stewards/${appointmentId}/end`,{reason:`Synthetic owned ${d.runId} complete`});assignments.splice(assignments.indexOf(appointmentId),1)
   const endedAppointment=(await d.db.query('SELECT id::text,status FROM public.steward_assignments WHERE id=$1',[appointmentId])).rows[0];expect(endedAppointment).toMatchObject({id:appointmentId,status:'ended'})
   await post(president,`/api/governance/authority/mandates/${incomingId}/state`,{change:'revoke'})
   for(const ruleId of rules)await post(president,`/api/governance/authority/rules/${ruleId}/retire`)
   const closedRules=(await d.db.query('SELECT id::text,status FROM public.ue_authority_issuance_rules WHERE id=ANY($1::uuid[]) ORDER BY id',[rules])).rows;expect(closedRules).toHaveLength(rules.length);expect(closedRules.every(r=>r.status==='retired')).toBe(true)
   const closed=(await d.db.query('SELECT id::text,status,revoked_at FROM public.ue_authority_mandates WHERE id=ANY($1::uuid[]) ORDER BY id',[mandates])).rows;expect(closed.every(r=>r.status==='revoked'&&r.revoked_at)).toBe(true)
   await surface(page,locale,'/dashboard/governance/authority');const accessibility=await observePage(page)
   await record(page,info,d,'Demo-08',locale,'Actual independently approved steward appointment and accepted executive office; distinct approvers and governed succession',
    'Pending appointment grants nothing; independent approvals activate own appointment and atomic succession revokes own outgoing office/delegation; documentary result remains NOT_CERTIFIED',
    {outgoing:{request:req,decision:outgoingDecision,issued},appointment:{proposed,pending,premature,decision:appointmentDecision,activation,audit:appointmentAudit,appointmentEnd,endedAppointment,unrelatedCase,unrelatedBefore,unrelatedAfter},incoming:{request:incomingReq,decision:incomingDecision},succession,observed,revokedDelegation,successionAudits,closed,closedRules,draft,result,externalCertification:'NOT_CREATED',certifiedElectionResult:'NOT_ASSERTED'},accessibility)
  }finally{
   // Only owned IDs, always via supported governed APIs. Failed cleanup fails the cell.
   const failures:unknown[]=[]
   for(const assignment of assignments)try{await post(steward,`/api/stewards/${assignment}/end`,{reason:'Owned rehearsal interrupted; close own appointment'})}catch(e){failures.push(e)}
   for(const delegation of delegations)try{const row=(await d.db.query('SELECT status FROM public.ue_authority_delegations WHERE id=$1',[delegation])).rows[0];if(row?.status!=='revoked')await post(vice,`/api/governance/authority/delegations/${delegation}/revoke`)}catch(e){failures.push(e)}
   for(const mandate of mandates)try{const row=(await d.db.query('SELECT status FROM public.ue_authority_mandates WHERE id=$1',[mandate])).rows[0];if(row?.status!=='revoked')await post(president,`/api/governance/authority/mandates/${mandate}/state`,{change:'revoke'})}catch(e){failures.push(e)}
   for(const rule of rules)try{const row=(await d.db.query('SELECT status FROM public.ue_authority_issuance_rules WHERE id=$1',[rule])).rows[0];if(row?.status!=='retired')await post(president,`/api/governance/authority/rules/${rule}/retire`)}catch(e){failures.push(e)}
   await d.close();expect(failures,'Owned authority cleanup must be verified').toEqual([])
  }
 })
 test(`Demo09 qualified five refusal gates after exact packet · ${locale}`,async({page},info)=>{
  requirePrivateQualifiedTest(info)
  const d=await prepareFrozenDemo(info)
  try{
   await registerOptionalCookieRejection(page);await loginRuntimePage(page,U.executivePrimary.userId,d.organizationId)
   // An office title opens no case console: this is the executive's own home.
   await surface(page,locale,'/dashboard')
   const directory=process.env.UE_RUNTIME_STATE_DIR;if(!directory)throw Error('EXPLICIT_PRIVATE_RUNTIME_STATE_REQUIRED')
   const packet=readPacketPrerequisite(directory,{locale,project:info.project.name,candidateSha:d.candidateSha,fingerprint:d.receipt('','','',{}).fingerprint,servedBuild:d.servedBuild})
   const grant=(await d.db.query('SELECT id::text,principal_user_id,scope,powers,status,revoked_at FROM public.ue_authority_mandates WHERE id=$1 AND organization_id=$2',[packet.supervisionId,d.organizationId])).rows[0]
   expect(grant).toMatchObject({principal_user_id:U.officerPrimary.userId,powers:['read','assign'],status:'revoked'});expect(grant.revoked_at).not.toBeNull();expect(grant.scope.resourceIds).toContain(packet.caseId)
   const packetRow=(await d.db.query('SELECT id::text,grievance_id::text,packet_sha256,recipient_user_id,assembled_by FROM public.grievance_handoff_packets WHERE id=$1 AND organization_id=$2',[packet.packetId,d.organizationId])).rows[0]
   expect(packetRow).toMatchObject({id:packet.packetId,grievance_id:packet.caseId,packet_sha256:packet.packetSha256})
   const records=async()=>(await d.db.query('SELECT id::text,record_kind,payload,recorded_by,parent_record_id FROM public.grievance_representation_records WHERE organization_id=$1 AND grievance_id=$2 ORDER BY id',[d.organizationId,packet.caseId])).rows
   // Council elections are one global record set, so the whole table must stay unchanged.
   const elections=async()=>(await d.db.query('SELECT to_jsonb(e) AS row FROM public.council_elections e ORDER BY id')).rows
   const authorityState=async()=>({
    mandates:(await d.db.query('SELECT to_jsonb(m) AS row FROM public.ue_authority_mandates m WHERE organization_id=$1 ORDER BY id',[d.organizationId])).rows,
    events:(await d.db.query('SELECT to_jsonb(e) AS row FROM public.ue_authority_events e WHERE organization_id=$1 ORDER BY id',[d.organizationId])).rows,
    audit:(await d.db.query("SELECT id::text,user_id,action,resource_id,details,content_hash FROM public.audit_logs WHERE organization_id=$1 AND action LIKE 'authority.%' ORDER BY id",[d.organizationId])).rows,
    claim:await caseSnapshot(d,packet.caseId),
    grievance:(await d.db.query('SELECT to_jsonb(g) AS row FROM public.grievances g WHERE organization_id=$1 AND id=$2',[d.organizationId,packet.caseId])).rows,
   })
   const before={finance:await financeBoundarySnapshot(),packet:await records(),elections:await elections(),authority:await authorityState()};expect(before.finance.fixtureFinancialMandates).toBe(0);expect(before.packet.length).toBeGreaterThan(0)
   const coordinator=await d.api(U.officerPrimary),issuer=await d.api(U.executivePrimary),member=await d.api(U.memberPrimary),counsel=await d.api(U.externalCounsel)
   const revoked=await refused(await coordinator.post(`/api/grievances/${packet.caseId}/access`,{data:{userId:U.stewardPrimary.userId,accessRole:'read_only',purpose:'case_review',expiresAt:new Date(Date.now()+3600000).toISOString()}}),403,'FORBIDDEN')
   expect(revoked.body.message).toBe('The kernel did not authorize this change: case:assign authority under an adopted issuance rule is required.')
   const swapped=await runtimeRequestAs(U.memberPrimary.userId,UE_TEST_ORGS.secondary.id)
   const foreignCase=Object.values(UE_TEST_CASES).find(c=>c.organizationId===UE_TEST_ORGS.secondary.id);expect(foreignCase).toBeTruthy()
   const foreignStored=(await d.db.query('SELECT claim_id::text,organization_id::text FROM public.claims WHERE claim_id=$1',[foreignCase!.claimId])).rows[0];expect(foreignStored.organization_id).toBe(UE_TEST_ORGS.secondary.id)
   let tenant
   try{tenant={...await refused(await swapped.get(`/api/cases/${foreignCase!.claimId}`),404,'NOT_FOUND'),target:foreignStored}}finally{await swapped.dispose()}
   const financeActor=await d.api(U.financePreparer)
   const finance=await refused(await financeActor.post('/api/dues/remittances',{data:{employerId:randomUUID(),periodStart:'2026-09-01',periodEnd:'2026-09-30',fiscalYear:2026,fiscalMonth:9,remittanceDate:'2026-10-05',totalAmount:'125.00',memberCount:1,remittanceNumber:'SYNTHETIC-MUST-REFUSE-'+d.runId}}),501,'NOT_IMPLEMENTED')
   const electionId=randomUUID(),restricted=await refused(await member.post(`/api/elections/${electionId}/vote`,{data:{candidateId:randomUUID()}}),403,'INSUFFICIENT_PERMISSIONS')
   // An office title is refused; even the one role class the route admits gets "not implemented", never a counted vote.
   const unmandatedVote=await refused(await issuer.post(`/api/elections/${electionId}/vote`,{data:{candidateId:randomUUID()}}),403,'INSUFFICIENT_PERMISSIONS')
   const governanceUser=Object.values(U).find(user=>user.userId==='ue-qa-title-only-clc_executive');if(!governanceUser)throw Error('Declared governance-system fixture required')
   const governance=await d.api(governanceUser)
   const unsupported=await refused(await governance.post(`/api/elections/${electionId}/vote`,{data:{candidateId:randomUUID()}}),501,'NOT_IMPLEMENTED')
   const external=await refused(await counsel.get(`/api/external/grievances/${packet.caseId}?organizationId=${d.organizationId}`),403,'Forbidden')
   const after={finance:await financeBoundarySnapshot(),packet:await records(),elections:await elections(),authority:await authorityState()};expect(after).toEqual(before)
   // Every row was just compared in full. The organization's histories grow with each scenario, so the bounded proof names
   // each row and commits to all of their contents instead of carrying two complete copies.
   const committed=(rows:Array<Record<string,unknown>>)=>({count:rows.length,ids:rows.map(row=>String(row.id??object(row.row).id)),contentSha256:createHash('sha256').update(JSON.stringify(rows)).digest('hex')})
   const proofState=(state:typeof before)=>({...state,authority:{...state.authority,events:committed(state.authority.events),audit:committed(state.authority.audit)}})
   const accessibility=await observePage(page)
   await record(page,info,d,'Demo-09',locale,'Revoked routing coordinator, substituted organization hint, unmandated finance caller, restricted voter and unactivated external counsel',
    'Five actual authority/refusal gates preserve packet/election/finance state on this exact locale/project packet precursor',
    {caseId:packet.caseId,packetRow,grant,before:proofState(before),after:proofState(after),gates:{revokedRouting:revoked,tenantSubstitution:tenant,absentFinance:finance,restrictedVoting:restricted,unmandatedVoting:unmandatedVote,unqualifiedVotingEngine:unsupported,unactivatedCounsel:external},externalCounselActivation:'NOT_CONFIGURED_EXTERNAL_GATE'},accessibility,
    {packet17:{packetScenarioRunId:packet.packetScenarioRunId,packetId:packet.packetId,caseId:packet.caseId,packetSha256:packet.packetSha256,packetLocale:packet.packetLocale,packetProject:packet.packetProject,fingerprint:packet.fingerprint,candidateSha:packet.candidateSha,complete:true,authorityClosed:true}})
  }finally{await d.close()}
 })
}
async function demoDataList(response:APIResponse){expect(response.status()).toBe(200);const body=object(await response.json());expect(body.success).toBe(true);return demoArray(body.data)}
