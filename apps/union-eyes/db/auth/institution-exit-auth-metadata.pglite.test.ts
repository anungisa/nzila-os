/** Focused compiled-SQL check. Authority verdicts are controlled test inputs;
 * this does not qualify the real critical quorum, native login, deployment or
 * full capture/source-freeze composition (covered by the institution suite).
 */
import {PGlite} from '@electric-sql/pglite'
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest'
import {compileSyntheticAuthFixtureSql} from '../../scripts/bootstrap-v2/auth-fixture'
import {
 compileExitAuthMetadataSql,EXIT_AUTH_METADATA_SOURCES,EXIT_AUTH_METADATA_EXPECTED_ACLS,EXIT_AUTH_METADATA_EXPECTED_POLICIES,
 INSTITUTION_EXIT_AUTH_METADATA_RELATION_CATALOG_QUERY,institutionExitAuthMetadataRelationViolations,
} from './institution-exit-auth-metadata'

const ORG='11111111-1111-4111-8111-111111111111',FOREIGN='22222222-2222-4222-8222-222222222222'
const PROGRAMME='33333333-3333-4333-8333-333333333333',CLASSIFICATION='44444444-4444-4444-8444-444444444444'
const DIGEST='a'.repeat(64),READER='nzila_auth_exit_catalogue_reader'
let db:PGlite,basePlan:Record<string,unknown>
const clonePlan=()=>JSON.parse(JSON.stringify(basePlan)) as {relations:{relation:string;columns:{column:string;handling:string}[];shapeSha256:string}[]}&Record<string,unknown>

async function replacePlan(plan:unknown){await db.query('UPDATE public.ue_governance_instrument_versions SET content=$1::jsonb',[JSON.stringify(plan)])}
async function runtime<T>(work:()=>Promise<T>,settings:Record<string,string>={}){
 await db.exec('BEGIN')
 try{
  await db.exec('SET LOCAL ROLE union_eyes_runtime')
  for(const [key,value] of Object.entries({'app.current_org_id':ORG,'app.current_user_id':'exit-actor','test.exit_admin':'true','test.exit_authority':'true','test.exit_classification':'true',...settings}))await db.query('SELECT set_config($1,$2,true)',[key,value])
  return await work()
 }finally{await db.exec('ROLLBACK')}
}
async function page(relation='user_management.organization_users',pageSize=10,after:string|null=null,organization=ORG,classification=CLASSIFICATION,digest=DIGEST){
 return (await db.query<{page:{rows:{key:string;content:Record<string,unknown>}[];totalRows:number;capped:boolean;coverage:string}}>(
  'SELECT public.ue_exit_auth_metadata_page($1,$2,$3,$4,$5,$6,$7) page',[organization,PROGRAMME,classification,digest,relation,after,pageSize],
 )).rows[0].page
}

