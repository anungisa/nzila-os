/** Actual canonical actor/kernel/adoption/RLS/custody/receipt journey; controlled SDK port and historical-age fixture only. */
import {randomUUID,createHash} from 'node:crypto'
import {writeFileSync} from 'node:fs'
import {expect,vi} from 'vitest'
import * as blobs from '@nzila/blob'
import {type CaseDomainDb,caseDomainFixture} from './case-primary-domain-testkit'
import {asRlsTx} from '@/lib/authority/store/audit'
import {appendCanonicalAuditLog} from '@/lib/audit/canonical-audit-chain'
import {appendInstrumentVersion,approveInstrumentVersion} from '@/lib/authority/store/governance-instruments'
import {recordApprovalDecision} from '@/lib/authority/store/mutations'
import {membershipSourceViaDefiner} from '@/lib/authority/store/platform-identity'
import {compileDocumentCopyCustodySql} from '../auth/document-copy-custody'
import {DOCUMENT_COPY_CUSTODY_CATALOG_QUERY,documentCopyCustodyViolations} from '../auth/document-copy-inspector'
import {compileGuardFunction} from '../auth/physical-guard-catalog'
import {RETENTION_DECISION_FENCE} from '../auth/retention-decision-fence'
import policyPins from '../auth/document-copy-policy-deparse.json'
import {recordNewDocumentProviderCustodyIn,previewDocumentProviderCopyIn} from '@/lib/documents/provider-copy-custody'
import {DATA_CLASSES} from '@/lib/retention/data-classes'
import {readInstitutionCatalogue} from '@/lib/tenant-exit/institution-catalogue'
import {RETENTION_SOURCE_CLASSES,retentionObligationKey} from '@/lib/retention/retention-obligation-contract'
import {executeRetentionObligation,readRetentionObligation} from '@/lib/retention/retention-obligation'
import {executeProviderCopyDisposition,readProviderCopyOperationsIn,type ProviderCopyTransaction} from '@/lib/retention/document-provider-disposition'
type F=Awaited<ReturnType<typeof caseDomainFixture>>
type Tenant=<T>(user:string,work:(tx:CaseDomainDb)=>Promise<T>)=>Promise<T>
async function withDefaultIsolation<T>(db:CaseDomainDb,isolation:'repeatable read'|'serializable',work:()=>Promise<T>){
 const previous=(await db.query<{isolation:string}>("SELECT current_setting('default_transaction_isolation') AS isolation")).rows[0].isolation
 if(!['read committed','read uncommitted','repeatable read','serializable'].includes(previous))throw Error('Unexpected fixture isolation')
 await db.exec(`SET default_transaction_isolation='${isolation}'`)
 try{return await work()}finally{await db.exec(`SET default_transaction_isolation='${previous}'`)}
}
export async function runDocumentProviderCopyJourney(f:F,tenant:Tenant){
 await f.db.exec(`ALTER TABLE documents ADD COLUMN IF NOT EXISTS metadata jsonb DEFAULT '{}';
 CREATE TABLE document_intakes(id uuid PRIMARY KEY,organization_id uuid NOT NULL,principal_user_id text NOT NULL,storage_key text NOT NULL,content_hash text NOT NULL,size_bytes bigint NOT NULL,status text NOT NULL,object_state text NOT NULL,expires_at timestamptz NOT NULL,accepted_document_id uuid,accepted_version_id uuid,matter_id uuid);
 CREATE TABLE document_versions(id uuid PRIMARY KEY,organization_id uuid NOT NULL,document_id uuid NOT NULL REFERENCES documents(id),storage_key text NOT NULL,content_hash text NOT NULL,uploaded_at timestamptz NOT NULL,version_no int NOT NULL,uploaded_by text NOT NULL,metadata jsonb DEFAULT '{}');
 CREATE TABLE document_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,document_id uuid NOT NULL REFERENCES documents(id),linked_entity_id uuid NOT NULL);
 CREATE TABLE case_documents(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,document_id uuid NOT NULL REFERENCES documents(id),claim_id uuid NOT NULL);`)
 for(const table of ['document_intakes','document_versions','document_links','case_documents'])await f.db.exec(`ALTER TABLE ${table} OWNER TO ue_v2_owner;ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;
 GRANT ${table==='document_intakes'?'SELECT,INSERT,UPDATE':table==='case_documents'?'SELECT':'SELECT,INSERT'} ON ${table} TO union_eyes_runtime;CREATE POLICY fixture_document_copy_tenant ON ${table} TO union_eyes_runtime USING(organization_id::text=current_setting('app.current_org_id',true)) WITH CHECK(organization_id::text=current_setting('app.current_org_id',true));`)
 await f.db.exec(compileDocumentCopyCustodySql())
 const inspect=async()=>(await f.db.query(DOCUMENT_COPY_CUSTODY_CATALOG_QUERY)).rows
 if(process.env.UPDATE_DOCUMENT_COPY_POLICY_PINS==='1'){
  const pins:Record<string,Record<string,unknown>[]>={}
  for(const path of ['pg_catalog,public','pg_catalog']){await f.db.exec('BEGIN');try{
   await f.db.exec('SET LOCAL search_path='+path)
   for(const row of await inspect())if(row.facet==='policy'){const value=row.value as Record<string,unknown>,key=String(value.relation)+'.'+String(value.name);pins[key]??=[];if(!pins[key].some(p=>JSON.stringify(p)===JSON.stringify(value)))pins[key].push(value)}
  }finally{await f.db.exec('ROLLBACK')}}
  writeFileSync(new URL('../auth/document-copy-policy-deparse.json',import.meta.url),JSON.stringify(pins,null,2)+'\n')
  Object.assign(policyPins,pins)
 }
 const initial=await inspect();expect(documentCopyCustodyViolations(initial),JSON.stringify(initial)).toEqual([])
 for(const mutation of ['GRANT SELECT ON ue_document_copy_custody TO union_eyes_runtime','GRANT UPDATE ON documents TO ue_document_copy_custodian','GRANT CREATE ON SCHEMA public TO ue_document_copy_custodian','ALTER TABLE ue_document_copy_bindings NO FORCE ROW LEVEL SECURITY','ALTER TABLE document_intakes DISABLE TRIGGER ue_document_copy_bind','ALTER FUNCTION ue_document_copy_record(uuid,jsonb) SECURITY INVOKER','ALTER POLICY ue_document_copy_source ON documents USING(true)',"CREATE TABLE fixture_foreign_copy_trigger(organization_id uuid);CREATE TRIGGER unrelated_name BEFORE INSERT ON fixture_foreign_copy_trigger FOR EACH ROW EXECUTE FUNCTION ue_document_copy_link_fence()"]){
  await f.db.exec('BEGIN');try{await f.db.exec(mutation);expect(documentCopyCustodyViolations(await inspect()),mutation).not.toEqual([])}finally{await f.db.exec('ROLLBACK')}
 }
 const oldEnv={account:process.env.AZURE_STORAGE_ACCOUNT_NAME,container:process.env.AZURE_BLOB_CONTAINER,enabled:process.env.UE_DOCUMENT_COPY_DISPOSITION_ENABLED}
 process.env.AZURE_STORAGE_ACCOUNT_NAME='ownedstore';process.env.AZURE_BLOB_CONTAINER='union-eyes';process.env.UE_DOCUMENT_COPY_DISPOSITION_ENABLED='true'
 const actor={organizationId:f.org,userId:'ops-admin'},deps={memberships:membershipSourceViaDefiner}
 const documentId=randomUUID(),versionId=randomUUID(),intakeId=randomUUID(),copyId=randomUUID(),operationId=randomUUID(),bytes=Buffer.from('Synthetic controlled document provider copy')
 const contentHash=createHash('sha256').update(bytes).digest('hex'),key=`documents/${f.org}/intake/${intakeId}/0123456789abcdef`
 const observed={provider:'azure_blob',origin:'https://ownedstore.blob.core.windows.net',container:'union-eyes',objectName:key,versionId:'owned-provider-v1',etag:'"owned-e1"',contentSha256:contentHash,sizeBytes:bytes.length,verifiedAt:new Date().toISOString()}
 let present=true,deletes=0
 const blob={getProperties:vi.fn(async()=>{if(!present)throw Object.assign(Error('owned absent'),{statusCode:404});return {versionId:observed.versionId,etag:observed.etag,contentLength:bytes.length}}),downloadToBuffer:vi.fn(async()=>bytes),delete:vi.fn(async()=>{deletes++;present=false;return {}})}
 const spy=vi.spyOn(blobs,'container').mockReturnValue({getBlockBlobClient:()=>({withVersion:(v:string)=>{expect(v).toBe(observed.versionId);return blob}})} as unknown as ReturnType<typeof blobs.container>)
 try{
  await f.seed(async()=>{await f.db.query("INSERT INTO documents(id,organization_id,document_type,status,content_text,description,created_at,updated_at,uploaded_at) VALUES($1,$2,'ordinary','archived','Synthetic extracted copy','Synthetic description','2019-01-01','2019-01-01','2019-01-01')",[documentId,f.org]);await f.db.query("INSERT INTO document_intakes VALUES($1,$2,'ops-admin',$3,$4,$5,'open','present',clock_timestamp()+interval '1 hour',NULL,NULL,NULL)",[intakeId,f.org,key,contentHash,bytes.length])})
  const custody=await tenant('ops-admin',tx=>recordNewDocumentProviderCustodyIn(asRlsTx(tx),{organizationId:f.org,userId:'ops-admin',intakeId,storageKey:key,contentHash,sizeBytes:bytes.length},observed))
  await tenant('ops-admin',async tx=>{await tx.query("INSERT INTO document_versions(id,organization_id,document_id,storage_key,content_hash,uploaded_at,version_no,uploaded_by) VALUES($1,$2,$3,$4,$5,clock_timestamp(),1,'ops-admin')",[versionId,f.org,documentId,key,contentHash]);await tx.query("UPDATE document_intakes SET status='accepted',object_state='attached',accepted_document_id=$2,accepted_version_id=$3 WHERE id=$1",[intakeId,documentId,versionId]);await appendCanonicalAuditLog(asRlsTx(tx),{organizationId:f.org,userId:'ops-admin',action:'document.intake.accept',resourceType:'document_intakes',resourceId:intakeId,details:{documentId,versionId}})})
  expect((await f.db.query('SELECT version_id FROM ue_document_copy_bindings WHERE custody_id=$1',[custody.id])).rows).toEqual([{version_id:versionId}])
  expect(await tenant('ops-admin',tx=>previewDocumentProviderCopyIn(asRlsTx(tx),f.org,versionId))).toMatchObject({state:'bound_new_upload',resourceId:versionId,documentId,custodyReceiptId:custody.id,providerReverified:false,dispositionAuthorized:false})
  const unavailable=await tenant('ops-admin',tx=>previewDocumentProviderCopyIn(asRlsTx(tx),f.org,randomUUID()))
  expect(unavailable).toMatchObject({state:'unbound_legacy_or_unavailable',dispositionAuthorized:false});expect(unavailable).not.toHaveProperty('custodyReceiptId')
  await expect(tenant(f.member,tx=>previewDocumentProviderCopyIn(asRlsTx(tx),f.org,versionId))).rejects.toThrow('CURRENT_INSPECTION_AUTHORITY')
  await expect(tenant('ops-admin',tx=>previewDocumentProviderCopyIn(asRlsTx(tx),randomUUID(),versionId))).rejects.toThrow('CURRENT_INSPECTION_AUTHORITY')
  await expect(tenant('ops-admin',tx=>tx.query("UPDATE document_versions SET uploaded_at='2000-01-01' WHERE id=$1",[versionId]))).rejects.toThrow()
  await expect(f.db.query("UPDATE document_versions SET uploaded_at='2000-01-01' WHERE id=$1",[versionId])).rejects.toThrow('BOUND_VERSION_IMMUTABLE')
  await expect(tenant('ops-admin',tx=>tx.query('DELETE FROM ue_document_copy_custody WHERE id=$1',[custody.id]))).rejects.toThrow()
  // Synthetic historical-age capsule only: current actor/adoption/holds, source guards and provider execution remain real.
  await f.seed(async()=>{await f.db.query("UPDATE ue_document_copy_custody SET created_at='2019-01-01',receipt=jsonb_set(receipt,'{verifiedAt}','\"2019-01-01T00:00:00.000Z\"') WHERE id=$1",[custody.id]);await f.db.query("UPDATE ue_document_copy_bindings SET created_at='2019-01-01' WHERE custody_id=$1",[custody.id]);await f.db.query("UPDATE document_versions SET uploaded_at='2019-01-01' WHERE id=$1",[versionId])})
  const reviewer='copy-reviewer'
  await f.db.query("INSERT INTO user_management.users(user_id,email,email_verified,is_active,lifecycle_state) VALUES($1,$2,true,true,'active')",[reviewer,reviewer+'@example.invalid'])
  await f.db.query('INSERT INTO user_management.organization_users VALUES($1,$2,\'president\',true)',[reviewer,f.org]);await f.db.query("INSERT INTO user_management.user_sessions(user_id,organization_id,session_token_hash,is_active,expires_at) VALUES($1,$2,$3,true,now()+interval '1 hour')",[reviewer,f.org,createHash('sha256').update('synthetic-notice-parent-session:'+reviewer).digest('hex')])
  const adopt=async(instrumentKey:string,content:unknown,named=['delegator'])=>{
   const v=await tenant('ops-admin',tx=>appendInstrumentVersion(tx,deps,{organizationId:f.org,authorUserId:'ops-admin',kind:'policy',key:instrumentKey,content,approval:'kernel',namedApproverIds:named},entry=>appendCanonicalAuditLog(asRlsTx(tx),entry).then(()=>undefined)))
   for(const user of named)await tenant(user,tx=>recordApprovalDecision(tx,deps,{organizationId:f.org,approvalRequestId:v.approvalRequestId!,approverUserId:user,decision:'approved'}))
   await tenant('ops-admin',tx=>approveInstrumentVersion(tx,deps,{organizationId:f.org,actorUserId:'ops-admin',kind:'policy',key:instrumentKey,versionId:v.versionId,approval:'kernel'},entry=>appendCanonicalAuditLog(asRlsTx(tx),entry).then(()=>undefined)))
   return v
  }
  const policy=await adopt('retention',{schema:'ue.retention.v1',basis:'Synthetic current record and owned-copy retention periods',classes:Object.fromEntries(DATA_CLASSES.map(c=>[c.id,{retainDays:c.floorDays??1}]))})
  const inventory=await adopt('information-inventory',{schema:'ue.information-inventory.v1',organizationId:f.org,basis:'Synthetic complete institution inventory with owned provider copy',controllerReference:'Synthetic controlled institution',classes:DATA_CLASSES.map(c=>({dataClass:c.id,purposes:['Synthetic independently reviewed institutional purpose'],retentionBasis:'Synthetic explicit retained identity and copied-byte obligations',copies:[{copyId:randomUUID(),systemId:'source-database',locatorReference:'primary:'+c.id,kind:'primary',classification:'restricted',custody:'institution',obligationReference:'Retain source identities and history',evidenceReference:'Synthetic source copy',evidenceSha256:'a'.repeat(64)},...(c.id==='document'?[{copyId,systemId:'union-eyes-document-blob',locatorReference:'custody:'+custody.id,kind:'provider',classification:'restricted',custody:'institution',obligationReference:'Reviewed exact ordinary version disposal',evidenceReference:'Synthetic owned provider version',evidenceSha256:'b'.repeat(64)}]:[])]}))})
  const rowHash=async(table:string,id:string)=>(await f.db.query<{sha:string}>(`SELECT encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex') AS sha FROM public.${table} s WHERE id=$1`,[id])).rows[0].sha
  const catalogue=await readInstitutionCatalogue(f.db),obligationId=randomUUID(),target={adapter:'azure_document_version_v1',copyId,systemId:'union-eyes-document-blob',kind:'provider',custody:'institution',dataClass:'document',relation:'document_versions',resourceId:versionId,documentId,custodyReceiptId:custody.id,sourceSha256:await rowHash('document_versions',versionId),custodySha256:await rowHash('ue_document_copy_custody',custody.id),anchorBasis:'current_document_retention',effect:'delete_owned_version'}
  const plan={schema:'ue.retention-obligation.v1',state:'active',organizationId:f.org,obligationId,retentionPolicy:{versionId:policy.versionId,contentSha256:policy.contentSha256},informationInventory:{versionId:inventory.versionId,contentSha256:inventory.contentSha256},catalogueSha256:catalogue.catalogueSha256,purpose:'Synthetic exact approved ordinary copied version retirement preserving provenance',validFrom:'2020-01-01T00:00:00.000Z',expiresAt:'2099-01-01T00:00:00.000Z',classes:DATA_CLASSES.map(c=>({dataClass:c.id,retainDays:c.floorDays??1,decision:c.id==='document'?'redact_primary_content':'retain',basis:'Synthetic independently reviewed retained original obligations',reviewAt:'2099-01-01T00:00:00.000Z'})),relations:catalogue.relations.map(r=>({relation:r.relation,shapeSha256:r.shapeSha256,dataClass:RETENTION_SOURCE_CLASSES[r.relation]??'governance_shared',retentionBasis:'Synthetic complete exact physical catalogue classification'})),noticeIds:[],primaryTargets:[{relation:'documents',resourceId:documentId,sourceSha256:await rowHash('documents',documentId),effect:'redact_content'}],copyTargets:[target]}
  const unboundVersion=randomUUID()
  await f.seed(()=>f.db.query("INSERT INTO document_versions(id,organization_id,document_id,storage_key,content_hash,uploaded_at,version_no,uploaded_by) VALUES($1,$2,$3,'documents/legacy-unbound',repeat('c',64),'2019-01-01',2,'ops-admin')",[unboundVersion,f.org,documentId]))
  expect(await tenant('ops-admin',tx=>previewDocumentProviderCopyIn(asRlsTx(tx),f.org,unboundVersion))).toMatchObject({state:'unbound_legacy_or_unavailable',providerReverified:false,dispositionAuthorized:false})
  const badPlan={...plan,copyTargets:[{...target,resourceId:unboundVersion,custodyReceiptId:randomUUID(),sourceSha256:await rowHash('document_versions',unboundVersion),custodySha256:'d'.repeat(64)}]}
  await adopt(retentionObligationKey(obligationId),badPlan,['delegator',reviewer])
  await expect(tenant('ops-admin',tx=>executeRetentionObligation(asRlsTx(tx),actor,obligationId,{operationId,relationOffset:0}))).rejects.toThrow('BOUND_NEW_UPLOAD_REQUIRED')
  expect(deletes).toBe(0);expect((await f.db.query('SELECT custody_id FROM ue_document_copy_bindings WHERE version_id=$1',[unboundVersion])).rows).toHaveLength(0)
  const version=await adopt(retentionObligationKey(obligationId),plan,['delegator',reviewer])
  await tenant('ops-admin',tx=>executeRetentionObligation(asRlsTx(tx),actor,obligationId,{operationId,relationOffset:0}))
  const operations=await tenant('ops-admin',async tx=>readProviderCopyOperationsIn(asRlsTx(tx),actor,await readRetentionObligation(asRlsTx(tx),actor,obligationId)))
  expect(operations).toContainEqual(expect.objectContaining({operationId,resourceId:versionId,state:'prepared'}))
  expect(deletes).toBe(0)
  const input={obligationId,planVersionId:version.versionId,planSha256:version.contentSha256,operationId,resourceId:versionId},transaction:ProviderCopyTransaction=work=>tenant('ops-admin',tx=>work(asRlsTx(tx)))
  const providerCallsBeforeIsolation=blob.getProperties.mock.calls.length
  for(const isolation of ['repeatable read','serializable'] as const)await withDefaultIsolation(f.db,isolation,async()=>{
   await expect(executeProviderCopyDisposition(transaction,actor,input)).rejects.toThrow('UE_RETENTION_REQUIRES_READ_COMMITTED')
   await expect(tenant('ops-admin',tx=>tx.query('SELECT public.ue_document_copy_material($1,$2,$3,$4)',[f.org,version.versionId,version.contentSha256,versionId]))).rejects.toThrow('UE_RETENTION_REQUIRES_READ_COMMITTED')
   await f.db.exec('BEGIN;SET LOCAL ROLE union_eyes_system')
   try{await expect(f.db.query('SELECT public.ue_document_copy_cleanup_material($1,$2)',[f.org,intakeId])).rejects.toThrow('UE_RETENTION_REQUIRES_READ_COMMITTED')}
   finally{await f.db.exec('ROLLBACK')}
  })
  expect(deletes).toBe(0);expect(present).toBe(true);expect(blob.getProperties).toHaveBeenCalledTimes(providerCallsBeforeIsolation)
  blob.getProperties.mockRejectedValueOnce(Object.assign(Error('Synthetic resource conflict before identity read'),{statusCode:409,code:'ContainerBeingDeleted'}))
  expect(await executeProviderCopyDisposition(transaction,actor,input)).toMatchObject({outcome:'provider_unavailable',state:'reconciliation_required',providerVerification:'conflict_or_unavailable',deleteAttempted:false})
  expect((await f.db.query("SELECT id FROM audit_logs WHERE organization_id=$1 AND action='retention.copy.completed' AND details->>'operationId'=$2",[f.org,operationId])).rows).toHaveLength(0)
  expect(deletes).toBe(0);expect(present).toBe(true)
  const providerCallsAfterConflict=blob.getProperties.mock.calls.length
  // Only the real PostgreSQL adapter exposes independent physical connections.
  // PGlite executes the isolation refusals above, never this contention proof.
  if(f.db.connect){
   // The installed fence on legal holds: placing a hold takes the retention decision lock before the hold is visible to anyone.
  for(const statement of [...RETENTION_DECISION_FENCE.functions.flatMap(compileGuardFunction),...RETENTION_DECISION_FENCE.triggers.filter(trigger=>trigger.table_name==='ue_legal_holds').map(trigger=>trigger.definition)])await f.db.exec(statement)
  const writer=await f.db.connect(),reader=await f.db.connect()
   let pending:Promise<{result?:Awaited<ReturnType<typeof executeProviderCopyDisposition>>;error?:unknown}>|null=null
   try{
    await writer.exec('BEGIN;SET LOCAL ROLE union_eyes_runtime')
    await writer.query("SELECT set_config('app.current_user_id','ops-admin',true),set_config('app.current_org_id',$1,true),set_config('app.current_session_token','synthetic-notice-parent-session:ops-admin',true)",[f.org])
    const hold=(await writer.query<{id:string}>("INSERT INTO ue_legal_holds(organization_id,data_classes,resource_ids,reason,legal_authority,placed_by) VALUES($1,ARRAY['document'],ARRAY[$2::uuid],'Synthetic concurrent exact-version preservation','Synthetic independent lawful preservation','ops-admin') RETURNING id",[f.org,documentId])).rows[0]
    const pid=(await reader.query<{pid:number}>('SELECT pg_backend_pid() AS pid')).rows[0].pid
    await reader.exec("BEGIN ISOLATION LEVEL READ COMMITTED;SET LOCAL ROLE union_eyes_runtime;SET LOCAL statement_timeout='5s'")
    await reader.query("SELECT set_config('app.current_user_id','ops-admin',true),set_config('app.current_org_id',$1,true),set_config('app.current_session_token','synthetic-notice-parent-session:ops-admin',true)",[f.org])
    let settled=false
    pending=executeProviderCopyDisposition(work=>work(asRlsTx(reader)),actor,input).then(result=>{settled=true;return{result}},error=>{settled=true;return{error}})
    const deadline=Date.now()+3000
    for(;;){
     const waiting=(await f.db.query<{waiting:boolean}>("SELECT wait_event_type='Lock' AS waiting FROM pg_stat_activity WHERE pid=$1",[pid])).rows[0]?.waiting
     if(waiting)break
     if(settled||Date.now()>deadline)throw Error('Native retention reader did not wait for the current hold decision')
     await new Promise(resolve=>setTimeout(resolve,20))
    }
    expect(deletes).toBe(0);expect(blob.getProperties).toHaveBeenCalledTimes(providerCallsAfterConflict)
    await writer.exec('COMMIT')
    const result=await pending;if(result.error)throw result.error
    expect(result.result).toMatchObject({outcome:'held',providerVerification:'not_checked',deleteAttempted:false})
    await reader.exec('COMMIT')
    expect(deletes).toBe(0);expect(present).toBe(true)
    await tenant('delegator',tx=>tx.query("UPDATE ue_legal_holds SET released_by='delegator',released_at=clock_timestamp(),release_reason='Synthetic independent release after native contention proof' WHERE id=$1",[hold.id]))
   }finally{
    await writer.exec('ROLLBACK').catch(()=>undefined)
    if(pending)await pending
    await reader.exec('ROLLBACK').catch(()=>undefined)
    await writer.close();await reader.close()
   }
  }
  await f.db.exec("CREATE FUNCTION fixture_document_copy_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.action='retention.copy.completed' THEN RAISE EXCEPTION 'Synthetic final audit outage';END IF;RETURN NEW;END$$;CREATE TRIGGER fixture_document_copy_audit_failure BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fixture_document_copy_audit_failure()")
  await expect(executeProviderCopyDisposition(transaction,actor,input)).rejects.toThrow('Synthetic final audit outage')
  expect(deletes).toBe(1);expect(present).toBe(false)
  await f.db.exec('DROP TRIGGER fixture_document_copy_audit_failure ON audit_logs;DROP FUNCTION fixture_document_copy_audit_failure()')
  expect(await executeProviderCopyDisposition(transaction,actor,input)).toMatchObject({outcome:'already_absent_after_prepared',state:'recorded',wholeCopyErasure:false})
  expect(await executeProviderCopyDisposition(transaction,actor,input)).toMatchObject({replayed:true});expect(deletes).toBe(1)
 }finally{spy.mockRestore();for(const [key,value] of [['AZURE_STORAGE_ACCOUNT_NAME',oldEnv.account],['AZURE_BLOB_CONTAINER',oldEnv.container],['UE_DOCUMENT_COPY_DISPOSITION_ENABLED',oldEnv.enabled]] as const){if(value===undefined)delete process.env[key];else process.env[key]=value}}
}
