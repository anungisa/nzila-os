/** Actual declared document/custody geometry, forced RLS and the unmodified
 * source material function. Historical retained rows and the three current
 * authority predicates are controlled fixture ports; no provider or native
 * institutional acceptance is asserted by this component.
 */
import {afterAll,beforeAll,beforeEach,expect,it} from 'vitest'
import {PGlite} from '@electric-sql/pglite'
import {getTableConfig} from 'drizzle-orm/pg-core'
import {randomUUID,createHash} from 'node:crypto'
import {documents,documentVersions} from '@/db/schema/documents-schema'
import {documentCopyCustody,documentCopyBindings} from '@/db/schema/document-copy-custody-schema'
import {ddl} from '@/lib/documents/test-support/pglite-document-database'
import {compileExitDocumentMaterialSql} from '@/db/auth/institution-exit-document-material'
import {exitSourceRelationsForTables} from '@/db/auth/institution-exit-source-relations'
const ORG=randomUUID(),OTHER=randomUUID(),PROGRAMME=randomUUID(),CLASSIFICATION=randomUUID(),DOCUMENT=randomUUID(),VERSION=randomUUID(),INTAKE=randomUUID(),CUSTODY=randomUUID(),OTHER_VERSION=randomUUID()
const bytes=Buffer.from('retained fixture generation whose exact content is separately read by the provider adapter'),contentSha256=createHash('sha256').update(bytes).digest('hex'),classificationSha256='a'.repeat(64)
const receipt={provider:'azure_blob',origin:'https://ownedstore.blob.core.windows.net',container:'union-eyes',objectName:`documents/${ORG}/intake/${INTAKE}/0123456789abcdef`,versionId:'retained-version',etag:'"retained-etag"',contentSha256,sizeBytes:bytes.length,verifiedAt:new Date().toISOString()}
let pg:PGlite,basePlan:Record<string,unknown>
async function runtime(work:()=>Promise<unknown>,options:{organizationId?:string;userId?:string;current?:boolean}={}){
 await pg.exec('BEGIN;SET LOCAL ROLE union_eyes_runtime')
 await pg.query("SELECT set_config('app.current_org_id',$1,true),set_config('app.current_user_id',$2,true),set_config('fixture.current_authority',$3,true)",[options.organizationId??ORG,options.userId??'exporter',String(options.current??true)])
 try{return await work()}finally{await pg.exec('ROLLBACK')}
}
const material=(version=VERSION,organization=ORG)=>pg.query<{material:Record<string,unknown>}>('SELECT public.ue_exit_document_material($1,$2,$3,$4,$5) material',[organization,PROGRAMME,CLASSIFICATION,classificationSha256,version])
beforeAll(async()=>{
 pg=new PGlite()
 await pg.exec(`CREATE ROLE ue_v2_owner NOLOGIN NOINHERIT;CREATE ROLE union_eyes_runtime NOLOGIN NOINHERIT;CREATE ROLE union_eyes_system NOLOGIN NOINHERIT;CREATE ROLE nzila_auth_exit_catalogue_reader NOLOGIN NOINHERIT;
 CREATE SCHEMA user_management;GRANT USAGE ON SCHEMA public,user_management TO nzila_auth_exit_catalogue_reader,union_eyes_runtime;
 CREATE FUNCTION user_management.auth_business_org_authorized(row_org uuid,roles text[]) RETURNS boolean LANGUAGE sql AS $$SELECT row_org=NULLIF(current_setting('app.current_org_id',true),'')::uuid AND current_setting('app.current_user_id',true)='exporter' AND current_setting('fixture.current_authority',true)='true'$$;
 REVOKE ALL ON FUNCTION user_management.auth_business_org_authorized(uuid,text[]) FROM PUBLIC;GRANT EXECUTE ON FUNCTION user_management.auth_business_org_authorized(uuid,text[]) TO nzila_auth_exit_catalogue_reader;
 CREATE FUNCTION public.ue_tenant_exit_current_authority(row_org uuid,programme uuid,unused text) RETURNS boolean LANGUAGE sql AS $$SELECT row_org='${ORG}'::uuid AND programme='${PROGRAMME}'::uuid AND current_setting('fixture.current_authority',true)='true'$$;
 CREATE FUNCTION public.ue_exit_classification_current(row_org uuid,target_version uuid,unused text) RETURNS boolean LANGUAGE sql AS $$SELECT row_org='${ORG}'::uuid AND target_version='${CLASSIFICATION}'::uuid AND current_setting('fixture.current_authority',true)='true'$$;
 REVOKE ALL ON FUNCTION public.ue_tenant_exit_current_authority(uuid,uuid,text),public.ue_exit_classification_current(uuid,uuid,text) FROM PUBLIC;GRANT EXECUTE ON FUNCTION public.ue_tenant_exit_current_authority(uuid,uuid,text),public.ue_exit_classification_current(uuid,uuid,text) TO nzila_auth_exit_catalogue_reader;
 CREATE TABLE public.ue_governance_instrument_versions(id uuid PRIMARY KEY,organization_id uuid,instrument_kind text,instrument_key text,version integer,content jsonb,content_sha256 text,approved_at timestamptz);
 ALTER TABLE public.ue_governance_instrument_versions OWNER TO ue_v2_owner;ALTER TABLE public.ue_governance_instrument_versions ENABLE ROW LEVEL SECURITY;ALTER TABLE public.ue_governance_instrument_versions FORCE ROW LEVEL SECURITY;
 GRANT SELECT(id,organization_id,instrument_kind,instrument_key,version,content,content_sha256,approved_at) ON public.ue_governance_instrument_versions TO nzila_auth_exit_catalogue_reader;
 CREATE POLICY fixture_current_private_plan ON public.ue_governance_instrument_versions FOR SELECT TO nzila_auth_exit_catalogue_reader USING(organization_id::text=NULLIF(current_setting('ue.exit_catalogue_org',true),'') AND instrument_key=NULLIF(current_setting('ue.exit_catalogue_key',true),''));`)
 const tables=[documents,documentVersions,documentCopyCustody,documentCopyBindings]
 for(const table of tables){const name=getTableConfig(table).name;await pg.exec(ddl(table));await pg.exec(`ALTER TABLE public.${name} OWNER TO ue_v2_owner;ALTER TABLE public.${name} ENABLE ROW LEVEL SECURITY;ALTER TABLE public.${name} FORCE ROW LEVEL SECURITY;REVOKE ALL ON public.${name} FROM PUBLIC,union_eyes_runtime,union_eyes_system;`)}
 const relations=exitSourceRelationsForTables(tables.map(table=>{const config=getTableConfig(table);return{name:config.name,columns:config.columns.map(column=>({name:column.name,type:column.getSQLType(),notNull:column.notNull}))}}))
 await pg.exec(compileExitDocumentMaterialSql(relations))
 for(const [organizationId,documentId,versionId,intakeId,custodyId] of [[ORG,DOCUMENT,VERSION,INTAKE,CUSTODY],[OTHER,randomUUID(),OTHER_VERSION,randomUUID(),randomUUID()]]){
  await pg.query("INSERT INTO public.documents(id,organization_id,name,file_url,file_type,uploaded_by,status,privacy_label) VALUES($1,$2,'Retained fixture','unread:https://arbitrary.invalid','text/plain','source-uploader','active','team_confidential')",[documentId,organizationId])
  await pg.query('INSERT INTO public.document_versions(id,organization_id,document_id,version_no,storage_key,content_hash,uploaded_by,metadata) VALUES($1,$2,$3,1,$4,$5,$6,$7::jsonb)',[versionId,organizationId,documentId,receipt.objectName,contentSha256,'source-uploader',JSON.stringify({sizeBytes:bytes.length})])
  await pg.query('INSERT INTO public.ue_document_copy_custody(id,organization_id,intake_id,principal_user_id,receipt,content_hash,size_bytes) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7)',[custodyId,organizationId,intakeId,'source-uploader',JSON.stringify(receipt),contentSha256,bytes.length])
  await pg.query('INSERT INTO public.ue_document_copy_bindings(custody_id,organization_id,document_id,version_id,intake_id,principal_user_id) VALUES($1,$2,$3,$4,$5,$6)',[custodyId,organizationId,documentId,versionId,intakeId,'source-uploader'])
 }
 const committed=(await pg.query<{source:string;custody:string}>("SELECT encode(sha256(convert_to(to_jsonb(v)::text,'UTF8')),'hex') source,encode(sha256(convert_to(to_jsonb(c)::text,'UTF8')),'hex') custody FROM document_versions v CROSS JOIN ue_document_copy_custody c WHERE v.id=$1 AND c.id=$2",[VERSION,CUSTODY])).rows[0]
 const now=Date.now();basePlan={schema:'ue.exit-institution-classification.v1',state:'active',organizationId:ORG,programmeId:PROGRAMME,capturePrincipalId:'exporter',validFrom:now-1000,expiresAt:now+3600000,documents:[{documentId:DOCUMENT,versionId:VERSION,sourceSha256:committed.source,custodySha256:committed.custody,contentSha256,sizeBytes:bytes.length,informationClass:'union_working',disposition:'portable',authorityReference:'Independent exact retained generation fixture'}]}
 await pg.query('INSERT INTO ue_governance_instrument_versions VALUES($1,$2,$3,$4,1,$5::jsonb,$6,clock_timestamp())',[CLASSIFICATION,ORG,'policy','exit-portability.'+PROGRAMME,JSON.stringify(basePlan),classificationSha256])
},60000)
beforeEach(async()=>{await pg.query('UPDATE ue_governance_instrument_versions SET content=$1::jsonb',[JSON.stringify(basePlan)]);await pg.query('DELETE FROM document_versions WHERE version_no>1')})
afterAll(async()=>{await pg?.close()})

