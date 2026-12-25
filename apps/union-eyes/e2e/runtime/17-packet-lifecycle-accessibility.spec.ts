/** Demo03 / UX03 served exact-packet journey. Discovery runs no setup. No response, kernel or storage is substituted. */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page, type Locator, type TestInfo } from '@playwright/test'
import {attachFrozenDemoBrowserObservation} from '../helpers/frozen-demo-runtime'
import {requirePrivateQualifiedTest,requirePrivateQualifiedHook} from '../../../../tooling/scripts/lib/ue-c01-private-run.mjs'
import { loginRuntimePage } from '../helpers/runtime-auth'
import { registerOptionalCookieRejection, pressWhenEnabled } from '../helpers/auth'
import { blockingViolations, describeViolations, findKeyboardTrap, runAxe, walkTabOrder } from '../helpers/accessibility'
import { packetPayload, prepareRuntimePacketJourney, type RuntimePacketJourney, type PreparedRuntimePacket } from '../helpers/runtime-packet-journey'
import {completeRuntimeMemberTransfer} from '../helpers/runtime-member-transfer'

const locales=['en-CA','fr-CA'] as const
const words={en:{panel:'Exact packet approval and receipt',profile:'Create a typed signature profile',name:'Name on your signature',save:'Save my signature profile',select:'Your active saved signature',confirm:'I approve this exact handoff packet and the digest shown above.',sign:'Sign this exact packet',download:'Download verified document archive',reload:'Reload packet approval status',ack:'I acknowledge this exact downloaded packet'},
 fr:{panel:'Approbation et réception du dossier précis',profile:'Créer une signature typographique',name:'Nom de votre signature',save:'Enregistrer ma signature',select:'Votre signature enregistrée active',confirm:'J’approuve ce dossier de transmission précis et l’empreinte affichée ci-dessus.',sign:'Signer ce dossier précis',download:'Télécharger l’archive documentaire vérifiée',reload:'Actualiser l’état de signature du dossier',ack:'J’accuse réception de ce dossier précis téléchargé'}}
