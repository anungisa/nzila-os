/** Frozen Demo02: actual assigned steward, documented synthetic group consent,
 * real scanned/classified bytes and unrelated-file refusal in each language. */
import {createHash} from 'node:crypto'
import {test,expect} from '@playwright/test'
import en from '../../messages/en-CA.json'
import fr from '../../messages/fr-CA.json'
import {prepareRuntimeGroupJourney} from '../helpers/runtime-group-journey'
import {openFrozenDemoPage,checkFrozenDemoPage} from '../helpers/frozen-demo-runtime'
import {packetObject,packetPayload} from '../helpers/runtime-packet-journey'
import {syntheticOcrDocument} from '../../tests/fixtures/ocr-documents'
import {ocrCopy} from '../../lib/documents/ocr-intake'
import {requirePrivateQualifiedTest} from '../../../../tooling/scripts/lib/ue-c01-private-run.mjs'
import {pressWhenEnabled} from '../helpers/auth'

test.describe.configure({mode:'serial',timeout:900000})
const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex')
for(const locale of ['en-CA','fr-CA'] as const)test(`Demo02 actual triage, independently mandated assignment, group consent and classified synthetic evidence · ${locale}`,async({page},info)=>{
 requirePrivateQualifiedTest(info)
 const d=await prepareRuntimeGroupJourney(),words=(locale==='fr-CA'?fr:en).grievanceDetailConsole
 let journeyFailure:unknown
 try{
  const participants=[d.people.member.userId,d.people.unrelated.userId],title=`SYNTHETIC Demo02 consent source ${d.runId}`
  const raster=await syntheticOcrDocument(locale,locale==='fr-CA',[
   `SYNTHETIC QA ONLY. No actual person, dispute, signature or institutional attestation. Run: ${d.runId}`,
   `Declared synthetic participants: ${participants.join(', ')}`,
   'Each synthetic participant consents in this declared alternate-form fixture to the same synthetic employer portion.',
  ]),bytes=raster.bytes
  await openFrozenDemoPage(page,info,locale,`/dashboard/grievances/${d.caseId}`,d.people.handler)
  const group=page.getByRole('region',{name:locale==='fr-CA'?'Participants du groupe et consentement documenté':'Group participants and documented consent',exact:true})
  await expect(group).toBeVisible();await expect(group).toContainText(`${locale==='fr-CA'?'Consentements actifs':'Active consents'}: 0`)
  const initial=packetObject(await packetPayload(await(await d.api('handler')).get(`/api/grievances/${d.caseId}/group-participants`)))
  expect(initial).toMatchObject({isGroupGrievance:true,readyToFile:false,activeParticipants:0,reasons:['fewer_than_two_consenting_participants']})
  await page.getByLabel(words.titlePlaceholder,{exact:true}).fill(title)
  await page.getByLabel(words.documentType,{exact:true}).selectOption('evidence')
  await page.getByLabel(words.privacyLabel,{exact:true}).selectOption('case_restricted')
  await page.getByLabel(words.uploadFile,{exact:true}).setInputFiles({name:`synthetic-consent-${d.runId}.${raster.extension}`,mimeType:raster.mimeType,buffer:bytes})
  const staged=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/documents/intakes'&&r.request().method()==='POST')
  const accepted=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/grievances/${d.caseId}/documents`&&r.request().method()==='POST')
  await pressWhenEnabled(page.getByRole('button',{name:words.upload,exact:true}))
  const intake=packetObject(await packetPayload(await staged,[201])),document=packetObject(await packetPayload(await accepted))
  expect(document).toMatchObject({grievanceId:d.caseId,replay:false});expect(intake.checksum).toBe(sha(bytes))
  const documentId=String(document.documentId),versionId=String(document.versionId)
  expect(documentId).toMatch(/^[0-9a-f-]{36}$/);expect(versionId).toMatch(/^[0-9a-f-]{36}$/)
  await expect(page.getByRole('status').filter({hasText:words.uploadSucceeded})).toBeVisible()
  const evidence=(await d.db.query("SELECT d.id::text,d.privacy_label,d.sha256,d.uploaded_by,v.id::text AS version_id,v.content_hash,l.linked_entity_type,l.linked_entity_id::text,d.metadata->'caseEvidence'->'scan' AS scan FROM documents d JOIN document_versions v ON v.document_id=d.id AND v.organization_id=d.organization_id JOIN document_links l ON l.document_id=d.id AND l.organization_id=d.organization_id WHERE d.organization_id=$1 AND d.id=$2",[d.organizationId,documentId])).rows
  expect(evidence).toHaveLength(1);expect(evidence[0]).toMatchObject({id:documentId,privacy_label:'case_restricted',sha256:sha(bytes),uploaded_by:d.people.handler.userId,version_id:versionId,content_hash:sha(bytes),linked_entity_type:'grievance',linked_entity_id:d.caseId,scan:{status:'clean',engine:'clamav'}})
  const download=packetObject(await packetPayload(await(await d.api('handler')).get(`/api/documents/${documentId}/download`))),origin=new URL(process.env.PLAYWRIGHT_BASE_URL!)
  const issued=new URL(String(download.downloadUrl),origin);expect(issued.origin).toBe(origin.origin);expect(issued.pathname).toBe(`/api/documents/${documentId}/content`)
  const actualBytes=await(await d.api('handler')).get(issued.pathname+issued.search);expect(actualBytes.status()).toBe(200);expect(sha(await actualBytes.body())).toBe(sha(bytes))
  const ocrWords=ocrCopy(locale),ocrPanel=page.getByRole('group',{name:`${ocrWords.existing}: ${title}`,exact:true})
  const ocrResponse=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/documents/${documentId}/ocr`&&r.request().method()==='POST',{timeout:120000})
  await ocrPanel.getByRole('button',{name:ocrWords.extract,exact:true}).click()
  const ocr=packetObject(await packetPayload(await ocrResponse))
  expect(ocr).toMatchObject({documentId,versionId,revisionNo:1,state:'machine_extraction',created:true,authoritative:false,reviewRequired:true,language:'en+fr'})
  expect(typeof ocr.text).toBe('string')
  for(const expected of raster.expected)expect(String(ocr.text).normalize('NFC')).toContain(expected)
  await expect(ocrPanel.getByRole('status')).toHaveText(ocrWords.review)
  await expect(ocrPanel.getByRole('textbox',{name:ocrWords.review,exact:true})).toHaveValue(String(ocr.text))
  expect(Number(ocr.confidence)).toBeGreaterThan(50);expect(ocr.textHash).toBe(sha(Buffer.from(String(ocr.text))))
  const transcript=(await d.db.query("SELECT r.document_id::text,r.version_id::text,r.state,r.text,r.text_hash,r.source_content_hash,r.classification,r.authored_by,r.language,a.id::text AS audit_id FROM document_transcript_revisions r JOIN audit_logs a ON a.organization_id=r.organization_id AND a.resource_id=r.document_id::text AND a.action='document.ocr.extract' AND a.xmin=r.xmin WHERE r.organization_id=$1 AND r.document_id=$2",[d.organizationId,documentId])).rows
  expect(transcript).toHaveLength(1);expect(transcript[0]).toMatchObject({document_id:documentId,version_id:versionId,state:'machine_extraction',text:ocr.text,text_hash:ocr.textHash,source_content_hash:sha(bytes),classification:'case_restricted',authored_by:d.people.handler.userId,language:'en+fr'})
  expect(transcript[0].audit_id).toMatch(/^[0-9a-f-]{36}$/)
  expect((await d.db.query('SELECT content_text,sha256 FROM documents WHERE organization_id=$1 AND id=$2',[d.organizationId,documentId])).rows).toEqual([{content_text:null,sha256:sha(bytes)}])
  expect((await d.db.query('SELECT id FROM document_transcript_publications WHERE organization_id=$1 AND document_id=$2',[d.organizationId,documentId])).rows).toHaveLength(0)
  const consentReceipts:Record<string,unknown>[]=[]
  await group.getByText(locale==='fr-CA'?'Consigner le consentement documenté d’un participant':'Record a participant’s documented consent',{exact:true}).click()
  for(const [index,memberUserId] of participants.entries()){
   await group.locator('input[name=memberUserId]').fill(memberUserId)
   await group.locator('input[name=employerPortionRef]').fill(`SYNTHETIC employer portion ${d.runId}`)
   await group.locator('select[name=consentForm]').selectOption('alternate_compliant_form')
   await group.locator('input[name=consentEvidenceRef]').fill(`document:${documentId}#${memberUserId}`)
   await group.locator('input[name=consentedAt]').fill(new Date().toISOString().slice(0,16))
   await group.locator('input[name=consentedAtOffset]').fill('+00:00')
   const response=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/grievances/${d.caseId}/group-participants`&&r.request().method()==='POST')
   await pressWhenEnabled(group.getByRole('button',{name:locale==='fr-CA'?'Consigner le consentement documenté':'Record documented consent',exact:true}))
   const receipt=packetObject(await packetPayload(await response));expect(receipt).toMatchObject({activeParticipants:index+1,readyToFile:index===1});consentReceipts.push(receipt)
   await expect(group).toContainText(`${locale==='fr-CA'?'Consentements actifs':'Active consents'}: ${index+1}`)
  }
  const stored=(await d.db.query("SELECT p.id::text,p.member_user_id,p.employer_portion_ref,p.consent_form,p.consent_evidence_ref,p.recorded_by,p.withdrawn_at,a.id::text AS audit_id,a.content_hash FROM grievance_group_participants p JOIN audit_logs a ON a.organization_id=p.organization_id AND a.resource_id=p.grievance_id::text AND a.action='grievance_group.participant.add' AND a.details->>'participantId'=p.id::text AND a.xmin=p.xmin WHERE p.organization_id=$1 AND p.grievance_id=$2 ORDER BY p.member_user_id",[d.organizationId,d.caseId])).rows
  expect(stored).toHaveLength(2);expect(stored.map(row=>row.member_user_id)).toEqual([...participants].sort())
  for(const row of stored){expect(row).toMatchObject({consent_form:'alternate_compliant_form',consent_evidence_ref:`document:${documentId}#${row.member_user_id}`,recorded_by:d.people.handler.userId,withdrawn_at:null});expect(row.audit_id).toMatch(/^[0-9a-f-]{36}$/);expect(row.content_hash).toMatch(/^[0-9a-f]{64}$/)}
  const audits=(await d.db.query("SELECT action,resource_id,user_id FROM audit_logs WHERE organization_id=$1 AND ((action='grievance_group.participant.add' AND resource_id=$2) OR (action='grievance.document_upload' AND resource_id=$3)) ORDER BY action,id",[d.organizationId,d.caseId,documentId])).rows
  expect(audits.filter(row=>row.action==='grievance_group.participant.add')).toHaveLength(2);expect(audits.filter(row=>row.action==='grievance.document_upload')).toHaveLength(1)
  const unrelatedDoc=await(await d.api('unrelated')).get(`/api/documents/${documentId}/download`),foreignDoc=await(await d.api('foreign')).get(`/api/documents/${documentId}/download`)
  expect([403,404]).toContain(unrelatedDoc.status());expect([403,404]).toContain(foreignDoc.status())
  const unrelatedOcr=await(await d.api('unrelated')).post(`/api/documents/${documentId}/ocr`),foreignOcr=await(await d.api('foreign')).post(`/api/documents/${documentId}/ocr`)
  expect([403,404]).toContain(unrelatedOcr.status());expect([403,404]).toContain(foreignOcr.status())
  expect((await d.db.query('SELECT text_hash,source_content_hash FROM document_transcript_revisions WHERE organization_id=$1 AND document_id=$2',[d.organizationId,documentId])).rows).toEqual([{text_hash:ocr.textHash,source_content_hash:sha(bytes)}])
  const duplicate=await(await d.api('handler')).post(`/api/grievances/${d.caseId}/group-participants`,{data:{memberUserId:participants[0],employerPortionRef:`SYNTHETIC employer portion ${d.runId}`,consentForm:'alternate_compliant_form',consentEvidenceRef:`document:${documentId}#${participants[0]}`,consentedAt:new Date().toISOString()}});expect(duplicate.status()).toBe(409)
  expect((await d.db.query('SELECT id::text FROM grievance_group_participants WHERE organization_id=$1 AND grievance_id=$2 ORDER BY id',[d.organizationId,d.caseId])).rows).toEqual(stored.map(row=>({id:row.id})).sort((a,b)=>String(a.id).localeCompare(String(b.id))))
  await checkFrozenDemoPage(page)
  await info.attach('Demo02-actual-triage-consent-classified-evidence.json',{body:JSON.stringify({scenario:'Demo-02',candidateSha:d.candidateSha,servedBuild:d.servedBuild,databaseFingerprint:d.databaseFingerprint,runId:d.runId,locale,project:info.project.name,actorCapacity:'current synthetic steward; independent accepted exact-case supervisory assignment authority; independently granted primary assignment',expected:'metadata-only triage, no read before assignment, two individually referenced synthetic documentary consents, real scanned classified object with exact-version byte readback, unrelated case/document and foreign-tenant refusals',actual:{caseId:d.caseId,triage:d.triage,mandateId:d.mandateId,assignment:d.assignment,intakeId:intake.intakeId,document:evidence[0],ocr:{documentId,versionId,state:ocr.state,authoritative:ocr.authoritative,reviewRequired:ocr.reviewRequired,language:ocr.language,textSha256:ocr.textHash,sourceSha256:sha(bytes),auditId:transcript[0].audit_id,realRasterRecognition:true,unrelatedStatus:unrelatedOcr.status(),foreignStatus:foreignOcr.status()},documentSha256:sha(bytes),downloadSha256:sha(await actualBytes.body()),consentReceipts,participants:stored,audits,negativeStatus:{...d.negativeStatus,unrelatedDocument:unrelatedDoc.status(),foreignDocument:foreignDoc.status(),duplicateConsent:duplicate.status()}},scope:'OWNED_LOCAL_SYNTHETIC_SERVED_SOURCE_COHORT',syntheticConsentOnly:true,actualHumanConsentOrInstitutionalAttestation:'NOT_ASSERTED',externalImmutableCustody:'NOT_ASSERTED',rehearsal:'NOT_ASSERTED'},null,2),contentType:'application/json'})
 }catch(error){journeyFailure=error;throw error}finally{try{await d.cleanup()}catch(cleanupError){if(journeyFailure)throw new AggregateError([journeyFailure,cleanupError],'Demo02 journey and its attempted cleanup failed');throw cleanupError}}
})