it('executes the closed body over actual declared source columns and exact forced-RLS custody joins',async()=>{
 const result=await runtime(()=>material()) as {rows:{material:Record<string,unknown>}[]}
 expect(result.rows[0].material).toMatchObject({documentId:DOCUMENT,versionId:VERSION,intakeId:INTAKE,custodyId:CUSTODY,receipt,contentSha256,sizeBytes:bytes.length})
 expect((await pg.query<{relname:string;relrowsecurity:boolean;relforcerowsecurity:boolean}>("SELECT relname,relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname IN('documents','document_versions','ue_document_copy_bindings','ue_document_copy_custody') ORDER BY relname")).rows.every(row=>row.relrowsecurity===true&&row.relforcerowsecurity===true)).toBe(true)
 expect((await pg.query("SELECT has_table_privilege('union_eyes_runtime','public.ue_document_copy_custody','SELECT') allowed,has_schema_privilege('nzila_auth_exit_catalogue_reader','public','CREATE') schema_create")).rows).toEqual([{allowed:false,schema_create:false}])
})
it('refuses direct runtime custody reads, foreign org, another principal and revoked current authority',async()=>{
 await expect(runtime(()=>pg.query('SELECT receipt FROM public.ue_document_copy_custody'))).rejects.toThrow('permission denied')
 await expect(runtime(()=>material(VERSION,OTHER))).rejects.toThrow('CURRENT_AUTHORITY_REQUIRED')
 await expect(runtime(()=>material(),{userId:'other-principal'})).rejects.toThrow('CURRENT_AUTHORITY_REQUIRED')
 await expect(runtime(()=>material(),{current:false})).rejects.toThrow('CURRENT_AUTHORITY_REQUIRED')
})
it('refuses unadopted/retained versions and wrong exact source/custody commitments',async()=>{
 await expect(runtime(()=>material(OTHER_VERSION))).rejects.toThrow('EXACT_PORTABLE_GENERATION_REQUIRED')
 const original=(basePlan.documents as Record<string,unknown>[])[0]
 for(const changed of [{disposition:'retained'},{custodySha256:'d'.repeat(64)},{sourceSha256:'e'.repeat(64)}]){
  await pg.query('UPDATE ue_governance_instrument_versions SET content=$1::jsonb',[JSON.stringify({...basePlan,documents:[{...original,...changed}]})])
  await expect(runtime(()=>material())).rejects.toThrow(changed.disposition?'EXACT_PORTABLE_GENERATION_REQUIRED':'CURRENT_BOUND_CUSTODY_REQUIRED')
 }
})
it('sees a newer same-document version through its closed policy and refuses the formerly current generation',async()=>{
 await pg.query('INSERT INTO document_versions(id,organization_id,document_id,version_no,storage_key,content_hash,uploaded_by) VALUES($1,$2,$3,2,$4,$5,$6)',[randomUUID(),ORG,DOCUMENT,receipt.objectName+'-newer',contentSha256,'source-uploader'])
 await expect(runtime(()=>material())).rejects.toThrow('CURRENT_BOUND_CUSTODY_REQUIRED')
})