const stateFile=(project:string)=>{
 const root=process.env.UE_RUNTIME_STATE_DIR;if(!root||!path.isAbsolute(root))throw Error('Explicit private owned runtime state directory required')
 return path.join(root,`packet-accessibility-${project}.json`)
}
async function openPacket(page:Page,packet:PreparedRuntimePacket,locale:typeof locales[number]){
 const url=`/${locale}/dashboard/grievances/${packet.caseId}`,response=await page.goto(url,{waitUntil:'domcontentloaded'})
 expect(response?.status()).toBeLessThan(400);expect(new URL(page.url()).pathname).toBe(url)
 const details=page.locator('details').filter({hasText:packet.packetId}).last()
 await expect(details).toBeVisible();if((await details.getAttribute('open'))===null)await details.locator('summary').first().press('Enter')
 const panel=details.getByRole('region',{name:words[locale.startsWith('fr')?'fr':'en'].panel,exact:true})
 await expect(panel).toBeVisible();await expect(panel).toContainText(packet.packetId);await expect(panel).toContainText(packet.packetSha256)
 await expect.poll(()=>page.evaluate(()=>Array.from(document.querySelectorAll<HTMLElement>('main [style*="opacity"]')).filter(el=>el.getClientRects().length>0&&(el.textContent??'').trim()).every(el=>Number(getComputedStyle(el).opacity)>=0.999))).toBe(true)
 return{details,panel}
}
async function accessible(page:Page,panel:Locator,locale:'en-CA'|'fr-CA',info:TestInfo){
 await expect(page.getByRole('main')).toHaveCount(1);expect((await page.locator('html').getAttribute('lang'))?.slice(0,2)).toBe(locale.slice(0,2))
 await expect(panel.getByRole('heading').first()).toBeVisible()
 const scan=await runAxe(page),blocking=blockingViolations(scan.violations);expect(blocking,describeViolations(blocking)).toEqual([])
 const geometry=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,document:document.documentElement.scrollWidth,body:document.body.scrollWidth}));expect(geometry.document).toBeLessThanOrEqual(geometry.viewport+1);expect(geometry.body).toBeLessThanOrEqual(geometry.viewport+1)
 const stops=await walkTabOrder(page);expect(stops.length).toBeGreaterThan(0);expect(findKeyboardTrap(stops)).toBeNull()
 expect(stops.filter(s=>!s.visibleIndicator).map(s=>({tag:s.tag,name:s.name})),'every actual keyboard stop shows a visible focus indicator').toEqual([])
 expect(stops.filter((s,i)=>i>0&&s.order<0&&!s.inDialog).map(s=>s.name),'forward document order').toEqual([])
 await attachFrozenDemoBrowserObservation(page,info,locale,{axeBlockingViolations:blocking.length,keyboardStops:stops.length,keyboardTrap:findKeyboardTrap(stops)!==null,missingVisibleFocus:stops.filter(stop=>!stop.visibleIndicator).length})
}
test.describe('served exact packet: executive sign-off, scoped labour-relations recipient and accessible controls',()=>{
 test.describe.configure({mode:'serial',timeout:360000})
 let journey:RuntimePacketJourney,state:Record<string,unknown>,file:string
 const receipts:unknown[]=[]
 test.beforeAll(async({},info)=>{
  requirePrivateQualifiedHook(info)
  // The suite's six minutes apply to its tests only; preparing two complete packets is the longest step.
  test.setTimeout(360000)
  file=stateFile(info.project.name);expect(existsSync(file),'fresh cohort namespace; never overwrite prior evidence').toBe(false)
  journey=await prepareRuntimePacketJourney(2)
  state={schema:'ue.runtime-packet-accessibility.v1',runId:journey.runId,candidateSha:journey.candidateSha,servedBuild:journey.servedBuild,buildEnvironment:'owned_local_canonical',supervisionId:journey.supervisionId,fingerprint:journey.fingerprint,organizationId:journey.organizationId,packets:journey.packets,receipts,complete:false}
  mkdirSync(path.dirname(file),{recursive:true,mode:0o700});writeFileSync(file,JSON.stringify(state,null,2)+'\n',{mode:0o600})
 })
 test.afterAll(async()=>{
  if(!journey)return
  await journey.cleanup()
  state.complete=receipts.length===locales.length;state.authorityClosed=true
  writeFileSync(file,JSON.stringify(state,null,2)+'\n',{mode:0o600})
 })
 for(const[index,locale]of locales.entries())test(`Demo03 exact transmittal · ${locale}`,async({page,browser},info)=>{
  requirePrivateQualifiedTest(info)
  const packet=journey.packets[index],w=words[locale.startsWith('fr')?'fr':'en']
  const viewport=info.project.name==='desktop'?{width:1440,height:900}:info.project.name==='mobile'?{width:390,height:844}:{width:768,height:1024}
  await page.setViewportSize(viewport);await registerOptionalCookieRejection(page);await loginRuntimePage(page,journey.people.issuer.userId,journey.organizationId)
  const issuer=await openPacket(page,packet,locale);await expect(issuer.panel.getByRole('combobox',{name:w.select,exact:true})).toBeVisible();await accessible(page,issuer.panel,locale,info)
  const before=await journey.lifecycle('issuer',packet)
  const foreign=await(await journey.api('foreign')).get(`/api/grievances/${packet.caseId}/handoff-packets/${packet.packetId}/lifecycle`)
  expect([403,404]).toContain(foreign.status());expect(await journey.lifecycle('issuer',packet)).toEqual(before)
  const profiles=await packetPayload(await(await journey.api('issuer')).get('/api/correspondence/signatures'));expect(Array.isArray(profiles)).toBe(true)
  let active=(profiles as Record<string,unknown>[]).find(p=>p.isActive===true)
  if(!active){
   expect(profiles,'a fixture must not deactivate somebody’s existing default profile').toEqual([])
   await issuer.panel.locator('summary').filter({hasText:w.profile}).press('Enter')
   // The signature carries the name on the signer's membership record; nothing is typed.
   await expect(issuer.panel.getByText(w.name,{exact:true})).toBeVisible()
   const saved=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/correspondence/signatures'&&r.request().method()==='POST')
   await pressWhenEnabled(issuer.panel.getByRole('button',{name:w.save,exact:true}));await packetPayload(await saved)
   const observed=await packetPayload(await(await journey.api('issuer')).get('/api/correspondence/signatures')) as Record<string,unknown>[]
   active=observed.find(p=>p.isActive===true);expect(active).toBeTruthy()
  }
  const signatureId=String(active!.id),base=`/api/grievances/${packet.caseId}/handoff-packets/${packet.packetId}`
  const wrong=await(await journey.api('issuer')).post(base+'/attestation',{data:{operationId:crypto.randomUUID(),signatureId,packetSha256:'0'.repeat(64),approveExactPacket:true}})
  expect([403,409]).toContain(wrong.status());expect(await journey.lifecycle('issuer',packet)).toEqual(before)
  await issuer.panel.getByRole('combobox',{name:w.select,exact:true}).selectOption(signatureId)
  const confirmation=issuer.panel.getByRole('checkbox',{name:w.confirm,exact:true});await confirmation.focus();await page.keyboard.press('Space');await expect(confirmation).toBeChecked()
  const signed=page.waitForResponse(r=>new URL(r.url()).pathname===base+'/attestation'&&r.request().method()==='POST')
  await pressWhenEnabled(issuer.panel.getByRole('button',{name:w.sign,exact:true}));await packetPayload(await signed)
  const signedView=await journey.lifecycle('issuer',packet),attestation=signedView.records.find(r=>r.kind==='packet_executive_attestation')!
  expect(attestation).toBeTruthy();expect(attestation.value).toMatchObject({signedBy:journey.people.issuer.userId,packetSha256:packet.packetSha256})
  const early=await(await journey.api('recipient')).post(base+'/receipt',{data:{operationId:crypto.randomUUID(),attestationRecordId:attestation.recordId,packetSha256:packet.packetSha256,acknowledgeExactPacket:true}})
  expect([403,409]).toContain(early.status());expect((await journey.lifecycle('issuer',packet)).records).toEqual(signedView.records)
  const context=await browser.newContext({viewport,baseURL:new URL(page.url()).origin}),recipientPage=await context.newPage()
  try{
   expect(journey.people.recipient.role, 'supported representative capacity still requires an exact case grant').toBe('steward')
   await registerOptionalCookieRejection(recipientPage);await loginRuntimePage(recipientPage,journey.people.recipient.userId,journey.organizationId)
   const recipient=await openPacket(recipientPage,packet,locale);await accessible(recipientPage,recipient.panel,locale,info)
   const delivered=recipientPage.waitForResponse(r=>new URL(r.url()).pathname===base+'/download'&&r.request().method()==='GET')
   const download=recipientPage.waitForEvent('download')
   await pressWhenEnabled(recipient.details.getByRole('button',{name:w.download,exact:true}))
   const response=await delivered;expect(response.status()).toBe(200)
   const bytes=await response.body(),headers=response.headers();expect(headers['x-handoff-case']).toBe(packet.caseId);expect(headers['x-handoff-packet']).toBe(packet.packetId)
   expect(decodeURIComponent(headers['x-handoff-actor'])).toBe(journey.people.recipient.userId);expect(headers['x-handoff-source-sha256']).toBe(packet.packetSha256)
   expect(createHash('sha256').update(bytes).digest('hex')).toBe(headers['x-handoff-sha256']);expect(headers['x-handoff-seal-verified']).toBe('true')
   expect((await download).suggestedFilename()).toBe(`handoff-${packet.packetId}.zip`)
   await pressWhenEnabled(recipient.panel.getByRole('button',{name:w.reload,exact:true}))
   const ack=recipient.panel.getByRole('button',{name:w.ack,exact:true});await expect(ack).toBeVisible()
   const acknowledged=recipientPage.waitForResponse(r=>new URL(r.url()).pathname===base+'/receipt'&&r.request().method()==='POST')
   await pressWhenEnabled(ack);await packetPayload(await acknowledged)
   const readback=await journey.lifecycle('recipient',packet),receipt=readback.records.find(r=>r.kind==='packet_recipient_receipt')!
   expect(receipt).toBeTruthy();expect(receipt.value).toMatchObject({receivedBy:journey.people.recipient.userId,attestationRecordId:attestation.recordId,packetSha256:packet.packetSha256})
   await expect(recipient.panel.getByRole('status')).toBeVisible();await accessible(recipientPage,recipient.panel,locale,info)
   const transfer=await completeRuntimeMemberTransfer({journey,packet,locale,browser,viewport,info})
   const evidence={locale,viewport,project:info.project.name,candidateSha:journey.candidateSha,servedBuild:journey.servedBuild,buildEnvironment:'owned_local_canonical',runId:journey.runId,fingerprint:journey.fingerprint,packet,signedView,readback,archiveSha256:headers['x-handoff-sha256'],transfer,delivery:'not_asserted',qualification:'source_cohort_execution_only'}
   receipts.push(evidence);await info.attach('exact-packet-http-readback.json',{body:JSON.stringify(evidence,null,2),contentType:'application/json'})
   writeFileSync(file,JSON.stringify(state,null,2)+'\n',{mode:0o600})
  }finally{await context.close()}
 })
})
