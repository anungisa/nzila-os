import { exitSourceRelationsForTables } from '@/db/auth/institution-exit-source-relations'
import { RETENTION_SOURCE_CLASSES } from '@/lib/retention/retention-obligation-contract'
import { CASE_DOMAIN_ROW_CURRENT_BODY } from '@/db/auth/case-primary-domain-guards'
import { compileExitCatalogueReaderSql,compileExitCatalogueCensusSql } from '@/db/auth/institution-exit-catalogue-reader'
import { compileExitSourceFreezeSql } from '@/db/auth/institution-exit-source-freeze'
import { compileExitLifecycleSql } from '@/db/auth/institution-exit-lifecycle'
import { readInstitutionCatalogue } from '../institution-catalogue'
import { captureInstitutionBatch } from '../institution-capture'
import type { InstitutionClassification } from '../institution-catalogue-contract'
import { compileTenantExitAuthoritySql } from '@/db/auth/tenant-exit-runtime-authority'
import { installOfficeStandingFixture, installPrivateGovernanceFixture } from '@/db/__tests__/private-governance-testkit'
/** Actual kernel/store/session-fixture/source integration on disposable PGlite.
 * Synthetic identity/business fixtures remain distinct from nativePG16, served
 * browser, real recipient/provider and production qualification.
 */
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { freshDb, kit, minutesAgo } from '@/db/__tests__/authority-kernel-testkit'
import { ORG, U } from '@/db/__tests__/authority-kernel-harness'
import { compileExitPortabilityPrivacySql,
  EXIT_PORTABILITY_PRIVACY_CATALOG_QUERY, exitPortabilityPrivacyViolations } from '@/db/auth/tenant-exit-portability-privacy'
import { assignCase } from '@/lib/authority/store/lifecycle'
import { asRlsTx } from '@/lib/authority/store/audit'
import { appendCanonicalAuditLog } from '@/lib/audit/canonical-audit-chain'
import { appendInstrumentVersion, approveInstrumentVersion } from '@/lib/authority/store/governance-instruments'
import { recordApprovalDecision } from '@/lib/authority/store/mutations'
import type { SqlExecutor } from '@/lib/authority/store/executor'
import { DATA_CLASSES } from '@/lib/retention/data-classes'
import { INFORMATION_INVENTORY_KEY } from '@/lib/retention/information-inventory-contract'
import { proposeTenantExit, authorizeTenantExit,cancelTenantExit,exportTenantExit,readTenantExit } from '../programme'
import { EXIT_PORTABILITY_PREFIX } from '../portability-contract'

vi.mock('@/lib/auth/canonical-bootstrap', () => ({ currentStateContextEnabled: () => true }))
let db: PGlite, k: ReturnType<typeof kit>, programmeId: string
const nullRootId=randomUUID(),nullChildId=randomUUID()
const institutionRootId=randomUUID(),foreignRootId=randomUUID(),institutionChildId=randomUUID(),foreignChildId=randomUUID()
const caseId = randomUUID(), moreCases = [randomUUID(),randomUUID()], actor = { organizationId: ORG, userId: U.president }, description = 'Synthetic institution-owned fixed case record'
const audit = (exec: SqlExecutor) => (entry: Parameters<typeof appendCanonicalAuditLog>[1]) => appendCanonicalAuditLog(asRlsTx(exec), entry).then(() => undefined)
async function adopt(key: string, content: unknown) {
  const version = await k.as(U.vp)(exec => appendInstrumentVersion(exec, k.deps, { organizationId: ORG,
    authorUserId: U.vp, kind: 'policy', key, content, approval: 'kernel', namedApproverIds: (content as {schema?:string}).schema==='ue.exit-institution-classification.v1'?[U.treasurer,U.officer]:[U.treasurer],
    sourceInstrument: 'Synthetic institution-approved portability fixture' }, audit(exec)))
  await k.as(U.treasurer)(exec => recordApprovalDecision(exec, k.deps, { organizationId: ORG,
    approvalRequestId: version.approvalRequestId!, approverUserId: U.treasurer, decision: 'approved' }))
  if((content as {schema?:string}).schema==='ue.exit-institution-classification.v1')await k.as(U.officer)(exec=>recordApprovalDecision(exec,k.deps,{organizationId:ORG,approvalRequestId:version.approvalRequestId!,approverUserId:U.officer,decision:'approved'}))
  await k.as(U.vp)(exec => approveInstrumentVersion(exec, k.deps, { organizationId: ORG, actorUserId: U.vp,
    kind: 'policy', key, versionId: version.versionId, approval: 'kernel' }, audit(exec)))
  return version
}
const assign = async () => {
  await k.as(U.officer)(exec => assignCase(exec, k.deps, { organizationId: ORG, issuerUserId: U.officer,
    caseId, assigneeUserId: U.president, permissions: ['read', 'read_internal'], effectiveAt: minutesAgo() }))
}

