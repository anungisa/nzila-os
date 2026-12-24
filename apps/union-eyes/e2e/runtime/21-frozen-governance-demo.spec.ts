/** Demo08 supported draft workflow only. A documentary committee appointment or
 * draft tally never becomes a certified result or an office. Positive approved
 * office succession remains the separately joined real authority-http ceremony. */
import {randomUUID} from 'node:crypto'
import {test,expect} from '@playwright/test'
import {UE_TEST_USERS as U} from '../../tests/fixtures/test-users'
import {prepareFrozenDemo,demoData,demoArray,openFrozenDemoPage,checkFrozenDemoPage} from '../helpers/frozen-demo-runtime'
import {pressWhenEnabled} from '../helpers/auth'
test.describe.configure({mode:'serial',timeout:240000})
for(const locale of ['en-CA','fr-CA'] as const)test(`Demo08 committee appointment and uncertified draft cannot confer an office · ${locale}`,async({page},info)=>{
 const d=await prepareFrozenDemo(info)
 try{
  const officer=await d.api(U.officerPrimary),before=await d.authority(),title='Synthetic committee '+d.runId
  const committee=await demoData(await officer.post('/api/governed-matters',{data:{operationId:randomUUID(),matterType:'committee',title,subjectMemberUserId:null,opening:{committee:'synthetic:'+d.runId,terms:'Documentary qualification committee; no office, delegated power or external certification.',termEndsDay:'2099-12-31'}}}),201)
  const appointment=await demoData(await officer.post(`/api/governed-matters/${committee.id}/acts`,{data:{operationId:randomUUID(),expectedRevision:committee.revision,act:'member_appointed',payload:{memberUserId:U.memberPrimary.userId},evidenceRef:null,decisionMandateId:null}}),201)
  expect(demoArray(appointment.acts)).toEqual(expect.arrayContaining([expect.objectContaining({act:'member_appointed',payload:{memberUserId:U.memberPrimary.userId}})]))
  const titleOnly=await d.member.get(`/api/governed-matters/${committee.id}`);expect([403,404]).toContain(titleOnly.status())
  const session=await demoData(await officer.post('/api/voting/sessions',{data:{title:'Synthetic draft result '+d.runId,description:'Qualification draft only; not a certified vote or an institutional result.',type:'election',meetingType:'executive_board',governance:{conduct:{method:'external',timeZone:'America/Toronto',appealWindowDays:7,tieRule:'refer_to_adopted_procedure',acclamationWhenUnopposed:false}}}}),201)
  expect(session.status).toBe('draft')
  const results=await demoData(await officer.get(`/api/governance/elections/sessions/${session.id}/results`));expect(results).toMatchObject({resultsWithheld:true,certification:'NOT_CERTIFIED',totalVotes:null,results:[]})
  const forged=await officer.post(`/api/elections/${session.id}/succession`,{data:{certified:true,verifiedBy:'MUST-NOT-BECOME-AUTHORITY',grant:{decisionId:randomUUID(),principalUserId:U.officerPrimary.userId}}});expect([403,404]).toContain(forged.status())
  expect(await d.authority(),'a documentary appointment, draft tally and body grant confer no office').toEqual(before)
  const persisted=(await d.db.query('SELECT status,metadata FROM public.voting_sessions WHERE organization_id=$1 AND id=$2',[d.organizationId,session.id])).rows[0]
  expect(persisted.status).toBe('draft');expect(persisted.metadata?.externalResult).toBeUndefined()
  await openFrozenDemoPage(page,info,locale,'/dashboard/governance/matters',U.officerPrimary)
  await expect(page.getByRole('heading',{name:locale==='fr-CA'?'Dossiers régis':'Governed matters',exact:true})).toBeVisible()
  const item=page.getByRole('listitem').filter({hasText:title});await expect(item).toHaveCount(1)
  await pressWhenEnabled(item.getByRole('button',{name:locale==='fr-CA'?'Ouvrir':'Open',exact:true}))
  await expect(page.locator('#matter-detail')).toContainText(title);await expect(page.getByText(U.memberPrimary.userId,{exact:false}).first()).toBeVisible();await checkFrozenDemoPage(page)
  await info.attach('Demo08-draft-and-committee-http-postgresql-receipts.json',{body:JSON.stringify(d.receipt('Demo-08','current organization officer; live handler of its own confidential governed matter','Documentary committee appointment retained; draft result withheld and uncertified; request-body certification confers no office',{locale,committee,appointment,session,results,titleOnlyStatus:titleOnly.status(),forgedSuccessionStatus:forged.status(),persisted,httpOrDbReceipt:true,positiveAuthoritySuccession:'separate source-owned authority-http phase A04/A05',institutionalResultCertification:'SEPARATE_REQUIRED_EVIDENCE',externalCertification:'NOT_CREATED'}),null,2),contentType:'application/json'})
 }finally{await d.close()}
})
