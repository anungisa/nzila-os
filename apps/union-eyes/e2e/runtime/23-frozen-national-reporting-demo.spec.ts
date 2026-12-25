/** Demo05: actual critical-two publication and national readback; no case authority. */
import {test,expect} from '@playwright/test'
import {prepareRuntimeNationalReporting} from '../helpers/runtime-national-reporting'
import {loginRuntimePageInOrganization} from '../helpers/runtime-organization-auth'
import {NATIONAL_REPORTING_ACTORS as A} from '../../tests/fixtures/national-reporting'
import {registerOptionalCookieRejection,pressWhenEnabled} from '../helpers/auth'
import {checkFrozenDemoPage,bindFrozenDemoBrowserContext} from '../helpers/frozen-demo-runtime'
import {requirePrivateQualifiedTest,requirePrivateQualifiedHook} from '../../../../tooling/scripts/lib/ue-c01-private-run.mjs'
import {packetObject,packetPayload} from '../helpers/runtime-packet-journey'
test.describe.configure({mode:'serial',timeout:900000})
let prepared:Awaited<ReturnType<typeof prepareRuntimeNationalReporting>>
test.beforeAll(async({},info)=>{requirePrivateQualifiedHook(info);prepared=await prepareRuntimeNationalReporting()})
test.afterAll(async()=>{await prepared?.close()})
for(const locale of ['en-CA','fr-CA'] as const)test(`Demo05 exact22-branch approved publication exposes national bands and refuses bulk case access · ${locale}`,async({page},info)=>{
 requirePrivateQualifiedTest(info)
 const d=prepared
 const cases=await packetPayload(await d.recipient.get('/api/cases'))
 if(!Array.isArray(cases))throw Error('Actual national case-list array required')
 expect(cases,'national governance capacity confers no case access').toEqual([])
 const forbidden=await d.recipient.get(`/api/cases/${d.plan.cases[0].id}`);expect([403,404]).toContain(forbidden.status())
 await page.setViewportSize(info.project.name==='desktop'?{width:1440,height:900}:info.project.name==='tablet'?{width:768,height:1024}:{width:390,height:844})
 await registerOptionalCookieRejection(page)
 await loginRuntimePageInOrganization(page,A.recipient.userId,d.plan.nationalOrganizationId)
 const route=`/${locale}/dashboard/governance/authority`,response=await page.goto(route,{waitUntil:'domcontentloaded'})
 expect(response?.status()).toBeLessThan(400);expect(new URL(page.url()).pathname).toBe(route)
 bindFrozenDemoBrowserContext(page,info,locale)
 expect((await page.locator('html').getAttribute('lang'))?.slice(0,2)).toBe(locale.slice(0,2))
 const region=page.getByRole('region',{name:locale==='fr-CA'?'Agrégat national gouverné':'Governed national aggregate',exact:true})
 await expect(region).toBeVisible()
 await region.getByLabel(locale==='fr-CA'?'Cohorte exacte des 22 sections':'Exact 22-branch publication cohort',{exact:true}).fill(d.plan.branches.join(','))
 const actual=page.waitForResponse(r=>r.url().endsWith('/api/governance/branch-reporting')&&r.request().method()==='POST'&&r.request().postDataJSON()?.action==='read_national')
 await pressWhenEnabled(region.getByRole('button',{name:locale==='fr-CA'?'Lire les intervalles nationaux autorisés':'Read authorized national count bands',exact:true}))
 const browserReport=packetObject(await packetPayload(await actual))
 expect(browserReport).toEqual(d.report)
 await expect(region.getByRole('status').filter({hasText:locale==='fr-CA'?'sections; mois de publication':'branches; publication month'})).toContainText(`22 ${locale==='fr-CA'?'sections; mois de publication':'branches; publication month'}`)
 for(const [key,label] of [['active',locale==='fr-CA'?'Demandes initiales actives':'Active primary intakes'],['resolved',locale==='fr-CA'?'Demandes initiales résolues':'Resolved primary intakes']] as const){const band=packetObject(d.report[key]);await expect(region).toContainText(`${label}: ${band.lower}–${band.upper}`)}
 await expect(region).toContainText(locale==='fr-CA'?'une continuation officielle demeure une seule demande initiale':'a formal continuation remains one primary intake')
 await checkFrozenDemoPage(page)
  await info.attach('Demo05-actual-critical-two-22-branch-publication-readback.json',{body:JSON.stringify({scenario:'Demo-05',candidateSha:d.candidateSha,servedBuild:d.servedBuild,databaseFingerprint:d.databaseFingerprint,locale,project:info.project.name,actorCapacity:'exact named national recipient; live canonical president membership alone grants neither publication nor case access',expected:'22 source-computed immutable snapshots, each independently approved by two distinct current named principals; national count bands only; no case content',actual:{runId:d.state.runId,sourceDatasetSha256:d.plan.datasetSha256,ceremony:d.state.branches,persisted:d.stored,independentReadback:d.independentReadback,nationalReport:d.report,browserReport,negativeStatus:d.negatives,bulkCaseCount:cases.length,caseReadStatus:forbidden.status()},scope:'OWNED_LOCAL_SYNTHETIC_SERVED_SOURCE_COHORT',rehearsal:'NOT_ASSERTED',institutionalAttestation:'NOT_CREATED'},null,2),contentType:'application/json'})
})