beforeAll(async () => {
  db = await freshDb({ canonicalAudit: true }); k = kit(db)
  await k.asAdmin(async () => {
    await db.exec(`CREATE TABLE organizations(id uuid PRIMARY KEY); INSERT INTO organizations VALUES('${ORG}');`)
    await db.exec(readFileSync(new URL('../../../db/migrations-platform/0093_governance_instrument_versions.sql', import.meta.url), 'utf8'))
    await db.exec(readFileSync(new URL('../../../db/migrations-platform/0129_governed_tenant_exit.sql', import.meta.url), 'utf8'))
    for (const table of ['ue_governance_instrument_versions', 'ue_tenant_exit_programmes', 'ue_tenant_exit_export_parts']) {
      await db.exec(`SELECT ue_create_direct_org_rls_policy('${table}'); GRANT SELECT,INSERT,UPDATE ON ${table} TO union_eyes_runtime`)
    }
    // Existing CR25 closed-reader column prerequisites, mirrored only in this
    // disposable fixture. The portability compiler grants no table/column access.
    await db.exec(`ALTER TABLE ue_governance_instrument_versions OWNER TO ue_v2_owner;
      GRANT SELECT(id,organization_id,instrument_kind,instrument_key,version,content,content_sha256,authored_by,approved_by,approved_at,approval_request_id)
        ON ue_governance_instrument_versions TO nzila_auth_org_authority_reader;
      GRANT SELECT(id,organization_id,subject_type,subject_id,status,named_approver_ids,proposed_by,subject_author_id)
        ON ue_authority_approval_requests TO nzila_auth_org_authority_reader;`)
    await db.exec(compileExitPortabilityPrivacySql())
    await installPrivateGovernanceFixture(db)
    await installOfficeStandingFixture(db)
    await db.exec('ALTER TABLE ue_tenant_exit_programmes OWNER TO ue_v2_owner');await db.exec(compileTenantExitAuthoritySql())
    await db.exec('CREATE TABLE fixture_institution_records(id uuid PRIMARY KEY,organization_id uuid NOT NULL,title text NOT NULL,metadata jsonb NOT NULL,secret_token text); ALTER TABLE fixture_institution_records OWNER TO ue_v2_owner; ALTER TABLE fixture_institution_records ENABLE ROW LEVEL SECURITY; ALTER TABLE fixture_institution_records FORCE ROW LEVEL SECURITY; GRANT SELECT,INSERT,UPDATE,DELETE ON fixture_institution_records TO union_eyes_runtime; CREATE POLICY fixture_record_org ON fixture_institution_records TO union_eyes_runtime USING(organization_id=current_setting(\'app.current_org_id\')::uuid) WITH CHECK(organization_id=current_setting(\'app.current_org_id\')::uuid)');
    await db.exec(`CREATE FUNCTION public.ue_case_domain_row_current(row_xmin xid) RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $current$${CASE_DOMAIN_ROW_CURRENT_BODY}$current$;ALTER FUNCTION public.ue_case_domain_row_current(xid) OWNER TO ue_v2_owner;REVOKE ALL ON FUNCTION public.ue_case_domain_row_current(xid) FROM PUBLIC;GRANT EXECUTE ON FUNCTION public.ue_case_domain_row_current(xid) TO union_eyes_runtime;`)
    await db.exec(compileExitLifecycleSql())
    await db.exec(`CREATE TABLE fixture_institution_children(id uuid PRIMARY KEY,root_id uuid NOT NULL REFERENCES fixture_institution_records(id),title text NOT NULL);
      CREATE TABLE fixture_institution_grandchildren(id uuid PRIMARY KEY,child_id uuid NOT NULL REFERENCES fixture_institution_children(id),title text NOT NULL);
      CREATE TABLE fixture_institution_tuple(organization_id uuid,root_id uuid NOT NULL REFERENCES fixture_institution_records(id),member_key text NOT NULL,title text NOT NULL,PRIMARY KEY(root_id,member_key));
      CREATE TABLE fixture_nullable_root(id uuid PRIMARY KEY,organization_id uuid);
      CREATE TABLE fixture_nullable_child(id uuid PRIMARY KEY,parent_id uuid NOT NULL REFERENCES fixture_nullable_root(id),title text);
      ALTER TABLE fixture_nullable_root OWNER TO ue_v2_owner;ALTER TABLE fixture_nullable_child OWNER TO ue_v2_owner;
      ALTER TABLE fixture_nullable_root ENABLE ROW LEVEL SECURITY;ALTER TABLE fixture_nullable_root FORCE ROW LEVEL SECURITY;
      ALTER TABLE fixture_nullable_child ENABLE ROW LEVEL SECURITY;ALTER TABLE fixture_nullable_child FORCE ROW LEVEL SECURITY;
      ALTER TABLE fixture_institution_children OWNER TO ue_v2_owner;ALTER TABLE fixture_institution_grandchildren OWNER TO ue_v2_owner;ALTER TABLE fixture_institution_tuple OWNER TO ue_v2_owner;
      ALTER TABLE fixture_institution_children ENABLE ROW LEVEL SECURITY;ALTER TABLE fixture_institution_children FORCE ROW LEVEL SECURITY;
      ALTER TABLE fixture_institution_grandchildren ENABLE ROW LEVEL SECURITY;ALTER TABLE fixture_institution_grandchildren FORCE ROW LEVEL SECURITY;
      ALTER TABLE fixture_institution_tuple ENABLE ROW LEVEL SECURITY;ALTER TABLE fixture_institution_tuple FORCE ROW LEVEL SECURITY;`)
    const relations=exitSourceRelationsForTables([
     {name:'fixture_nullable_root',columns:[{name:'id',type:'uuid',notNull:true},{name:'organization_id',type:'uuid',notNull:false}]},
     {name:'fixture_nullable_child',columns:[{name:'id',type:'uuid',notNull:true},{name:'parent_id',type:'uuid',notNull:true},{name:'title',type:'text',notNull:false}],foreignKeys:[{column:'parent_id',table:'fixture_nullable_root',referencedColumn:'id'}]},
     {name:'fixture_institution_records',columns:[{name:'id',type:'uuid',notNull:true},{name:'organization_id',type:'uuid',notNull:true},{name:'title',type:'text',notNull:true},{name:'metadata',type:'jsonb',notNull:true},{name:'secret_token',type:'text',notNull:false}]},
     {name:'fixture_institution_children',columns:[{name:'id',type:'uuid',notNull:true},{name:'root_id',type:'uuid',notNull:true},{name:'title',type:'text',notNull:true}],foreignKeys:[{column:'root_id',table:'fixture_institution_records',referencedColumn:'id'}]},
     {name:'fixture_institution_grandchildren',columns:[{name:'id',type:'uuid',notNull:true},{name:'child_id',type:'uuid',notNull:true},{name:'title',type:'text',notNull:true}],foreignKeys:[{column:'child_id',table:'fixture_institution_children',referencedColumn:'id'}]},
     {name:'fixture_institution_tuple',columns:[{name:'organization_id',type:'uuid',notNull:false},{name:'root_id',type:'uuid',notNull:true},{name:'member_key',type:'text',notNull:true},{name:'title',type:'text',notNull:true}],foreignKeys:[{column:'root_id',table:'fixture_institution_records',referencedColumn:'id'}]},
    ])
    expect((await db.query<{rolname:string;rolinherit:boolean;memberships:string[];members:string[]}>("SELECT r.rolname,r.rolinherit,ARRAY(SELECT p.rolname::text FROM pg_auth_members e JOIN pg_roles p ON p.oid=e.roleid WHERE e.member=r.oid ORDER BY 1) memberships,ARRAY(SELECT p.rolname::text FROM pg_auth_members e JOIN pg_roles p ON p.oid=e.member WHERE e.roleid=r.oid ORDER BY 1) members FROM pg_roles r WHERE rolname='nzila_auth_exit_catalogue_reader'")).rows).toEqual([{rolname:'nzila_auth_exit_catalogue_reader',rolinherit:false,memberships:[],members:['ue_v2_owner']}])
    await db.exec(compileExitCatalogueReaderSql(relations));await db.exec(compileExitCatalogueCensusSql());await db.exec(compileExitSourceFreezeSql(relations,{includeAuthMetadata:false}))
    await db.query('INSERT INTO fixture_nullable_root VALUES($1,NULL)',[nullRootId]);await db.query('INSERT INTO fixture_nullable_child VALUES($1,$2,$3)',[nullChildId,nullRootId,'Existing global child'])
    for(let index=0;index<3;index++)await db.query('INSERT INTO fixture_institution_records VALUES($1,$2,$3,$4,$5)',[index===0?institutionRootId:randomUUID(),ORG,'Synthetic row '+index,JSON.stringify({public:{title:'Allowed'},restricted:{details:'never exported'}}),'never-export-secret'])
    await db.query('INSERT INTO fixture_institution_records VALUES($1,$2,$3,$4,$5)',[foreignRootId,'22222222-2222-4222-8222-222222222222','Other organization',JSON.stringify({public:{title:'Other'}}),'other-secret'])
    await db.query('INSERT INTO fixture_institution_children VALUES($1,$2,$3),($4,$5,$6)',[institutionChildId,institutionRootId,'Institution child',foreignChildId,foreignRootId,'Foreign child never portable'])
    await db.query('INSERT INTO fixture_institution_grandchildren VALUES($1,$2,$3),($4,$5,$6)',[randomUUID(),institutionChildId,'Institution grandchild',randomUUID(),foreignChildId,'Foreign grandchild never portable'])
    for(const memberKey of ['prefix','prefix.10','prefix.2','é'])await db.query('INSERT INTO fixture_institution_tuple VALUES($1,$2,$3,$4)',[ORG,institutionRootId,memberKey,'Tuple '+memberKey])
    await db.query('INSERT INTO fixture_institution_tuple VALUES($1,$2,$3,$4),(NULL,$2,$5,$6)',['22222222-2222-4222-8222-222222222222',foreignRootId,'foreign','Foreign tuple never portable','shared','Shared null organization never portable'])
    expect(exitPortabilityPrivacyViolations((await db.query<Record<string, unknown>>(EXIT_PORTABILITY_PRIVACY_CATALOG_QUERY)).rows)).toEqual([])
    for(const id of [caseId,...moreCases]) await db.query(`INSERT INTO claims(claim_id,organization_id,member_id,description,metadata)
      VALUES($1,$2,$3,$4,'{"private":"never-portable-metadata"}')`, [id, ORG, U.member, description])
  })
  await k.adoptDefaultRules(ORG, (domain, operation) => (domain === 'supervisory' && operation === 'issue') ||
    (domain === 'case_assignment' && ['issue', 'revoke'].includes(operation)))
  await k.grantMandate('supervisory', U.officer, ['read', 'assign'], { scope: { resourceIds: [caseId,...moreCases] } })
  await assign()
  for(const id of moreCases)await k.as(U.officer)(exec=>assignCase(exec,k.deps,{organizationId:ORG,issuerUserId:U.officer,caseId:id,assigneeUserId:U.president,permissions:['read','read_internal'],effectiveAt:minutesAgo()}))
  const programme = await k.as(U.president)(exec => proposeTenantExit(asRlsTx(exec), actor, { operationId: randomUUID(),
    reason: 'Synthetic institutionally approved bounded portability preparation', effectiveAt: new Date().toISOString(), namedApproverIds: [U.vp, U.treasurer] }))
  programmeId = programme.programme.id
  for (const user of [U.vp, U.treasurer]) await k.as(user)(exec => recordApprovalDecision(exec, k.deps, {
    organizationId: ORG, approvalRequestId: programme.programme.approval_request_id, approverUserId: user, decision: 'approved' }))
  await k.as(U.president)(exec => authorizeTenantExit(asRlsTx(exec), actor, programmeId))
  await adopt('fixture.public-policy',{synthetic:'ordinary public normative rule'})
  const inventory = { schema: 'ue.information-inventory.v1', organizationId: ORG, basis: 'Synthetic institutional continuity inventory',
    controllerReference: 'fixture-controller', classes: DATA_CLASSES.map(entry => ({ dataClass: entry.id,
      purposes: ['Institutional continuity'], retentionBasis: 'Synthetic evidence; no disposal or provider verification',
      copies: [{ copyId: randomUUID(), systemId: 'synthetic-primary', locatorReference: 'fixture:' + entry.id,
        kind: 'primary', classification: 'restricted', custody: 'institution', obligationReference: 'fixture:retention',
        evidenceReference: 'fixture:inventory', evidenceSha256: 'a'.repeat(64) }] })) }
  const adoptedInventory = await adopt(INFORMATION_INVENTORY_KEY, inventory)
  const catalogue=await k.as(U.president)(exec=>readInstitutionCatalogue(exec))
  const now=Date.now()
  const institutionPlan:InstitutionClassification={documents:[],schema:'ue.exit-institution-classification.v1',state:'active',organizationId:ORG,programmeId,capturePrincipalId:U.president,purpose:'institutional_successor',recipientId:'synthetic-recipient',destinationId:'synthetic-destination',transferOperationId:randomUUID(),recipientEncryption:{algorithm:'RSA-OAEP-256',sha256:'a'.repeat(64)},informationInventory:{versionId:adoptedInventory.versionId,contentSha256:adoptedInventory.contentSha256},catalogueSha256:catalogue.catalogueSha256,validFrom:now-1000,expiresAt:now+3600000,relations:catalogue.relations.map(relation=>({relation:relation.relation,dataClass:relation.relation.startsWith('fixture_institution_')?'case_file':RETENTION_SOURCE_CLASSES[relation.relation]??'governance_shared',shapeSha256:relation.shapeSha256,disposition:relation.relation.startsWith('fixture_institution_')?'portable':'retained',authorityReference:'Synthetic adopted institution-specific disclosure and retention authority',organizationColumn:relation.relation.startsWith('fixture_institution_')?'organization_id':null,keyColumn:relation.relation.startsWith('fixture_institution_')&&relation.columns.filter(c=>c.primary).length===1?relation.columns.find(c=>c.primary)!.name:null,...(relation.relation.startsWith('fixture_institution_')?{keyColumns:relation.columns.filter(c=>c.primary).map(c=>c.name),ownershipPath:[...(relation.ownershipPath??[])]}:{}),columns:relation.columns.map(column=>relation.relation.startsWith('fixture_institution_')&&['title','id','member_key'].includes(column.name)?{column:column.name,handling:'scalar'}:column.name==='metadata'&&relation.relation==='fixture_institution_records'?{column:column.name,handling:'json_leaves',paths:[['public','title']]}:{column:column.name,handling:'withhold'})})),sourceInstrument:'Synthetic critical independent institution catalogue classification'}
  await adopt(EXIT_PORTABILITY_PREFIX+programmeId,institutionPlan)
}, 60_000)
afterAll(async () => db?.close())

