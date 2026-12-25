/** Joined Demo06/07 on the actual candidate server. All source records are
 * synthetic; no SQL writes, substituted writer, provider or invented receipts. */
import {randomUUID} from 'node:crypto'
import {test,expect} from '@playwright/test'
import {UE_TEST_USERS as U} from '../../tests/fixtures/test-users'
import {UE_TEST_ORGS} from '../../tests/fixtures/test-orgs'
import {prepareFrozenDemo,demoObject,demoArray,demoData,openFrozenDemoPage,checkFrozenDemoPage} from '../helpers/frozen-demo-runtime'

test.describe.configure({mode:'serial',timeout:240000})
for(const locale of ['en-CA','fr-CA'] as const){
 test(`Demo07 authorized synthetic import, independent digests and duplicate-free replay · ${locale}`,async({page},info)=>{
  const d=await prepareFrozenDemo(info)
  try{
   const source='synthetic-demo07-'+d.runId,externalId='case-'+d.runId
   const record={external_case_id:externalId,type:'contract',status:'filed',priority:'source-high',title:`Synthetic import ${d.runId}`,description:'Disposable qualification record; no institution or personal data.',organization_id:d.organizationId,filed_date:'2026-01-05T12:00:00Z',incident_date:'2026-01-02T12:00:00Z',grievant_user_id:U.memberPrimary.userId}
   const beforeAuthority=await d.authority()
   const observe=async()=>(await d.db.query('SELECT id::text,represented_member_user_id,priority,import_batch_id::text FROM public.grievances WHERE organization_id=$1 AND source_system=$2 AND external_case_id=$3',[d.organizationId,source,externalId])).rows
   const batchCount=async()=>Number((await d.db.query('SELECT count(*)::int AS count FROM public.ingestion_batches WHERE organization_id=$1 AND source_system=$2',[d.organizationId,source])).rows[0].count)
   const manifest=await demoData(await d.admin.post('/api/admin/ingest/manifests',{data:{source_system:source,case_ids:[externalId],expected_document_count:0}}))
   expect(manifest.digest).toMatch(/^[0-9a-f]{64}$/)
   const sameManifest=await demoData(await d.admin.post('/api/admin/ingest/manifests',{data:{source_system:source,case_ids:[externalId],expected_document_count:0}}));expect(sameManifest).toEqual(manifest)
   const input={source_system:source,source_manifest_id:manifest.manifestId,value_mapping:{priority:{'source-high':'high'}},records:[record]}
   const preview=await demoData(await d.admin.post('/api/admin/ingest',{data:{...input,dry_run:true}}))
   expect(preview).toMatchObject({status:'planned',dryRun:true,batchId:'',succeeded:0})
   expect(demoObject(preview.plan)).toMatchObject({persisted:false,counts:{insert:1,update:0,refuse:0,quarantine:0}})
   expect(await observe()).toEqual([]);expect(await batchCount()).toBe(0)
   const invalid=await demoData(await d.admin.post('/api/admin/ingest',{data:{...input,records:[{...record,type:'synthetic-invalid-type'}]}}))
   expect(invalid).toMatchObject({status:'failed',batchId:'',succeeded:0});expect(await observe()).toEqual([]);expect(await batchCount()).toBe(0)
   const foreign=await d.admin.post('/api/admin/ingest',{data:{...input,records:[{...record,organization_id:UE_TEST_ORGS.secondary.id}]}});expect(foreign.status()).toBe(403)
   expect(await observe()).toEqual([]);expect(await batchCount()).toBe(0)
   const committed=await demoData(await d.admin.post('/api/admin/ingest',{data:input}));expect(committed).toMatchObject({status:'completed',totalRecords:1,succeeded:1,failed:0,dryRun:false})
   expect(demoObject(committed.verification)).toMatchObject({passed:true,summary:{grievancesImported:1,documentsLinked:0,sourceManifestId:manifest.manifestId}})
   const stored=await observe();expect(stored).toHaveLength(1);expect(stored[0]).toMatchObject({represented_member_user_id:U.memberPrimary.userId,priority:'high'})
   const detail=await demoData(await d.admin.get(`/api/admin/ingest/batches/${committed.batchId}`));expect(detail).toMatchObject({id:committed.batchId,totalRecords:1,succeeded:1,failed:0})
   expect(demoArray(detail.records)[0]).toMatchObject({externalId,status:'succeeded',resolvedId:stored[0].id})
   const seals=(await d.db.query('SELECT record_digest,mapping_digest,outcome_digest,source_manifest_id::text,record_count,outcome FROM public.ue_ingestion_batch_manifests WHERE organization_id=$1 AND batch_id=$2',[d.organizationId,committed.batchId])).rows
   expect(seals).toHaveLength(1);for(const field of ['record_digest','mapping_digest','outcome_digest'])expect(seals[0][field]).toMatch(/^[0-9a-f]{64}$/)
   expect(seals[0]).toMatchObject({record_count:1,outcome:'completed',source_manifest_id:manifest.manifestId})
   const replay=await demoData(await d.admin.post('/api/admin/ingest',{data:input}));expect(replay.failed).toBe(0)
   const replayStored=await observe();expect(replayStored).toHaveLength(1);expect(replayStored[0].id).toBe(stored[0].id)
   expect(await d.authority(),'import cannot mint a mandate').toEqual(beforeAuthority)
   await openFrozenDemoPage(page,info,locale,`/dashboard/admin/migrations/${committed.batchId}`)
   await expect(page.getByRole('heading',{name:(locale==='fr-CA'?'Lot : ':'Batch: ')+source})).toBeVisible();await expect(page.getByRole('main')).toContainText(externalId);await checkFrozenDemoPage(page)
   await info.attach('Demo07-actual-http-postgresql-receipts.json',{body:JSON.stringify(d.receipt('Demo-07','current organization membership administrator','Read-only preview and invalid/foreign refusal; one persisted case and duplicate-free replay with sealed digests',{locale,manifest,preview,invalid,foreignStatus:foreign.status(),committed,detail,seals,replay,stored:replayStored,httpOrDbReceipt:true}),null,2),contentType:'application/json'})
  }finally{await d.close()}
 })
 test(`Demo06 governed external identities, ambiguous quarantine and documentary transfer/eligibility history · ${locale}`,async({page},info)=>{
  const d=await prepareFrozenDemo(info)
  try{
   const source='synthetic-demo06-'+d.runId,resolved='resolved-'+d.runId,ambiguous='ambiguous-'+d.runId
   const beforeAuthority=await d.authority()
   for(const[external,user]of [[resolved,U.memberPrimary],[ambiguous,U.memberPrimary],[ambiguous,U.clerkPrimary]] as const)
    await demoData(await d.admin.post('/api/admin/ingest/person-crosswalk',{data:{source_system:source,external_person_id:external,user_id:user.userId}}))
   const records=[resolved,ambiguous].map((person,index)=>({external_case_id:`${d.runId}-${index}`,type:'contract',status:'filed',title:`Synthetic identity ${index} ${d.runId}`,description:'Disposable identity reconciliation qualification only.',organization_id:d.organizationId,filed_date:'2026-01-05T12:00:00Z',grievant_external_id:person}))
   const manifest=await demoData(await d.admin.post('/api/admin/ingest/manifests',{data:{source_system:source,case_ids:records.map(record=>record.external_case_id),expected_document_count:0}}))
   const imported=await demoData(await d.admin.post('/api/admin/ingest',{data:{source_system:source,source_manifest_id:manifest.manifestId,records}}))
   expect(imported).toMatchObject({totalRecords:2,succeeded:1,failed:1})
   const linked=(await d.db.query('SELECT external_case_id,represented_member_user_id FROM public.grievances WHERE organization_id=$1 AND source_system=$2 ORDER BY external_case_id',[d.organizationId,source])).rows
   expect(linked).toEqual([{external_case_id:records[0].external_case_id,represented_member_user_id:U.memberPrimary.userId}])
   const queue=await demoData(await d.admin.get(`/api/admin/ingest/reconciliation?batch_id=${imported.batchId}`)),items=demoArray(queue.items)
   expect(items).toHaveLength(1);expect(items[0]).toMatchObject({externalCaseId:records[1].external_case_id,state:'open'})
   expect(JSON.stringify(items[0])).toContain('PERSON_AMBIGUOUS')
   const selfReview=await d.admin.post(`/api/admin/ingest/reconciliation/${items[0].id}`,{data:{decision:'reject',reason:'Same importer must not approve this synthetic reconciliation',operation_id:randomUUID()}});expect(selfReview.status()).toBe(403)
   const members=await demoData(await d.admin.get('/api/members?limit=200')),member=demoArray(members.members).find(row=>row.userId===U.memberPrimary.userId)
   if(!member||typeof member.id!=='string')throw Error('Actual organization member identity missing')
   const lifecyclePath=`/api/members/${member.id}/lifecycle`,prior=await demoData(await d.admin.get(lifecyclePath))
   const effectiveFrom=new Date((await d.db.query('SELECT clock_timestamp() AS at')).rows[0].at).toISOString()
   const eligibility=await demoData(await d.admin.post(lifecyclePath,{data:{operationId:randomUUID(),facet:'democratic_rights',value:'requires_review',expectedRevision:demoObject(prior.headRevisions).democratic_rights??0,effectiveFrom,effectiveUntil:null,reviewState:'requires_review',evidenceRef:`synthetic:${d.runId}:eligibility`,note:'Documentary synthetic fact; grants no account, office, case or voting authority'}}))
   const request=await demoData(await d.admin.post('/api/membership-transfers',{data:{operationId:randomUUID(),memberId:member.id,destinationOrganizationId:UE_TEST_ORGS.secondary.id,effectiveFrom,evidenceRef:`synthetic:${d.runId}:transfer`,consentEvidenceRef:`synthetic:${d.runId}:consent`,note:'Disposable documentary transfer; no destination account access'}}))
   const event=demoObject(request.event)
   const cancelled=await demoData(await d.admin.post(`/api/membership-transfers/${event.transferId}`,{data:{operationId:randomUUID(),action:'cancelled',expectedRevision:1,evidenceRef:`synthetic:${d.runId}:cancel`,note:'Qualification complete; preserve origin history'}}))
   expect(demoObject(cancelled.event)).toMatchObject({action:'cancelled',revision:2})
   const history=await demoData(await d.admin.get('/api/membership-transfers'));expect(history).toMatchObject({accountAccessChanged:false,historyRemainsInOrigin:true})
   expect(demoArray(history.events).filter(row=>row.transferId===event.transferId).map(row=>row.action)).toEqual(['cancelled','requested'])
   const eligibilityHistory=await demoData(await d.member.get(lifecyclePath));expect(demoArray(eligibilityHistory.history)).toEqual(expect.arrayContaining([expect.objectContaining({evidenceRef:`synthetic:${d.runId}:eligibility`,value:'requires_review'})]))
   expect(await d.authority(),'documentary import, transfer and eligibility cannot confer an office').toEqual(beforeAuthority)
   await openFrozenDemoPage(page,info,locale,`/dashboard/admin/migrations/${imported.batchId}`);await expect(page.getByRole('main')).toContainText(source);await checkFrozenDemoPage(page)
   await info.attach('Demo06-actual-identity-and-history-receipts.json',{body:JSON.stringify(d.receipt('Demo-06','current organization membership administrator','One governed identity linked; ambiguous identity quarantined and independent-review boundary enforced; documentary transfer and eligibility history retained',{locale,manifest,imported,linked,items,selfReviewStatus:selfReview.status(),eligibility,request,cancelled,history,eligibilityHistory,httpOrDbReceipt:true}),null,2),contentType:'application/json'})
  }finally{await d.close()}
 })
}
