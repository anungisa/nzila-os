import { creatorAdminEdgeSql } from './closed-role-membership'
import authPolicyDeparse from './institution-exit-auth-policy-deparse.json'
import type { ExitSourceRelation } from './institution-exit-source-relations'
import { compileExitCatalogueReaderSql,compileExitCatalogueCensusSql } from './institution-exit-catalogue-reader'
import { compileExitSourceFreezeSql } from './institution-exit-source-freeze'
import { compileExitLifecycleSql } from './institution-exit-lifecycle'
import { compileInstitutionEnrollmentGuardSql } from './institution-exit-enrollment-guard'
import { compileExitClosureFinalizationSql } from './institution-exit-closure-finalization'
import { compileExitClosureExecutionSql } from './institution-exit-closure-execution'
import { compileExitClosureCapabilitySql } from './institution-exit-closure-capability'
import { compileExitDocumentMaterialSql } from './institution-exit-document-material'
import { compileExitAuthMetadataSql,EXIT_AUTH_METADATA_EXPECTED_POLICIES,EXIT_AUTH_METADATA_EXPECTED_ACLS } from './institution-exit-auth-metadata'
/** Derived only from source-owned compiler strings, never target observations.
 * Root registers these exact bodies/owners/ACLs with the shared physical-source
 * catalogue. Source relation names remain an explicit canonical-plan input.
 */