const secret='fixture-institution-export-key-0123456789abcdef'
const capture=()=>k.as(U.president)(exec=>captureInstitutionBatch(asRlsTx(exec),actor,programmeId,{secret,maxParts:1,partMaxRows:1}))
it('rolls back the adopted export entrypoint checkpoint, freeze and parts when its mandatory audit fails',async()=>{
 await k.asAdmin(()=>db.exec(`CREATE FUNCTION public.fixture_exit_capture_audit_refusal() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $fixture$ BEGIN IF NEW.action='tenant_exit.capture_checkpoint' THEN RAISE EXCEPTION 'OPS07_FIXTURE_AUDIT_UNAVAILABLE';END IF;RETURN NEW;END;$fixture$;
 CREATE TRIGGER fixture_exit_capture_audit_refusal BEFORE INSERT ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.fixture_exit_capture_audit_refusal();`))
 try{
  await expect(k.as(U.president)(exec=>exportTenantExit(asRlsTx(exec),actor,programmeId,{secret,maxParts:1,partMaxRows:1}))).rejects.toThrow('OPS07_FIXTURE_AUDIT_UNAVAILABLE')
  await k.asAdmin(async()=>{
   expect((await db.query('SELECT 1 FROM ue_tenant_exit_export_parts WHERE programme_id=$1',[programmeId])).rows).toEqual([])
   expect((await db.query('SELECT 1 FROM ue_tenant_exit_source_freezes WHERE programme_id=$1',[programmeId])).rows).toEqual([])
   expect((await db.query('SELECT 1 FROM ue_tenant_exit_lifecycle_events WHERE programme_id=$1',[programmeId])).rows).toEqual([])
  })
  expect(await k.as(U.president)(exec=>readTenantExit(asRlsTx(exec),actor,programmeId))).toMatchObject({phase:'authorized',exported_at:null})
 }finally{await k.asAdmin(()=>db.exec('DROP TRIGGER fixture_exit_capture_audit_refusal ON public.audit_logs;DROP FUNCTION public.fixture_exit_capture_audit_refusal();'))}
},60000)
it('uses the admitted programme export entrypoint and independent census for one resumable encrypted checkpoint',async()=>{
 const readAttachment=vi.fn(async()=>Buffer.from('Unadmitted blob reader must never run'))
 expect(await k.as(U.president)(exec=>exportTenantExit(asRlsTx(exec),actor,programmeId,{secret,maxParts:1,partMaxRows:1,readAttachment}))).toMatchObject({phase:'authorized',exported_at:null})
 expect(readAttachment).not.toHaveBeenCalled()
 const parts=(await k.asAdmin(()=>db.query<{ciphertext:Uint8Array}>('SELECT ciphertext FROM ue_tenant_exit_export_parts'))).rows
 expect(parts).toHaveLength(1);expect(Buffer.from(parts[0].ciphertext as Uint8Array).toString()).not.toContain('never-export-secret')
},60000)
it('freezes only the classified organization source across checkpoints and preserves the other organization',async()=>{
 await expect(k.as(U.president)(exec=>exec.query('UPDATE fixture_institution_records SET title=$1 WHERE organization_id=$2',['Changed',ORG]))).rejects.toThrow('EXIT_INSTITUTION_SOURCE_FROZEN')
 await k.asAdmin(()=>db.query('UPDATE fixture_institution_records SET title=$1 WHERE organization_id=$2',['Other remains writable','22222222-2222-4222-8222-222222222222']))
 await expect(k.asAdmin(()=>db.query('UPDATE fixture_institution_children SET title=$1 WHERE id=$2',['Changed child',institutionChildId]))).rejects.toThrow('EXIT_INSTITUTION_SOURCE_FROZEN')
 await expect(k.asAdmin(()=>db.query('UPDATE fixture_institution_children SET root_id=$1 WHERE id=$2',[foreignRootId,institutionChildId]))).rejects.toThrow('EXIT_INSTITUTION_SOURCE_FROZEN')
 await expect(k.asAdmin(()=>db.query('UPDATE fixture_institution_records SET organization_id=$1 WHERE id=$2',['22222222-2222-4222-8222-222222222222',institutionRootId]))).rejects.toThrow('EXIT_INSTITUTION_SOURCE_FROZEN')
 await k.asAdmin(()=>db.query('UPDATE fixture_institution_children SET title=$1 WHERE id=$2',['Foreign remains writable',foreignChildId]))
 expect(await capture()).toMatchObject({partsPersisted:2,finished:false})
},60000)
it('independently counts the adopted scope and refuses wrong classification or physical shape',async()=>{
 const version=(await k.as(U.president)(exec=>exec.query<{id:string;content_sha256:string}>("SELECT id::text,content_sha256 FROM ue_governance_instrument_versions WHERE instrument_key=$1 AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1",[EXIT_PORTABILITY_PREFIX+programmeId]))).rows[0]
 const count=()=>k.as(U.president)(exec=>exec.query<{census:{count:number;capped:boolean;coverage:string}}>('SELECT public.ue_exit_catalogue_census($1,$2,$3,$4,$5) census',[ORG,programmeId,version.id,version.content_sha256,'fixture_institution_records']))
 expect((await count()).rows[0].census).toMatchObject({count:3,capped:false,coverage:'authoritative_direct_organization'})
 await expect(k.as(U.president)(exec=>exec.query('SELECT public.ue_exit_catalogue_census($1,$2,$3,$4,$5)',[ORG,programmeId,randomUUID(),version.content_sha256,'fixture_institution_records']))).rejects.toThrow('EXIT_CATALOGUE_ADOPTED_CLASSIFICATION_REQUIRED')
 await k.asAdmin(()=>db.exec('ALTER TABLE fixture_institution_records ADD COLUMN unexpected_private text'))
 await expect(count()).rejects.toThrow('EXIT_CATALOGUE_SHAPE_CHANGED')
 await k.asAdmin(()=>db.exec('ALTER TABLE fixture_institution_records DROP COLUMN unexpected_private'))
 await k.asAdmin(()=>db.exec('ALTER TABLE fixture_institution_children DROP CONSTRAINT fixture_institution_children_root_id_fkey'))
 await expect(k.as(U.president)(exec=>exec.query('SELECT public.ue_exit_catalogue_census($1,$2,$3,$4,$5)',[ORG,programmeId,version.id,version.content_sha256,'fixture_institution_children']))).rejects.toThrow('EXIT_CATALOGUE_OWNERSHIP_FK_CHANGED')
 await k.asAdmin(()=>db.exec('ALTER TABLE fixture_institution_children ADD CONSTRAINT fixture_institution_children_root_id_fkey FOREIGN KEY(root_id) REFERENCES fixture_institution_records(id)'))
},60000)
it('exports the complete adopted organization scope into sealed parts with an exact ordered digest and retained or foreign data withheld',async()=>{
 const checkpoint=()=>k.as(U.president)(exec=>exportTenantExit(asRlsTx(exec),actor,programmeId,{secret,maxParts:1,partMaxRows:1}))
 let progress=await checkpoint()
 for(let page=0;progress.phase==='authorized'&&page<20;page++)progress=await checkpoint()
 expect(progress).toMatchObject({phase:'exported',export_parts:10})
 const {openPart}=await import('../organization-export')
 const parts=(await k.asAdmin(()=>db.query('SELECT * FROM ue_tenant_exit_export_parts ORDER BY sequence'))).rows
 const plaintext=parts.map(part=>openPart(ORG,programmeId,part as never,secret).toString()).join('')
 expect(plaintext).not.toContain('never-export-secret');expect(plaintext).not.toContain('never exported');expect(plaintext).not.toContain('Other remains writable');expect(plaintext).toContain('Allowed');expect(plaintext).toContain('Institution child');expect(plaintext).toContain('Institution grandchild');expect(plaintext).not.toContain('Foreign');expect(plaintext).not.toContain('Shared null organization')
 const tuples=plaintext.trim().split('\n').map(line=>JSON.parse(line)).filter(row=>row.relation==='fixture_institution_tuple')
 expect(tuples).toHaveLength(4);expect(new Set(tuples.map(row=>row.key)).size).toBe(4);expect(tuples.map(row=>row.content.member_key).sort()).toEqual(['prefix','prefix.10','prefix.2','é'].sort())
 expect(tuples.every(row=>/^[a-f0-9]{64}$/.test(row.key)&&!row.key.includes(institutionRootId))).toBe(true)
 expect(tuples.every(row=>!Object.hasOwn(row.content,'root_id'))).toBe(true)
 const census=plaintext.trim().split('\n').map(line=>JSON.parse(line)).find(row=>row.schema==='ue.exit-institution-census.v1')
 expect(census.counts).toEqual([
  {relation:'fixture_institution_children',expected:1,captured:1},
  {relation:'fixture_institution_grandchildren',expected:1,captured:1},
  {relation:'fixture_institution_records',expected:3,captured:3},
  {relation:'fixture_institution_tuple',expected:4,captured:4},
 ])
 const retained=(await k.asAdmin(()=>db.query<{manifest:unknown;content_sha256:string}>('SELECT manifest,content_sha256 FROM ue_tenant_exit_programmes WHERE id=$1',[programmeId]))).rows[0]
 const {readOrganizationManifest,verifyOrganizationExport}=await import('../organization-export-verification')
 const binding={organizationId:ORG,programmeId,partCount:10},manifest=readOrganizationManifest(retained.manifest,binding)
 expect(manifest).not.toBeNull()
 expect(verifyOrganizationExport(binding,manifest,parts as never,retained.content_sha256,secret)).toMatchObject({parts:10,partsVerified:10,manifestBound:true,manifestMatchesParts:true,contentBound:true})
 expect(manifest).toMatchObject({organizationComplete:false})
 expect(census).toMatchObject({nullOrganizationPopulation:'shared_retained_not_exported',externalCopiesRetained:true})
},60000)

