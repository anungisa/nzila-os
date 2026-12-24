/** Candidate-bound synthetic demonstrations: all writes use real supported APIs;
 * the independent PostgreSQL observer is read-only for its entire transaction. */
import {randomUUID} from 'node:crypto'
import {ownedRuntimeOperatorClient} from '../../scripts/runtime/owned-fixture-client'
import {expect,type APIRequestContext,type Page,type TestInfo} from '@playwright/test'
import {runtimeRequestAs,loginRuntimePage} from './runtime-auth'
import {registerOptionalCookieRejection,settleOptionalCookieNotice} from './auth'
import {blockingViolations,describeViolations,runAxe,walkTabOrder,findKeyboardTrap} from './accessibility'
import {ownedRuntimeOperatorUrl,readRuntimeFixtureAuth} from '../../scripts/runtime/fixture-auth'
import {UE_TEST_USERS as U} from '../../tests/fixtures/test-users'
import {UE_TEST_ORGS} from '../../tests/fixtures/test-orgs'
import {requirePrivateQualifiedTest} from '../../../../tooling/scripts/lib/ue-c01-private-run.mjs'
const browserObservationContext=new WeakMap<Page,{info:TestInfo;locale:'en-CA'|'fr-CA'}>()
const observationIdentity=new WeakMap<Page,{pageObservationId:string;sequence:number}>()
export function demoObject(value:unknown):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Actual object receipt required')
 return value as Record<string,unknown>
}
export function demoArray(value:unknown):Record<string,unknown>[] {if(!Array.isArray(value))throw Error('Actual array receipt required');return value.map(demoObject)}
export async function demoData(response:{status():number;json():Promise<unknown>},status=200){
 expect(response.status(),'actual supported HTTP response').toBe(status)
 const body=demoObject(await response.json());expect(body.success).toBe(true)
 return demoObject(body.data)
}
export async function prepareFrozenDemo(info:TestInfo){
 requirePrivateQualifiedTest(info)
 expect(process.env.QA_TEST_ENV).toBe('true');expect(process.env.UE_ENVIRONMENT).toBe('local');expect(process.env.UE_CANONICAL_BOOTSTRAP_V2).toBe('1')
 const candidateSha=process.env.UE_RUNTIME_CANDIDATE_SHA;if(!candidateSha||! /^[0-9a-f]{40}$/.test(candidateSha))throw Error('Exact candidate required')
 const operator=ownedRuntimeOperatorUrl(),fixture=readRuntimeFixtureAuth(operator);if(!fixture)throw Error('Private canonical fixture provenance required')
 const db=ownedRuntimeOperatorClient();await db.connect();await db.query('BEGIN READ ONLY')
 expect((await db.query("SELECT current_setting('transaction_read_only') AS mode")).rows[0].mode).toBe('on')
 const clients:APIRequestContext[]=[]
 const api=async(user:{userId:string;orgId:string})=>{const context=await runtimeRequestAs(user.userId,user.orgId);clients.push(context);return context}
 try{
  const admin=await api(U.adminPrimary),member=await api(U.memberPrimary)
  const version=await admin.get('/api/version');expect(version.status()).toBe(200)
  const servedBuild=demoObject(await version.json());expect(servedBuild).toMatchObject({app:'union-eyes',gitSha:candidateSha})
  const health=await admin.get('/api/health');expect(health.status()).toBe(200)
  const body=demoObject(await health.json()),checks=demoObject(body.checks)
  for(const name of ['database','auth','catalogAuthority'])expect(demoObject(checks[name]).status).toBe('ok')
  const runId=randomUUID(),organizationId=UE_TEST_ORGS.primary.id
  const authority=async()=>(await db.query("SELECT id::text,encode(sha256(convert_to(to_jsonb(m)::text,'UTF8')),'hex') AS sha256 FROM public.ue_authority_mandates m WHERE organization_id=$1 ORDER BY id",[organizationId])).rows
  const receipt=(scenario:string,actorCapacity:string,expected:string,actual:unknown)=>({scenario,runId,candidateSha,servedBuild,buildEnvironment:'owned_local_canonical',fingerprint:fixture.databaseFingerprint,actorCapacity,expected,actual,project:info.project.name,qualification:'SOURCE_COHORT_ONLY',rehearsal:'NOT_ASSERTED'})
  return{runId,organizationId,candidateSha,servedBuild,db,admin,member,api,authority,receipt,close:async()=>{await db.query('ROLLBACK').catch(()=>undefined);await db.end();for(const context of clients)await context.dispose()}}
 }catch(error){await db.query('ROLLBACK').catch(()=>undefined);await db.end();for(const context of clients)await context.dispose();throw error}
}
export async function openFrozenDemoPage(page:Page,info:TestInfo,locale:'en-CA'|'fr-CA',route:string,actor:{userId:string;orgId:string}=U.adminPrimary){
 bindFrozenDemoBrowserContext(page,info,locale)
 await page.setViewportSize(info.project.name==='desktop'?{width:1440,height:900}:info.project.name==='tablet'?{width:768,height:1024}:{width:390,height:844})
 await registerOptionalCookieRejection(page);await loginRuntimePage(page,actor.userId,actor.orgId)
 const expected=`/${locale}${route}`,response=await page.goto(expected,{waitUntil:'domcontentloaded'})
 expect(response?.status()).toBeLessThan(400);expect(new URL(page.url()).pathname).toBe(expected)
 await expect(page.getByRole('main')).toHaveCount(1);expect((await page.locator('html').getAttribute('lang'))?.slice(0,2)).toBe(locale.slice(0,2))
 // These journeys use the keyboard; the privacy notice must be answered before their first keypress.
 await settleOptionalCookieNotice(page)
}
export function bindFrozenDemoBrowserContext(page:Page,info:TestInfo,locale:'en-CA'|'fr-CA'){
 browserObservationContext.set(page,{info,locale})
}
export async function checkFrozenDemoPage(page:Page){
 const scan=await runAxe(page),blocking=blockingViolations(scan.violations);expect(blocking,describeViolations(blocking)).toEqual([])
 const stops=await walkTabOrder(page);expect(stops.length).toBeGreaterThan(0);expect(findKeyboardTrap(stops)).toBeNull()
 expect(stops.filter(stop=>!stop.visibleIndicator).map(stop=>stop.name),'actual visible keyboard focus').toEqual([])
 const geometry=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));expect(geometry.scroll).toBeLessThanOrEqual(geometry.width+1)
 const context=browserObservationContext.get(page);if(!context)throw Error('UX05 actual opened page/test context required')
 await attachFrozenDemoBrowserObservation(page,context.info,context.locale,{axeBlockingViolations:blocking.length,keyboardStops:stops.length,keyboardTrap:false,missingVisibleFocus:stops.filter(stop=>!stop.visibleIndicator).length})
}
export async function attachFrozenDemoBrowserObservation(page:Page,info:TestInfo,locale:'en-CA'|'fr-CA',checks:{axeBlockingViolations:number;keyboardStops:number;keyboardTrap:boolean;missingVisibleFocus:number}){
 expect(checks.axeBlockingViolations).toBe(0);expect(checks.keyboardStops).toBeGreaterThan(0);expect(checks.keyboardTrap).toBe(false);expect(checks.missingVisibleFocus).toBe(0)
 const measured=await page.evaluate(()=>({language:document.documentElement.lang,clientWidth:document.documentElement.clientWidth,clientHeight:document.documentElement.clientHeight,innerWidth:window.innerWidth,innerHeight:window.innerHeight,scrollWidth:document.documentElement.scrollWidth}))
 const viewport=page.viewportSize();expect(viewport).not.toBeNull();expect(measured.language.slice(0,2)).toBe(locale.slice(0,2));expect(measured.innerWidth).toBe(viewport!.width);expect(measured.innerHeight).toBe(viewport!.height);expect(measured.scrollWidth).toBeLessThanOrEqual(measured.clientWidth+1)
 let identity=observationIdentity.get(page);if(!identity){identity={pageObservationId:randomUUID(),sequence:0};observationIdentity.set(page,identity)}
 await info.attach('ux05-browser-observation.json',{body:JSON.stringify({schema:'UE_UX05_BROWSER_OBSERVATION/1',locale,project:info.project.name,viewport,measured,pageObservationId:identity.pageObservationId,sequence:identity.sequence++,checks:{...checks,overflow:false},source:'attachFrozenDemoBrowserObservation',observedAfterAssertions:true}),contentType:'application/json'})
}
