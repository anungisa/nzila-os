import { creatorAdminEdgeSql } from './closed-role-membership'
import { withoutExitSourceFreeze } from './institution-exit-composition'
import {DOCUMENT_COPY_CUSTODIAN} from './document-copy-roles'
import {DOCUMENT_COPY_CUSTODY_FUNCTIONS,DOCUMENT_COPY_CUSTODY_SCOPE} from './document-copy-custody'
import policyDeparse from './document-copy-policy-deparse.json'
const role=DOCUMENT_COPY_CUSTODIAN
const once=(s:string,from:string,to:string)=>{if(s.split(from).length!==2)throw Error('DOCUMENT_COPY_INSPECTOR_BASE_SOURCE_DRIFT');return s.replace(from,to)}
let query=`SELECT 'function' AS facet,to_jsonb(x) AS value FROM(
 SELECT p.proname AS name,p.prosrc AS body,p.prorettype::regtype::text AS returns,pg_get_function_identity_arguments(p.oid) AS args,
 pg_get_userbyid(p.proowner) AS owner,p.prosecdef,p.provolatile,p.proleakproof,p.proretset,p.proisstrict,p.proparallel,p.prokind,p.procost,p.prorows,p.provariadic::text,p.prosupport::text,p.pronargdefaults,
 pg_get_expr(p.proargdefaults,0) AS defaults,p.proargnames,p.proargmodes,l.lanname AS language,p.proconfig,
 ARRAY(SELECT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END::text FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.privilege_type='EXECUTE' ORDER BY 1) AS callers,
 NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner
 AND(a.is_grantable OR NOT((a.grantee=(SELECT oid FROM pg_roles WHERE rolname='union_eyes_runtime') AND p.proname IN('ue_document_copy_record','ue_document_copy_material','ue_document_copy_preview'))
 OR(a.grantee=(SELECT oid FROM pg_roles WHERE rolname='union_eyes_system') AND p.proname='ue_document_copy_cleanup_material')
 OR(a.grantee=(SELECT oid FROM pg_roles WHERE rolname='nzila_auth_exit_closure_executor') AND p.proname='ue_document_copy_material')))) AS callers_exact
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname='public' AND p.proname LIKE 'ue_document_copy_%'
 ) x UNION ALL SELECT 'trigger',to_jsonb(x) FROM(
 SELECT c.relname AS relation,t.tgname AS name,t.tgtype,t.tgenabled,t.tgdeferrable,t.tginitdeferred,t.tgqual IS NULL AS unconditional,t.tgattr::text AS columns,
 t.tgoldtable::text AS old_table,t.tgnewtable::text AS new_table,encode(t.tgargs,'hex') AS args,p.proname AS function_name,fn.nspname AS function_schema
 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace fn ON fn.oid=p.pronamespace
 WHERE n.nspname='public' AND NOT t.tgisinternal AND(t.tgname LIKE '%ue_document_copy_%' OR p.proname LIKE 'ue_document_copy_%' OR c.relname='ue_document_copy_dispositions')
 ) x UNION ALL SELECT 'policy',to_jsonb(x) FROM(
 SELECT c.relname AS relation,p.polname AS name,p.polcmd,p.polpermissive,ARRAY(SELECT pg_get_userbyid(role)::text FROM unnest(p.polroles) role ORDER BY 1) AS roles,
 pg_get_expr(p.polqual,p.polrelid) AS using,pg_get_expr(p.polwithcheck,p.polrelid) AS check
 FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND p.polname LIKE 'ue_document_copy_%'
 ) x UNION ALL SELECT 'role',to_jsonb(x) FROM(
 SELECT NOT(rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication) AS closed,
 NOT EXISTS(SELECT FROM pg_auth_members e JOIN pg_roles r ON r.oid=e.roleid JOIN pg_roles m ON m.oid=e.member WHERE(r.rolname='${role}' AND m.rolname<>'ue_v2_owner' AND NOT ${creatorAdminEdgeSql('e')}) OR m.rolname='${role}') AS membership_exact,
 has_schema_privilege('${role}','public','USAGE') AND has_schema_privilege('${role}','user_management','USAGE')
  AND NOT has_schema_privilege('${role}','public','CREATE') AND NOT has_schema_privilege('${role}','user_management','CREATE')
  AND NOT has_schema_privilege('${role}','public','USAGE WITH GRANT OPTION') AND NOT has_schema_privilege('${role}','user_management','USAGE WITH GRANT OPTION') AS schemas_exact,
 ARRAY(SELECT n.nspname||'.'||p.proname||'('||oidvectortypes(p.proargtypes)||')' FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=(SELECT oid FROM pg_roles WHERE rolname='${role}')
  AND n.nspname NOT IN('pg_catalog','information_schema') AND a.privilege_type='EXECUTE' ORDER BY 1) AS function_grants
 FROM pg_roles WHERE rolname='${role}'
 ) x UNION ALL SELECT 'grant',to_jsonb(x) FROM(
 SELECT n.nspname AS schema,c.relname AS relation,NULL::text AS column,a.privilege_type,a.is_grantable FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(c.relacl) a
 WHERE a.grantee=(SELECT oid FROM pg_roles WHERE rolname='${role}') AND n.nspname NOT IN('pg_catalog','information_schema')
 UNION ALL SELECT n.nspname,c.relname,att.attname,a.privilege_type,a.is_grantable FROM pg_attribute att JOIN pg_class c ON c.oid=att.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(att.attacl) a
 WHERE a.grantee=(SELECT oid FROM pg_roles WHERE rolname='${role}') AND n.nspname NOT IN('pg_catalog','information_schema')
 ) x UNION ALL SELECT 'receipt_table',to_jsonb(x) FROM(
 SELECT pg_get_userbyid(c.relowner) AS owner,c.relkind,c.relrowsecurity,c.relforcerowsecurity,
 NOT has_table_privilege('union_eyes_runtime',c.oid,'INSERT,UPDATE,DELETE') AS runtime_readonly,
 NOT has_table_privilege('union_eyes_system',c.oid,'SELECT,INSERT,UPDATE,DELETE') AS no_system
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='ue_document_copy_dispositions') x`
query=query.replaceAll("c.relname='ue_document_copy_dispositions'","c.relname IN('ue_document_copy_custody','ue_document_copy_bindings')")
query=once(query,"AND p.polname LIKE 'ue_document_copy_%'",`AND(p.polname LIKE 'ue_document_copy_%' OR(SELECT oid FROM pg_roles WHERE rolname='${role}')=ANY(p.polroles)
 OR(c.relname IN('ue_document_copy_custody','ue_document_copy_bindings') AND 0=ANY(p.polroles)))`)