beforeAll(async()=>{
 db=new PGlite()
 await db.exec(compileSyntheticAuthFixtureSql())
 await db.exec(`CREATE ROLE union_eyes_runtime NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
 CREATE ROLE union_eyes_system NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
 CREATE ROLE ue_v2_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
 CREATE ROLE ${READER} NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
 GRANT ${READER} TO ue_v2_owner;
 CREATE TABLE public.ue_governance_instrument_versions(id uuid PRIMARY KEY,organization_id uuid,instrument_kind text,instrument_key text,version integer,content jsonb,content_sha256 text,approved_at timestamptz);
 ALTER TABLE public.ue_governance_instrument_versions ENABLE ROW LEVEL SECURITY;ALTER TABLE public.ue_governance_instrument_versions FORCE ROW LEVEL SECURITY;
 GRANT SELECT(id,organization_id,instrument_kind,instrument_key,version,content,content_sha256,approved_at) ON public.ue_governance_instrument_versions TO ${READER};
 CREATE POLICY fixture_classification ON public.ue_governance_instrument_versions FOR SELECT TO ${READER} USING(organization_id::text=NULLIF(current_setting('ue.exit_catalogue_org',true),'') AND instrument_key=NULLIF(current_setting('ue.exit_catalogue_key',true),''));
 CREATE FUNCTION user_management.auth_business_org_authorized(row_org uuid,roles text[]) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('test.exit_admin',true)='true'$$;
 CREATE FUNCTION public.ue_tenant_exit_current_authority(row_org uuid,programme uuid,reviewer text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('test.exit_authority',true)='true'$$;
 CREATE FUNCTION public.ue_exit_classification_current(row_org uuid,classification uuid,reviewer text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('test.exit_classification',true)='true'$$;`)
 for(const source of EXIT_AUTH_METADATA_SOURCES)await db.exec(`ALTER TABLE ${source.relation} ENABLE ROW LEVEL SECURITY;ALTER TABLE ${source.relation} FORCE ROW LEVEL SECURITY`)
 await db.exec(compileExitAuthMetadataSql())
 await db.query(`INSERT INTO user_management.organization_users(organization_user_id,organization_id,user_id,role,permissions) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',$1,'first','admin','{"password":"SYNTHETIC_WITHHELD"}'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',$1,'second','member','[]'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',$2,'foreign','member','[]')`,[ORG,FOREIGN])
 await db.query(`INSERT INTO user_management.org_auth_policies(organization_id,allowed_email_domains,mfa_required_for_roles) VALUES($1,'["synthetic.invalid"]','["admin"]'),($2,'[]','[]')`,[ORG,FOREIGN])
 const rules=[]
 for(const source of EXIT_AUTH_METADATA_SOURCES){
  const physical=(await db.query<{shape:string}>(`SELECT encode(sha256(convert_to(jsonb_build_array(c.relkind::text,jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'nullable',NOT a.attnotnull,'primary',EXISTS(SELECT FROM pg_index i WHERE i.indrelid=c.oid AND i.indisprimary AND a.attnum=ANY(i.indkey))) ORDER BY a.attnum))::text,'UTF8')),'hex') shape FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped WHERE c.oid=$1::regclass GROUP BY c.relkind`,[source.relation])).rows[0]
  rules.push({relation:source.relation,shapeSha256:physical.shape,disposition:'portable',organizationColumn:'organization_id',keyColumn:source.keyColumn,ownershipPath:[],columns:[...source.columns.map(column=>({column,handling:'scalar'})),...source.withheldColumns.map(column=>({column,handling:'withhold'}))]})
 }
 basePlan={schema:'ue.exit-institution-classification.v1',state:'active',organizationId:ORG,programmeId:PROGRAMME,capturePrincipalId:'exit-actor',validFrom:Date.now()-60000,expiresAt:Date.now()+3600000,relations:rules}
 await db.query(`INSERT INTO public.ue_governance_instrument_versions VALUES($1,$2,'policy',$3,1,$4::jsonb,$5,clock_timestamp())`,[CLASSIFICATION,ORG,'exit-portability.'+PROGRAMME,JSON.stringify(basePlan),DIGEST])
},30000)
beforeEach(async()=>{await replacePlan(clonePlan())})
afterAll(async()=>{await db?.close()})

