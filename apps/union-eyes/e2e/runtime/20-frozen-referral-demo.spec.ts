/** Demo04 supported internal scoped referral source cohort. It makes no external
 * national-institution attestation, privileged-content admission or delivery claim. */
import {createHash} from 'node:crypto'
import {test,expect,type Page} from '@playwright/test'
import {prepareRuntimePacketJourney,packetObject,packetPayload,type PreparedRuntimePacket} from '../helpers/runtime-packet-journey'
import {prepareRuntimeReferralPolicy} from '../helpers/runtime-referral-policy'
import {openFrozenDemoPage,checkFrozenDemoPage,demoArray} from '../helpers/frozen-demo-runtime'
import {UE_TEST_CASES} from '../../tests/fixtures/test-cases'
import {requirePrivateQualifiedTest} from '../../../../tooling/scripts/lib/ue-c01-private-run.mjs'
import {pressWhenEnabled} from '../helpers/auth'
const labels={
 'en-CA':{panel:'Exact packet approval and receipt',profile:'Create a typed signature profile',name:'Name on your signature',save:'Save my signature profile',select:'Your active saved signature',approve:'I approve this exact handoff packet and the digest shown above.',sign:'Sign this exact packet',download:'Download verified document archive',reload:'Reload packet approval status',ack:'I acknowledge this exact downloaded packet'},
 'fr-CA':{panel:'Approbation et réception du dossier précis',profile:'Créer une signature typographique',name:'Nom de votre signature',save:'Enregistrer ma signature',select:'Votre signature enregistrée active',approve:'J’approuve ce dossier de transmission précis et l’empreinte affichée ci-dessus.',sign:'Signer ce dossier précis',download:'Télécharger l’archive documentaire vérifiée',reload:'Actualiser l’état de signature du dossier',ack:'J’accuse réception de ce dossier précis téléchargé'},
}
async function panel(page:Page,packet:PreparedRuntimePacket,locale:keyof typeof labels){
 const details=page.locator('details').filter({hasText:packet.packetId}).last();await expect(details).toBeVisible()
 if(await details.getAttribute('open')===null)await details.locator('summary').first().press('Enter')
 const region=details.getByRole('region',{name:labels[locale].panel,exact:true});await expect(region).toContainText(packet.packetSha256);return{details,region}
}
test.describe.configure({mode:'serial',timeout:360000})
for(const locale of ['en-CA','fr-CA'] as const)test(`Demo04 scoped referral, independent adopted policy/calendar trace and approved digested export · ${locale}`,async({page,browser},info)=>{
 requirePrivateQualifiedTest(info)
 const j=await prepareRuntimePacketJourney(1);let policy:Awaited<ReturnType<typeof prepareRuntimeReferralPolicy>>|undefined
 try{
  policy=await prepareRuntimeReferralPolicy(j,j.packets[0]);const packet=policy.packet,w=labels[locale]
  const timeline=demoArray(await j.get('recipient',`/api/cases/${packet.caseId}/timeline`));expect(timeline.length).toBeGreaterThan(0)
  expect(timeline.every(row=>typeof row.timestamp==='string'&&typeof row.type==='string')).toBe(true)
  const unrelated=UE_TEST_CASES.primaryAssigned.claimId
  const foreignRead=await(await j.api('recipient')).get(`/api/cases/${unrelated}`),foreignExport=await(await j.api('recipient')).get(`/api/cases/${unrelated}/export?format=json&envelope=true&purpose=representation`)
  expect([403,404]).toContain(foreignRead.status());expect([403,404]).toContain(foreignExport.status())
  await openFrozenDemoPage(page,info,locale,`/dashboard/grievances/${packet.caseId}`,j.people.issuer)
  const issuer=await panel(page,packet,locale)
  let profiles=demoArray(await packetPayload(await(await j.api('issuer')).get('/api/correspondence/signatures'))),signature=profiles.find(row=>row.isActive===true)
  if(!signature){
   expect(profiles).toEqual([]);await issuer.region.locator('summary').filter({hasText:w.profile}).press('Enter')
   // The signature carries the name on the signer's membership record; nothing is typed.
   await expect(issuer.region.getByText(w.name,{exact:true})).toBeVisible()
   const saved=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/correspondence/signatures'&&r.request().method()==='POST')
   await pressWhenEnabled(issuer.region.getByRole('button',{name:w.save,exact:true}));await packetPayload(await saved)
   profiles=demoArray(await packetPayload(await(await j.api('issuer')).get('/api/correspondence/signatures')));signature=profiles.find(row=>row.isActive===true)
  }
  if(!signature||typeof signature.id!=='string')throw Error('Actual active saved signature missing')
  await issuer.region.getByRole('combobox',{name:w.select,exact:true}).selectOption(signature.id)
  const approved=issuer.region.getByRole('checkbox',{name:w.approve,exact:true});await approved.focus();await page.keyboard.press('Space');await expect(approved).toBeChecked()
  const base=`/api/grievances/${packet.caseId}/handoff-packets/${packet.packetId}`
  const signed=page.waitForResponse(r=>new URL(r.url()).pathname===base+'/attestation'&&r.request().method()==='POST')
  await pressWhenEnabled(issuer.region.getByRole('button',{name:w.sign,exact:true}));await packetPayload(await signed);await checkFrozenDemoPage(page)
  const context=await browser.newContext({baseURL:new URL(page.url()).origin,viewport:page.viewportSize()??{width:390,height:844}})
  try{
   const recipientPage=await context.newPage();await openFrozenDemoPage(recipientPage,info,locale,`/dashboard/grievances/${packet.caseId}`,j.people.recipient)
   const recipient=await panel(recipientPage,packet,locale)
   const delivered=recipientPage.waitForResponse(r=>new URL(r.url()).pathname===base+'/download'&&r.request().method()==='GET'),download=recipientPage.waitForEvent('download')
   const fetchArchive=recipient.details.getByRole('button',{name:w.download,exact:true});await pressWhenEnabled(fetchArchive)
   const response=await delivered,bytes=await response.body(),headers=response.headers();expect(response.status()).toBe(200)
   expect(headers['x-handoff-source-sha256']).toBe(packet.packetSha256);expect(headers['x-handoff-seal-verified']).toBe('true')
   expect(createHash('sha256').update(bytes).digest('hex')).toBe(headers['x-handoff-sha256']);expect((await download).suggestedFilename()).toBe(`handoff-${packet.packetId}.zip`)
   await pressWhenEnabled(recipient.region.getByRole('button',{name:w.reload,exact:true}))
   const acknowledged=recipientPage.waitForResponse(r=>new URL(r.url()).pathname===base+'/receipt'&&r.request().method()==='POST')
   await pressWhenEnabled(recipient.region.getByRole('button',{name:w.ack,exact:true}));await packetPayload(await acknowledged)
   const readback=await j.lifecycle('recipient',packet);expect(readback.records.some(row=>row.kind==='packet_recipient_receipt')).toBe(true);await checkFrozenDemoPage(recipientPage)
   const evidence=packetObject(policy.calculation.evidence)
   await info.attach('Demo04-supported-referral-http-receipts.json',{body:JSON.stringify({scenario:'Demo-04',locale,project:info.project.name,candidateSha:j.candidateSha,servedBuild:j.servedBuild,buildEnvironment:'owned_local_canonical',fingerprint:j.fingerprint,actorCapacity:'exact case-scoped secondary LRO; independent executive exact-packet approver',expected:'Scoped internal referral accepted, adopted synthetic policy/calendar trace retained and exact approved archive digested; unrelated file refused',actual:{packet,timeline,calculation:policy.calculation,policyReadback:policy.recipientReadback,archiveSha256:headers['x-handoff-sha256'],readback,foreignRead:foreignRead.status(),foreignExport:foreignExport.status()},httpOrDbReceipt:true,policyEvidenceDigest:evidence.evidenceDigest,rehearsal:'NOT_ASSERTED',externalInstitutionalAcceptance:'SEPARATE_REQUIRED_EVIDENCE',privilegedContentAdmission:'SEPARATE_REQUIRED_EVIDENCE'},null,2),contentType:'application/json'})
  }finally{await context.close()}
 }finally{try{if(policy)await policy.retire()}finally{await j.cleanup()}}
})