query=once(query,"SELECT pg_get_userbyid(c.relowner) AS owner,c.relkind,c.relrowsecurity,c.relforcerowsecurity,","SELECT c.relname AS relation,pg_get_userbyid(c.relowner) AS owner,c.relkind,c.relrowsecurity,c.relforcerowsecurity,")
query=once(query,"'INSERT,UPDATE,DELETE'","'SELECT,INSERT,UPDATE,DELETE'")
query=once(query,"WHERE n.nspname='public' AND c.relname IN('ue_document_copy_custody','ue_document_copy_bindings')",
 `WHERE n.nspname='public' AND c.relname IN(${DOCUMENT_COPY_CUSTODY_SCOPE.map(s=>"'"+s.slice(7)+"'").join(',')})`)
export const DOCUMENT_COPY_CUSTODY_CATALOG_QUERY=query
export const DOCUMENT_COPY_PUBLIC_SCOPE=DOCUMENT_COPY_CUSTODY_SCOPE
const normalize=(v:unknown)=>typeof v==='string'?v.replace(/\s+/g,' ').trim():v
export function documentCopyCustodyViolations(rows:readonly Record<string,unknown>[]):string[]{
 const facets=['function','trigger','policy','role','grant','receipt_table']
 if(rows.some(r=>!facets.includes(String(r.facet))||!r.value||typeof r.value!=='object'))return ['Document copy catalogue transport differs']
 const get=(kind:string)=>rows.filter(r=>r.facet===kind).map(r=>r.value as Record<string,unknown>)
 const fns=get('function')
 if(fns.length!==DOCUMENT_COPY_CUSTODY_FUNCTIONS.length)return ['Document copy function family differs']
 for(const e of DOCUMENT_COPY_CUSTODY_FUNCTIONS){const f=fns.find(f=>f.name===e.name),names=e.args?e.args.split(',').map(a=>a.split(' ')[0]):null
  const callers=[role,...(e.callable?['union_eyes_runtime']:[]),...('systemCallable' in e&&e.systemCallable?['union_eyes_system']:[]),...('extraCaller' in e?[e.extraCaller]:[])].sort()
  if(!f||f.body!==e.body||f.owner!==role||f.args!==e.args.replaceAll(',',', ')||f.returns!==e.returns||f.language!=='plpgsql'||f.prosecdef!==e.definer||f.provolatile!=='v'||f.proleakproof!==false||f.proretset!==false||f.proisstrict!==false||f.proparallel!=='u'||f.prokind!=='f'||Number(f.procost)!==100||Number(f.prorows)!==0||f.provariadic!=='0'||f.prosupport!=='-'||f.pronargdefaults!==0||f.defaults!==null||JSON.stringify(f.proargnames)!==JSON.stringify(names)||f.proargmodes!==null||JSON.stringify(f.proconfig)!==JSON.stringify(['search_path=pg_catalog'])||f.callers_exact!==true||JSON.stringify(f.callers)!==JSON.stringify(callers))return ['Document copy exact function/owner/ACL differs']
 }
 const triggers=[...['ue_document_copy_custody','ue_document_copy_bindings'].flatMap(relation=>[
  {relation,name:'ue_document_copy_immutable',fn:'ue_document_copy_immutable',type:31,deferred:false},
  {relation,name:'ue_document_copy_audit',fn:'ue_document_copy_audit',type:5,deferred:true}]),
  {relation:'document_intakes',name:'ue_document_copy_bind',fn:'ue_document_copy_bind',type:17,deferred:false},
  {relation:'document_versions',name:'ue_document_copy_version_guard',fn:'ue_document_copy_version_guard',type:27,deferred:false},
  ...['document_links','case_documents'].map(relation=>({relation,name:'aa_ue_document_copy_link_fence',fn:'ue_document_copy_link_fence',type:31,deferred:false}))]
 // The exit freeze is expected only on this programme's own stores; elsewhere the query selects owned triggers.
 const ownStores=['ue_document_copy_custody','ue_document_copy_bindings']
 const installed=withoutExitSourceFreeze(get('trigger').filter(t=>ownStores.includes(String(t.relation))),'relation').concat(get('trigger').filter(t=>!ownStores.includes(String(t.relation))))
 if(installed.length!==triggers.length||triggers.some(e=>!installed.some(t=>t.relation===e.relation&&t.name===e.name&&t.function_name===e.fn&&t.function_schema==='public'&&Number(t.tgtype)===e.type&&t.tgenabled==='O'&&t.tgdeferrable===e.deferred&&t.tginitdeferred===e.deferred&&t.unconditional===true&&t.columns===''&&t.args===''&&t.old_table===null&&t.new_table===null)))return ['Document copy exact trigger family differs']
 const roles=get('role'),tables=get('receipt_table')
 const calls=[...DOCUMENT_COPY_CUSTODY_FUNCTIONS.map(f=>'public.'+f.name+'('+f.types.split(',').filter(Boolean).join(', ')+')'),
 'public.ue_adopted_critical_instrument_current(uuid, uuid, text)','public.ue_case_domain_row_current(xid)',
 'public.ue_retention_primary_document_anchor(uuid, uuid, text, uuid)','user_management.auth_business_org_authorized(uuid, text[])'].sort()
 if(roles.length!==1||roles[0].closed!==true||roles[0].membership_exact!==true||roles[0].schemas_exact!==true||JSON.stringify(roles[0].function_grants)!==JSON.stringify(calls))return ['Document copy closed role/schema/function manifest differs']
 if(tables.length!==DOCUMENT_COPY_CUSTODY_SCOPE.length||DOCUMENT_COPY_CUSTODY_SCOPE.some(name=>!tables.some(t=>t.relation===name.slice(7)&&t.owner==='ue_v2_owner'&&t.relkind==='r'&&t.relrowsecurity===true&&t.relforcerowsecurity===true&&
  (!['ue_document_copy_custody','ue_document_copy_bindings'].includes(String(t.relation))||(t.runtime_readonly===true&&t.no_system===true)))))return ['Document copy immutable table/source custody differs']
 const grants:Array<{schema:string;relation:string;column:string|null;privilege_type:string;is_grantable:boolean}>=DOCUMENT_COPY_CUSTODY_SCOPE.map(s=>({schema:'public',relation:s.slice(7),column:null,privilege_type:'SELECT',is_grantable:false}))
 grants.push(...['ue_document_copy_custody','ue_document_copy_bindings'].map(relation=>({schema:'public',relation,column:null,privilege_type:'INSERT',is_grantable:false})))
 grants.push(...['document_intakes','document_versions','documents','ue_document_copy_custody'].map(relation=>({schema:'public',relation,column:'id',privilege_type:'UPDATE',is_grantable:false})),{schema:'public',relation:'ue_document_copy_bindings',column:'custody_id',privilege_type:'UPDATE',is_grantable:false})
 const key=(g:Record<string,unknown>)=>JSON.stringify([g.schema,g.relation,g.column,g.privilege_type,g.is_grantable])
 if(JSON.stringify(get('grant').map(key).sort())!==JSON.stringify(grants.map(key).sort()))return ['Document copy exact relation/column grant manifest differs']
 const pins=policyDeparse as Record<string,Record<string,unknown>[]>,policies=get('policy')
 if(Object.keys(pins).length!==14||policies.length!==14||policies.some(p=>!pins[String(p.relation)+'.'+String(p.name)]?.some(e=>p.polcmd===e.polcmd&&p.polpermissive===e.polpermissive&&JSON.stringify(p.roles)===JSON.stringify(e.roles)&&normalize(p.using)===normalize(e.using)&&normalize(p.check)===normalize(e.check))))return ['Document copy exact RLS source policy family differs']
 return []
}