/** Controlled same-transaction ownership interleaving exercises the real guard;
 * it is not native multi-connection or lock-wait evidence. */
it('retries changed or missing ownership and stale snapshot isolation while preserving existing unowned rows',async()=>{
 await expect(k.asAdmin(()=>db.transaction(async tx=>{
  await tx.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
  await tx.query('UPDATE fixture_institution_children SET title=$1 WHERE id=$2',['Stale snapshot refused',foreignChildId])
 }))).rejects.toMatchObject({code:'40001',message:expect.stringContaining('EXIT_FREEZE_READ_COMMITTED_REQUIRED')})
 await expect(k.asAdmin(()=>db.query('INSERT INTO fixture_institution_children VALUES($1,$2,$3)',[randomUUID(),randomUUID(),'Missing parent refused before FK wait']))).rejects.toMatchObject({code:'40001',message:expect.stringContaining('EXIT_FREEZE_OWNERSHIP_PATH_UNAVAILABLE_RETRY')})
 await k.asAdmin(()=>db.query('UPDATE fixture_nullable_child SET title=$1 WHERE id=$2',['Existing NULL-owned child remains writable',nullChildId]))
 expect((await k.asAdmin(()=>db.query<{title:string}>('SELECT title FROM fixture_nullable_child WHERE id=$1',[nullChildId]))).rows[0].title).toBe('Existing NULL-owned child remains writable')
 await expect(k.asAdmin(()=>db.transaction(async tx=>{
  await tx.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
  await tx.query('UPDATE fixture_nullable_root SET organization_id=NULL WHERE id=$1',[nullRootId])
 }))).rejects.toMatchObject({code:'40001',message:expect.stringContaining('EXIT_FREEZE_READ_COMMITTED_REQUIRED')})
 // A controlled RLS hook changes an unfrozen parent's owner during the first
 // lookup, before the guard takes its captured org lock. The second lookup
 // must detect this change and roll back both writes with a retryable error.
 await k.asAdmin(()=>db.exec(`CREATE FUNCTION public.fixture_exit_move_parent() RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fixture$
 BEGIN IF current_setting('ue.fixture.exit_move',true)='armed' THEN PERFORM set_config('ue.fixture.exit_move','used',true);
  UPDATE public.fixture_institution_records SET organization_id='33333333-3333-4333-8333-333333333333'::uuid WHERE id='${foreignRootId}'::uuid;END IF;RETURN true;END;$fixture$;
 GRANT EXECUTE ON FUNCTION public.fixture_exit_move_parent() TO nzila_auth_exit_catalogue_reader;
 CREATE POLICY fixture_exit_interleave ON fixture_institution_records AS RESTRICTIVE FOR SELECT TO nzila_auth_exit_catalogue_reader USING(public.fixture_exit_move_parent());`))
 try{
  await expect(k.asAdmin(()=>db.transaction(async tx=>{
   await tx.query("SELECT set_config('ue.fixture.exit_move','armed',true)")
   await tx.query('UPDATE fixture_institution_children SET title=$1 WHERE id=$2',['Interleaved write refused',foreignChildId])
  }))).rejects.toMatchObject({code:'40001',message:expect.stringContaining('EXIT_FREEZE_OWNERSHIP_CHANGED_RETRY')})
  expect((await k.asAdmin(()=>db.query<{organization_id:string}>('SELECT organization_id::text FROM fixture_institution_records WHERE id=$1',[foreignRootId]))).rows[0].organization_id).toBe('22222222-2222-4222-8222-222222222222')
 }finally{await k.asAdmin(()=>db.exec('DROP POLICY fixture_exit_interleave ON fixture_institution_records;DROP FUNCTION public.fixture_exit_move_parent();'))}
 const oldParent=randomUUID(),newParent=randomUUID(),changingChild=randomUUID(),otherOrg='22222222-2222-4222-8222-222222222222'
 await k.asAdmin(()=>db.query('INSERT INTO fixture_nullable_root VALUES($1,$3),($2,$3)',[oldParent,newParent,otherOrg]))
 await k.asAdmin(()=>db.query('INSERT INTO fixture_nullable_child VALUES($1,$2,$3)',[changingChild,oldParent,'Exact old/new binding challenge']))
 await k.asAdmin(()=>db.exec(`CREATE FUNCTION public.fixture_exit_null_parent(target uuid) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fixture$
 BEGIN IF current_setting('ue.fixture.exit_null_move',true)='armed' AND target='${newParent}'::uuid THEN PERFORM set_config('ue.fixture.exit_null_move','seen_new',true);
 ELSIF current_setting('ue.fixture.exit_null_move',true)='seen_new' AND target='${oldParent}'::uuid THEN PERFORM set_config('ue.fixture.exit_null_move','used',true);UPDATE public.fixture_nullable_root SET organization_id=NULL WHERE id='${newParent}'::uuid;END IF;RETURN true;END;$fixture$;
 GRANT EXECUTE ON FUNCTION public.fixture_exit_null_parent(uuid) TO nzila_auth_exit_catalogue_reader;
 CREATE POLICY fixture_exit_null_interleave ON fixture_nullable_root AS RESTRICTIVE FOR SELECT TO nzila_auth_exit_catalogue_reader USING(public.fixture_exit_null_parent(id));`))
 try{
  await expect(k.asAdmin(()=>db.transaction(async tx=>{
   await tx.query("SELECT set_config('ue.fixture.exit_null_move','armed',true)")
   await tx.query('UPDATE fixture_nullable_child SET parent_id=$1 WHERE id=$2',[newParent,changingChild])
  }))).rejects.toMatchObject({code:'40001',message:expect.stringContaining('EXIT_FREEZE_OWNERSHIP_CHANGED_RETRY')})
  expect((await k.asAdmin(()=>db.query<{organization_id:string}>('SELECT organization_id::text FROM fixture_nullable_root WHERE id=$1',[newParent]))).rows[0].organization_id).toBe(otherOrg)
 }finally{await k.asAdmin(()=>db.exec('DROP POLICY fixture_exit_null_interleave ON fixture_nullable_root;DROP FUNCTION public.fixture_exit_null_parent(uuid);'))}
},60000)
it('replaces only a cancelled fence through a newly approved programme and retains its prior evidence',async()=>{
 const oldProgrammeId=programmeId
 const history=(await k.as(U.president)(exec=>exec.query<{content:InstitutionClassification}>("SELECT content FROM ue_governance_instrument_versions WHERE instrument_key=$1 AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1",[EXIT_PORTABILITY_PREFIX+oldProgrammeId]))).rows[0].content
 const retained=async()=>k.asAdmin(()=>db.query<{parts:number;events:number;phase:string}>('SELECT(SELECT count(*)::int FROM ue_tenant_exit_export_parts WHERE programme_id=$1) parts,(SELECT count(*)::int FROM ue_tenant_exit_lifecycle_events WHERE programme_id=$1) events,phase FROM ue_tenant_exit_programmes WHERE id=$1',[oldProgrammeId]))
 const before=(await retained()).rows[0]
 await k.as(U.president)(exec=>cancelTenantExit(asRlsTx(exec),actor,oldProgrammeId,{reason:'Synthetic cancellation before a separately approved replacement programme'}))
 const replacement=await k.as(U.president)(exec=>proposeTenantExit(asRlsTx(exec),actor,{operationId:randomUUID(),reason:'Synthetic new institutional programme after verified cancellation',effectiveAt:new Date().toISOString(),namedApproverIds:[U.vp,U.treasurer]}))
 programmeId=replacement.programme.id
 for(const user of [U.vp,U.treasurer])await k.as(user)(exec=>recordApprovalDecision(exec,k.deps,{organizationId:ORG,approvalRequestId:replacement.programme.approval_request_id,approverUserId:user,decision:'approved'}))
 await k.as(U.president)(exec=>authorizeTenantExit(asRlsTx(exec),actor,programmeId))
 const now=Date.now(),plan={...history,programmeId,transferOperationId:randomUUID(),validFrom:now-1000,expiresAt:now+3600000}
 const adopted=await adopt(EXIT_PORTABILITY_PREFIX+programmeId,plan)
 expect(await capture()).toMatchObject({partsPersisted:1,finished:false})
 expect((await retained()).rows[0]).toEqual({...before,phase:'cancelled'})
 const fence=async()=>k.asAdmin(()=>db.query<{programme_id:string;classification_id:string;classification_sha256:string}>('SELECT programme_id::text,classification_id::text,classification_sha256 FROM ue_tenant_exit_source_freezes WHERE organization_id=$1',[ORG]))
 expect((await fence()).rows[0]).toMatchObject({programme_id:programmeId,classification_id:adopted.versionId})
 await adopt(EXIT_PORTABILITY_PREFIX+programmeId,{...plan,expiresAt:now+3500000,sourceInstrument:'Synthetic different independently adopted classification while active fence remains'})
 await expect(capture()).rejects.toThrow('EXIT_FREEZE_CONFLICT')
 expect((await fence()).rows[0]).toMatchObject({programme_id:programmeId,classification_id:adopted.versionId})
 expect((await retained()).rows[0]).toEqual({...before,phase:'cancelled'})
},60000)