export function institutionExitSourceContract(relations:readonly ExitSourceRelation[]){
 const source=[compileExitLifecycleSql(),compileExitCatalogueReaderSql(relations),compileExitAuthMetadataSql(),compileExitCatalogueCensusSql(),compileExitDocumentMaterialSql(relations),compileExitSourceFreezeSql(relations),compileExitClosureCapabilitySql(),compileExitClosureExecutionSql(),compileExitClosureFinalizationSql(),compileInstitutionEnrollmentGuardSql()].join('\n')
 const functions=[]
 const regex=/CREATE FUNCTION public\.([a-z_]+)\(([^)]*)\) RETURNS ([a-z0-9]+) LANGUAGE plpgsql (VOLATILE )?SECURITY (DEFINER|INVOKER) SET search_path=pg_catalog AS (\$[a-z_]+\$)([\s\S]*?)\6;/g
 for(const match of source.matchAll(regex)){
  const [,name,args,returns,,security,,body]=match
  const owner=source.match(new RegExp(`ALTER FUNCTION public\\.${name}\\([^)]*\\) OWNER TO ([a-z0-9_]+);`))?.[1]
  if(!owner)throw Error('EXIT_SOURCE_FUNCTION_OWNER_MISSING:'+name)
  const callers=[owner]
  for(const grant of source.matchAll(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${name}\\([^)]*\\) TO ([^;]+);`,'g')))callers.push(...grant[1].split(',').map(s=>s.trim()))
  functions.push({name,args:args.split(',').map(a=>a.trim()).filter(Boolean).join(', '),returns,body,securityDefiner:security==='DEFINER',owner,callers:[...new Set(callers)].sort(),argnames:args.trim()?args.split(',').map(arg=>arg.trim().split(' ')[0]):null})
 }
 if(functions.length!==24)throw Error('EXIT_SOURCE_FUNCTION_FAMILY_INCOMPLETE:'+functions.length)
 return {source,functions,tables:['ue_tenant_exit_lifecycle_events','ue_tenant_exit_source_freezes','ue_tenant_exit_closure_capabilities'] as const,
  roles:['nzila_auth_exit_catalogue_reader','nzila_auth_exit_closure_executor'] as const}
}
export const INSTITUTION_EXIT_SOURCE_FUNCTION_CATALOG_QUERY=`SELECT p.proname AS name,p.prosrc AS body,pg_get_function_identity_arguments(p.oid) AS args,p.prorettype::regtype::text AS returns,
 pg_get_userbyid(p.proowner) AS owner,p.prosecdef,p.provolatile,p.proleakproof,p.proretset,p.proisstrict,p.proparallel,p.prokind,p.procost,p.prorows,p.provariadic::text,p.prosupport::text,p.pronargdefaults,
 pg_get_expr(p.proargdefaults,0) AS defaults,p.proargnames,p.proargmodes,l.lanname AS language,p.proconfig,
 ARRAY(SELECT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END::text FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.privilege_type='EXECUTE' ORDER BY 1) AS callers,
 NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.privilege_type<>'EXECUTE' OR(a.is_grantable AND a.grantee<>p.proowner)) AS no_grant_options
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname='public'
 AND p.proname IN('ue_exit_lifecycle_guard','ue_exit_lifecycle_audit','ue_exit_classification_current','ue_exit_grievance_in_scope','ue_exit_catalogue_page','ue_exit_catalogue_census','ue_exit_auth_metadata_page','ue_exit_document_material','ue_exit_begin_source_freeze','ue_exit_source_freeze_write_guard','ue_exit_prepare_closure','ue_exit_readback_closure','ue_exit_closure_capability_audit','ue_exit_closure_invocation_valid','ue_exit_revoke_member_auth','ue_exit_closure_audit_head','ue_exit_closure_append_audit','ue_exit_complete_institution_closure','ue_exit_residual_settlements','ue_exit_stage_consumption_guard','ue_exit_closure_members','ue_exit_closed_scope_write_guard','ue_exit_closed_business_scope_guard','ue_exit_recipient_enrollment_guard') ORDER BY p.proname,p.oid`
export function institutionExitSourceFunctionViolations(rows:Record<string,unknown>[],relations:readonly ExitSourceRelation[]){
 const expected=institutionExitSourceContract(relations).functions
 if(rows.length!==expected.length)return ['exact institution exit source function family required']
 for(const fn of expected){
  const matches=rows.filter(row=>row.name===fn.name),row=matches[0]
  if(matches.length!==1||row.body!==fn.body||row.args!==fn.args||row.returns!==fn.returns||row.owner!==fn.owner||row.prosecdef!==fn.securityDefiner
   ||row.provolatile!=='v'||row.proleakproof!==false||row.proretset!==false||row.proisstrict!==false||row.proparallel!=='u'||row.prokind!=='f'||Number(row.procost)!==100||Number(row.prorows)!==0
   ||row.provariadic!=='0'||row.prosupport!=='-'||row.pronargdefaults!==0||row.defaults!==null||row.language!=='plpgsql'||JSON.stringify(row.proconfig)!==JSON.stringify(['search_path=pg_catalog'])
   ||JSON.stringify(row.proargnames)!==JSON.stringify(fn.argnames)||row.proargmodes!==null||row.no_grant_options!==true||JSON.stringify(row.callers)!==JSON.stringify(fn.callers))return ['institution exit source function differs:'+fn.name]
 }
 return []
}

import { exitSourceRelationsForTables,type ExitSourceTableInput } from './institution-exit-source-relations'
import { EXIT_BUSINESS_ACCESS_SURFACES } from '../../lib/tenant-exit/access-surfaces'
export function compileInstitutionExitSourceForTables(tables:readonly ExitSourceTableInput[]){return institutionExitSourceContract(exitSourceRelationsForTables(tables)).source}
/** Canonical constructor already creates declared tables. Strip only each source-owned leading CREATE TABLE statement. */
export function compileInstitutionExitAuthorityForTables(tables:readonly ExitSourceTableInput[]){
 const relations=exitSourceRelationsForTables(tables)
 const authority=(source:string)=>source.slice(source.indexOf(';')+1)
 return [authority(compileExitLifecycleSql()),compileExitCatalogueReaderSql(relations),compileExitAuthMetadataSql(),compileExitCatalogueCensusSql(),compileExitDocumentMaterialSql(relations),authority(compileExitSourceFreezeSql(relations)),authority(compileExitClosureCapabilitySql()),compileExitClosureExecutionSql(),compileExitClosureFinalizationSql(),compileInstitutionEnrollmentGuardSql()].join('\n')
}
export function institutionExitPolicyTablesForTables(tables:readonly ExitSourceTableInput[]){
 return [...new Set([
  'public.ue_tenant_exit_lifecycle_events','public.ue_tenant_exit_source_freezes','public.ue_tenant_exit_closure_capabilities',
  'public.ue_governance_instrument_versions','public.ue_tenant_exit_programmes','public.ue_tenant_exit_export_parts','public.audit_logs',
  'public.organization_members','public.ue_authority_resource_relationships','public.ue_legal_holds','public.ue_privacy_incident_notices','public.ue_privacy_notice_deliveries','public.ue_decision_proof_obligations','public.claims',
  ...EXIT_BUSINESS_ACCESS_SURFACES.map(surface=>'public.'+surface.table),
  ...exitSourceRelationsForTables(tables).filter(r=>r.ownershipPath!==null).map(r=>r.relation),
 ])].sort()
}

export const INSTITUTION_EXIT_CLOSED_ROLES_CATALOG_QUERY=`SELECT r.rolname,r.rolsuper,r.rolbypassrls,r.rolcanlogin,r.rolinherit,r.rolcreatedb,r.rolcreaterole,r.rolreplication,
 ARRAY(SELECT parent.rolname::text FROM pg_auth_members e JOIN pg_roles parent ON parent.oid=e.roleid WHERE e.member=r.oid ORDER BY 1) AS memberships,
 ARRAY(SELECT member.rolname::text FROM pg_auth_members e JOIN pg_roles member ON member.oid=e.member WHERE e.roleid=r.oid AND NOT ${creatorAdminEdgeSql('e')} ORDER BY 1) AS members,
 has_schema_privilege(r.oid,'public','USAGE') AS public_usage,has_schema_privilege(r.oid,'user_management','USAGE') AS auth_usage,has_schema_privilege(r.oid,'public','CREATE') AS public_create,has_schema_privilege(r.oid,'public','USAGE WITH GRANT OPTION') AS public_usage_grant_option,
 has_schema_privilege(r.oid,'user_management','CREATE') AS auth_create,has_schema_privilege(r.oid,'user_management','USAGE WITH GRANT OPTION') AS auth_usage_grant_option
 FROM pg_roles r WHERE r.rolname IN('nzila_auth_exit_catalogue_reader','nzila_auth_exit_closure_executor') ORDER BY r.rolname`
export function institutionExitClosedRoleViolations(rows:Record<string,unknown>[]){
 if(rows.length!==2)return ['exact closed institution exit role family required']
 for(const name of ['nzila_auth_exit_catalogue_reader','nzila_auth_exit_closure_executor']){
  const matches=rows.filter(row=>row.rolname===name),row=matches[0]
  if(matches.length!==1||row.public_usage!==true||row.auth_usage!==true||['rolsuper','rolbypassrls','rolcanlogin','rolinherit','rolcreatedb','rolcreaterole','rolreplication','public_create','public_usage_grant_option','auth_create','auth_usage_grant_option'].some(key=>row[key]!==false)
   ||JSON.stringify(row.memberships)!=='[]'||JSON.stringify(row.members)!==JSON.stringify(['ue_v2_owner']))return ['institution exit role topology differs:'+name]
 }
 return []
}
/** Auth schemas are deliberately outside the central public policy framework.
 * Pin the six auth closure and two metadata policies independently, including exact roles and
 * permissiveness. No tenant/system role appears in these policies.
 */
export const INSTITUTION_EXIT_AUTH_POLICY_CATALOG_QUERY=`SELECT n.nspname AS schema,c.relname AS table,p.polname,p.polcmd,p.polpermissive,pg_get_expr(p.polqual,p.polrelid) AS using_expression,pg_get_expr(p.polwithcheck,p.polrelid) AS check_expression,
 ARRAY(SELECT CASE WHEN role=0 THEN 'PUBLIC' ELSE pg_get_userbyid(role) END::text FROM unnest(p.polroles) role ORDER BY 1) AS roles
 FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='user_management' AND (p.polname LIKE 'ue_exit_closure_%' OR EXISTS(SELECT FROM unnest(p.polroles) r JOIN pg_roles role ON role.oid=r WHERE role.rolname IN('nzila_auth_exit_catalogue_reader','nzila_auth_exit_closure_executor'))) ORDER BY p.polname`
export function institutionExitAuthPolicyViolations(rows:Record<string,unknown>[]){
 const policies=[...authPolicyDeparse,...EXIT_AUTH_METADATA_EXPECTED_POLICIES]
 if(rows.length!==policies.length)return ['exact eight institution exit auth closure and metadata policies required']
 for(const expected of policies){
  const matches=rows.filter(row=>row.schema===expected.schema&&row.table===expected.table&&row.polname===expected.polname),row=matches[0]
  const using=[expected.using_expression,expected.using_expression?.replace(/(?<![a-z_.])ue_exit_closure_invocation_valid\(/g,'public.ue_exit_closure_invocation_valid(')]
  if(matches.length!==1||row.polcmd!==expected.polcmd||row.polpermissive!==expected.polpermissive||row.check_expression!==expected.check_expression||!using.includes(row.using_expression as string)||JSON.stringify(row.roles)!==JSON.stringify(expected.roles))return ['institution exit auth policy differs:'+expected.table+':'+expected.polname]
 }
 return []
}
export const INSTITUTION_EXIT_AUTH_ACL_CATALOG_QUERY=`SELECT r.rolname,n.nspname AS schema,c.relname AS table,a.attname AS column,priv.privilege_type,priv.is_grantable
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped CROSS JOIN LATERAL aclexplode(CASE WHEN cardinality(a.attacl)>0 THEN a.attacl ELSE NULL::aclitem[] END) priv JOIN pg_roles r ON r.oid=priv.grantee
 WHERE n.nspname='user_management' AND r.rolname IN('nzila_auth_exit_catalogue_reader','nzila_auth_exit_closure_executor')
 UNION ALL SELECT r.rolname,n.nspname,c.relname,NULL,priv.privilege_type,priv.is_grantable FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(CASE WHEN cardinality(c.relacl)>0 THEN c.relacl ELSE NULL::aclitem[] END) priv JOIN pg_roles r ON r.oid=priv.grantee
 WHERE n.nspname='user_management' AND r.rolname IN('nzila_auth_exit_catalogue_reader','nzila_auth_exit_closure_executor') ORDER BY 1,2,3,4,5`
export function institutionExitAuthAclViolations(rows:Record<string,unknown>[]){
 const expected=[...['organization_users','user_sessions'].flatMap(table=>['organization_id','user_id','is_active'].map(column=>`nzila_auth_exit_closure_executor:user_management:${table}:${column}:SELECT:false`)),...['organization_users','user_sessions'].map(table=>`nzila_auth_exit_closure_executor:user_management:${table}:is_active:UPDATE:false`),'nzila_auth_exit_closure_executor:user_management:organization_users:updated_at:UPDATE:false',...EXIT_AUTH_METADATA_EXPECTED_ACLS.map(row=>[row.rolname,row.schema,row.table,row.column,row.privilege_type,String(row.is_grantable)].join(':'))].sort()
 const actual=rows.map(row=>[row.rolname,row.schema,row.table,row.column,row.privilege_type,String(row.is_grantable)].join(':')).sort()
 return JSON.stringify(actual)===JSON.stringify(expected)?[]:['institution exit auth census ACLs differ from exact scoped read and denial-only update columns']
}

export const INSTITUTION_EXIT_AUTH_TRIGGER_CATALOG_QUERY=`SELECT n.nspname AS schema,c.relname AS table,t.tgname,p.proname AS function_name,pn.nspname AS function_schema,t.tgtype,t.tgenabled,t.tgdeferrable,t.tginitdeferred,t.tgconstraint<>0 AS is_constraint,t.tgqual IS NOT NULL AS has_condition,t.tgattr::text AS columns,encode(t.tgargs,'hex') AS args_hex,t.tgoldtable::text AS old_table,t.tgnewtable::text AS new_table
 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace
 WHERE NOT t.tgisinternal AND(t.tgname='aa_ue_exit_closed_scope' OR p.proname='ue_exit_closed_scope_write_guard' OR(n.nspname='user_management' AND(t.tgname='zz_ue_exit_source_freeze' OR p.proname='ue_exit_source_freeze_write_guard'))) ORDER BY n.nspname,c.relname,t.tgname`
export function institutionExitAuthTriggerViolations(rows:Record<string,unknown>[]){
 if(rows.length!==4)return ['exact institution exit auth denial and freeze trigger family required']
 for(const table of ['organization_users','user_sessions']){
  const matches=rows.filter(r=>r.schema==='user_management'&&r.table===table&&r.tgname==='aa_ue_exit_closed_scope'),row=matches[0]
  if(matches.length!==1||row.tgname!=='aa_ue_exit_closed_scope'||row.function_name!=='ue_exit_closed_scope_write_guard'||row.function_schema!=='public'||row.tgtype!==23||row.tgenabled!=='O'||row.tgdeferrable!==false||row.tginitdeferred!==false||row.is_constraint!==false||row.has_condition!==false||row.columns!==''||row.args_hex!==''||row.old_table!==null||row.new_table!==null)return ['institution exit auth write trigger differs:'+table]
 }
 for(const table of ['organization_users','org_auth_policies']){
  const matches=rows.filter(r=>r.schema==='user_management'&&r.table===table&&r.tgname==='zz_ue_exit_source_freeze'),row=matches[0]
  if(matches.length!==1||row.function_name!=='ue_exit_source_freeze_write_guard'||row.function_schema!=='public'||row.tgtype!==31||row.tgenabled!=='O'||row.tgdeferrable!==false||row.tginitdeferred!==false||row.is_constraint!==false||row.has_condition!==false||row.columns!==''||row.args_hex!==''||row.old_table!==null||row.new_table!==null)return ['institution exit auth source freeze trigger differs:'+table]
 }
 return []
}