describe('closed compiled auth metadata reader',()=>{
 it('returns only exact-org safe metadata and never arbitrary JSON siblings',async()=>{
  const membership=await runtime(()=>page())
  expect(membership.totalRows).toBe(2)
  expect(membership.rows.map(row=>row.content.user_id)).toEqual(['first','second'])
  expect(membership.rows.every(row=>row.content.organization_id===ORG&&!Object.hasOwn(row.content,'permissions'))).toBe(true)
  expect(JSON.stringify(membership)).not.toContain('SYNTHETIC_WITHHELD')
  const policy=await runtime(()=>page('user_management.org_auth_policies'))
  expect(policy.totalRows).toBe(1)
  expect(policy.rows[0].content.password_reset_allowed).toBe(true)
  expect(Object.hasOwn(policy.rows[0].content,'allowed_email_domains')).toBe(false)
  expect(Object.hasOwn(policy.rows[0].content,'mfa_required_for_roles')).toBe(false)
 })
 it('counts authoritatively and resumes the exact UUID key cursor',async()=>{
  const census=await runtime(()=>page('user_management.organization_users',0))
  expect(census).toEqual({rows:[],totalRows:2,capped:false,coverage:'authoritative_direct_organization'})
  const first=await runtime(()=>page('user_management.organization_users',1))
  const second=await runtime(()=>page('user_management.organization_users',1,first.rows[0].key))
  expect(second.rows[0].content.user_id).toBe('second')
  await expect(runtime(()=>page('user_management.organization_users',1,'not-a-cursor'))).rejects.toThrow('EXIT_AUTH_METADATA_CURSOR_INVALID')
 })
 it.each(['test.exit_admin','test.exit_authority','test.exit_classification'])('refuses a revoked current authority facet %s',async key=>{
  await expect(runtime(()=>page(),{[key]:'false'})).rejects.toThrow(/EXIT_AUTH_METADATA_.*AUTHORITY_REQUIRED|EXIT_AUTH_METADATA_ADOPTED_CLASSIFICATION_REQUIRED/)
 })
 it('refuses a different organization, actor, classification or digest',async()=>{
  await expect(runtime(()=>page('user_management.organization_users',1,null,FOREIGN))).rejects.toThrow('EXIT_AUTH_METADATA_CURRENT_AUTHORITY_REQUIRED')
  await expect(runtime(()=>page(),{'app.current_user_id':'other-actor'})).rejects.toThrow('EXIT_AUTH_METADATA_ADOPTED_CLASSIFICATION_REQUIRED')
  await expect(runtime(()=>page('user_management.organization_users',1,null,ORG,PROGRAMME))).rejects.toThrow('EXIT_AUTH_METADATA_ADOPTED_CLASSIFICATION_REQUIRED')
  await expect(runtime(()=>page('user_management.organization_users',1,null,ORG,CLASSIFICATION,'b'.repeat(64)))).rejects.toThrow('EXIT_AUTH_METADATA_ADOPTED_CLASSIFICATION_REQUIRED')
 })
 it.each(['user_management.users','user_management.user_sessions','user_management.invites','user_management.organization_auth_policies','public.organization_users'])(
  'refuses relation %s before reading credentials or another schema',async relation=>{
   await expect(runtime(()=>page(relation))).rejects.toThrow('EXIT_AUTH_METADATA_CURRENT_AUTHORITY_REQUIRED')
  },
 )
 it('refuses a classification that exposes arbitrary JSON or unknown fields',async()=>{
  const plan=clonePlan(),membership=plan.relations.find(rule=>rule.relation==='user_management.organization_users')!
  membership.columns.find(rule=>rule.column==='permissions')!.handling='scalar'
  await replacePlan(plan)
  await expect(runtime(()=>page())).rejects.toThrow('EXIT_AUTH_METADATA_NONSECRET_SCALAR_REQUIRED')
  membership.columns.push({column:'unexpected',handling:'scalar'})
  await replacePlan(plan)
  await expect(runtime(()=>page())).rejects.toThrow('EXIT_AUTH_METADATA_SHAPE_CHANGED')
 })
 it('refuses changed physical shape or weakened RLS',async()=>{
  await db.exec('ALTER TABLE user_management.organization_users ADD COLUMN unexpected text')
  try{await expect(runtime(()=>page())).rejects.toThrow('EXIT_AUTH_METADATA_SHAPE_CHANGED')}finally{await db.exec('ALTER TABLE user_management.organization_users DROP COLUMN unexpected')}
  await db.exec('ALTER TABLE user_management.organization_users NO FORCE ROW LEVEL SECURITY')
  try{await expect(runtime(()=>page())).rejects.toThrow('EXIT_AUTH_METADATA_SHAPE_CHANGED')}finally{await db.exec('ALTER TABLE user_management.organization_users FORCE ROW LEVEL SECURITY')}
 })
 it('restores caller settings on a successful read',async()=>{
  await runtime(async()=>{
   await page()
   const settings=(await db.query<{org:string;relation:string}>(`SELECT current_setting('ue.exit_auth_metadata_org',true) org,current_setting('ue.exit_auth_metadata_relation',true) relation`)).rows[0]
   expect(settings).toEqual({org:FOREIGN,relation:'unchanged'})
  },{'ue.exit_auth_metadata_org':FOREIGN,'ue.exit_auth_metadata_relation':'unchanged'})
 })
 it('gives runtime no raw auth table grants and the closed reader no JSON or credential grants',async()=>{
  await expect(runtime(()=>db.query('SELECT user_id FROM user_management.organization_users'))).rejects.toMatchObject({code:'42501'})
  for(const statement of ['SELECT permissions FROM user_management.organization_users','SELECT password_hash FROM user_management.users','SELECT session_token FROM user_management.user_sessions']){
   await db.exec('BEGIN')
   try{await db.exec(`SET LOCAL ROLE ${READER}`);await expect(db.query(statement)).rejects.toMatchObject({code:'42501'})}finally{await db.exec('ROLLBACK')}
  }
 })
 it('exposes exact independent policy, column ACL and physical RLS facets',async()=>{
  const policies=(await db.query(`SELECT n.nspname AS schema,c.relname AS table,p.polname,p.polcmd,p.polpermissive,pg_get_expr(p.polqual,p.polrelid) AS using_expression,pg_get_expr(p.polwithcheck,p.polrelid) AS check_expression,ARRAY(SELECT pg_get_userbyid(role)::text FROM unnest(p.polroles) role ORDER BY 1) AS roles FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE p.polname='ue_exit_auth_metadata_scope' ORDER BY c.relname`)).rows
  expect(policies).toEqual([...EXIT_AUTH_METADATA_EXPECTED_POLICIES].sort((a,b)=>a.table.localeCompare(b.table)))
  const acls=(await db.query<Record<string,unknown>>(`SELECT r.rolname,n.nspname AS schema,c.relname AS table,a.attname AS column,priv.privilege_type,priv.is_grantable FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped CROSS JOIN LATERAL aclexplode(a.attacl) priv JOIN pg_roles r ON r.oid=priv.grantee WHERE n.nspname='user_management' AND r.rolname=$1`,[READER])).rows
  const sorted=(rows:Record<string,unknown>[])=>rows.map(row=>JSON.stringify(row)).sort()
  expect(sorted(acls)).toEqual(sorted(EXIT_AUTH_METADATA_EXPECTED_ACLS))
  expect(institutionExitAuthMetadataRelationViolations((await db.query<Record<string,unknown>>(INSTITUTION_EXIT_AUTH_METADATA_RELATION_CATALOG_QUERY)).rows)).toEqual([])
 })
})
