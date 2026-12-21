import {EXIT_CATALOGUE_READER} from './institution-exit-roles'
import {PLATFORM_ORGANIZATION_ID} from '../../lib/authority/platform-organization'

/** The shared auth source is packages/db/src/schema/auth.ts. These are the
 * only organization-owned, nonsecret metadata adapters. No global identity,
 * bearer/session, reset, invite, provider or MFA relation is portable here.
 * Arbitrary JSON is withheld even when a classification asks for a leaf.
 */
export const EXIT_AUTH_METADATA_SOURCES=[
 {relation:'user_management.organization_users',table:'organization_users',keyColumn:'organization_user_id',
  columns:['organization_user_id','organization_id','user_id','role','is_active','is_primary','invited_by','invited_at','joined_at','last_access_at','created_at','updated_at'],
  columnTypes:{organization_user_id:'uuid',organization_id:'uuid',user_id:'character varying',role:'character varying',is_active:'boolean',is_primary:'boolean',invited_by:'character varying',invited_at:'timestamp with time zone',joined_at:'timestamp with time zone',last_access_at:'timestamp with time zone',created_at:'timestamp with time zone',updated_at:'timestamp with time zone'},
  withheldColumns:['permissions']},
 {relation:'user_management.org_auth_policies',table:'org_auth_policies',keyColumn:'organization_id',
  columns:['organization_id','allow_local_auth','allow_magic_link','allow_sso','require_sso','require_invite','password_reset_allowed','sso_provider_id','updated_by','updated_at','created_at'],
  columnTypes:{organization_id:'uuid',allow_local_auth:'boolean',allow_magic_link:'boolean',allow_sso:'boolean',require_sso:'boolean',require_invite:'boolean',password_reset_allowed:'boolean',sso_provider_id:'uuid',updated_by:'character varying',updated_at:'timestamp with time zone',created_at:'timestamp with time zone'},
  withheldColumns:['allowed_email_domains','mfa_required_for_roles']},
] as const

export const EXIT_AUTH_METADATA_FREEZE_SOURCES=EXIT_AUTH_METADATA_SOURCES.map(source=>({
 relation:source.relation,identity:source.relation,dependencies:[source.relation],
 lookup:`SELECT source.organization_id FROM jsonb_populate_record(NULL::${source.relation},$1) source`,
}))

export function exitAuthMetadataSource(relation:string){return EXIT_AUTH_METADATA_SOURCES.find(source=>source.relation===relation)}
export function exitAuthMetadataColumnAllowed(relation:string,column:string,handling:string){
 const source=exitAuthMetadataSource(relation)
 return !!source&&(handling==='withhold'||handling==='scalar'&&(source.columns as readonly string[]).includes(column))
}

const registry=Object.fromEntries(EXIT_AUTH_METADATA_SOURCES.map(source=>[source.relation,source]))
const registryLiteral=JSON.stringify(registry).replaceAll("'","''")
export const EXIT_AUTH_METADATA_PAGE_BODY=`
DECLARE actor text:=NULLIF(current_setting('app.current_user_id',true),'');v record;rule jsonb;source_rule jsonb;column_rule jsonb;
 source_registry jsonb:='${registryLiteral}'::jsonb;actual_shape text;actual_columns text[];keys text[];projected text[]:='{}';answer jsonb;count_rows bigint;
 prior_org text:=current_setting('ue.exit_catalogue_org',true);prior_key text:=current_setting('ue.exit_catalogue_key',true);
 prior_auth_org text:=current_setting('ue.exit_auth_metadata_org',true);prior_auth_relation text:=current_setting('ue.exit_auth_metadata_relation',true);prior_lookup text:=current_setting('ue.exit_freeze_lookup',true);
BEGIN
 source_rule:=source_registry->requested_relation;
 IF coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user)<>'union_eyes_runtime' OR actor IS NULL
  OR row_org IS DISTINCT FROM NULLIF(current_setting('app.current_org_id',true),'')::uuid OR source_rule IS NULL OR page_size IS NULL OR page_size NOT BETWEEN 0 AND 10
  OR user_management.auth_business_org_authorized(row_org,CASE WHEN row_org='${PLATFORM_ORGANIZATION_ID}'::uuid THEN ARRAY['executive'] ELSE ARRAY['admin','president'] END) IS NOT TRUE
 THEN RAISE EXCEPTION 'EXIT_AUTH_METADATA_CURRENT_AUTHORITY_REQUIRED' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ue_instrument:'||row_org::text||':policy:exit-portability.'||programme::text,0));
 IF public.ue_tenant_exit_current_authority(row_org,programme,NULL) IS NOT TRUE THEN RAISE EXCEPTION 'EXIT_AUTH_METADATA_CURRENT_AUTHORITY_REQUIRED';END IF;
 PERFORM set_config('ue.exit_freeze_lookup','false',true);PERFORM set_config('ue.exit_catalogue_org',row_org::text,true);PERFORM set_config('ue.exit_catalogue_key','exit-portability.'||programme::text,true);
 SELECT id,content,content_sha256 INTO v FROM public.ue_governance_instrument_versions
  WHERE organization_id=row_org AND instrument_kind='policy' AND instrument_key='exit-portability.'||programme::text AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1;
 IF (NOT FOUND OR v.id<>classification OR v.content_sha256<>classification_digest OR v.content->>'schema'<>'ue.exit-institution-classification.v1'
  OR v.content->>'state'<>'active' OR v.content->>'organizationId'<>row_org::text OR v.content->>'programmeId'<>programme::text OR v.content->>'capturePrincipalId'<>actor
  OR(v.content->>'validFrom')::bigint>extract(epoch FROM clock_timestamp())*1000 OR(v.content->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000
  OR public.ue_exit_classification_current(row_org,v.id,NULL) IS NOT TRUE) IS NOT FALSE THEN RAISE EXCEPTION 'EXIT_AUTH_METADATA_ADOPTED_CLASSIFICATION_REQUIRED' USING ERRCODE='42501';END IF;
 SELECT value INTO rule FROM jsonb_array_elements(v.content->'relations') value WHERE value->>'relation'=requested_relation;
 IF (rule IS NULL OR(SELECT count(*) FROM jsonb_array_elements(v.content->'relations') value WHERE value->>'relation'=requested_relation)<>1
  OR rule->>'disposition' NOT IN('portable','retained') OR(page_size>0 AND rule->>'disposition' IS DISTINCT FROM 'portable')
  OR rule->>'organizationColumn' IS DISTINCT FROM 'organization_id' OR coalesce(rule->'ownershipPath','[]'::jsonb)<>'[]'::jsonb) IS NOT FALSE
 THEN RAISE EXCEPTION 'EXIT_AUTH_METADATA_EXACT_SCOPE_REQUIRED' USING ERRCODE='42501';END IF;
 SELECT encode(sha256(convert_to(jsonb_build_array(c.relkind::text,jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),
  'nullable',NOT a.attnotnull,'primary',EXISTS(SELECT FROM pg_index i WHERE i.indrelid=c.oid AND i.indisprimary AND a.attnum=ANY(i.indkey))) ORDER BY a.attnum))::text,'UTF8')),'hex'),array_agg(a.attname::text ORDER BY a.attnum)
  INTO actual_shape,actual_columns FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
  WHERE n.nspname='user_management' AND c.relname=source_rule->>'table' AND c.relkind='r' AND NOT c.relispartition AND c.relrowsecurity AND c.relforcerowsecurity GROUP BY c.relkind;
 IF actual_shape IS NULL OR actual_shape IS DISTINCT FROM rule->>'shapeSha256' OR jsonb_typeof(rule->'columns') IS DISTINCT FROM 'array'
  OR jsonb_array_length(rule->'columns')<>cardinality(actual_columns) OR(SELECT count(DISTINCT value->>'column') FROM jsonb_array_elements(rule->'columns') value)<>cardinality(actual_columns)
  OR EXISTS(SELECT FROM jsonb_array_elements(rule->'columns') value WHERE NOT(value->>'column'=ANY(actual_columns)))
 THEN RAISE EXCEPTION 'EXIT_AUTH_METADATA_SHAPE_CHANGED';END IF;
 IF NOT EXISTS(SELECT FROM pg_attribute a WHERE a.attrelid=requested_relation::regclass AND a.attname='organization_id' AND a.atttypid='uuid'::regtype AND a.attnotnull) THEN RAISE EXCEPTION 'EXIT_AUTH_METADATA_ORGANIZATION_REQUIRED';END IF;
 keys:=CASE WHEN rule ? 'keyColumns' THEN ARRAY(SELECT jsonb_array_elements_text(rule->'keyColumns')) ELSE ARRAY[rule->>'keyColumn'] END;
 IF keys IS DISTINCT FROM ARRAY[source_rule->>'keyColumn'] OR(rule->>'keyColumn' IS NOT NULL AND rule->>'keyColumn' IS DISTINCT FROM source_rule->>'keyColumn')
  OR NOT EXISTS(SELECT FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey) WHERE i.indrelid=requested_relation::regclass AND i.indisprimary AND i.indisvalid AND i.indnkeyatts=1 AND a.attname=source_rule->>'keyColumn' AND a.atttypid='uuid'::regtype)
 THEN RAISE EXCEPTION 'EXIT_AUTH_METADATA_PRIMARY_KEY_REQUIRED';END IF;
 FOR column_rule IN SELECT value FROM jsonb_array_elements(rule->'columns') value LOOP
  IF column_rule->>'handling'='withhold' THEN CONTINUE;END IF;
  IF column_rule->>'handling' IS DISTINCT FROM 'scalar' OR NOT(source_rule->'columns' ? (column_rule->>'column'))
   OR NOT EXISTS(SELECT FROM pg_attribute a WHERE a.attrelid=requested_relation::regclass AND a.attname=column_rule->>'column' AND a.atttypid::regtype::text=source_rule->'columnTypes'->>(column_rule->>'column') AND a.attndims=0)
  THEN RAISE EXCEPTION 'EXIT_AUTH_METADATA_NONSECRET_SCALAR_REQUIRED';END IF;
  projected:=array_append(projected,format('%L,to_jsonb(source.%I)',column_rule->>'column',column_rule->>'column'));
 END LOOP;
 IF after_key IS NOT NULL AND(octet_length(after_key)>8192 OR after_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN RAISE EXCEPTION 'EXIT_AUTH_METADATA_CURSOR_INVALID';END IF;
 PERFORM set_config('ue.exit_auth_metadata_org',row_org::text,true);PERFORM set_config('ue.exit_auth_metadata_relation',requested_relation,true);
 EXECUTE format('SELECT count(*) FROM (SELECT 1 FROM user_management.%I source WHERE source.organization_id=$1 LIMIT 100001) bounded',source_rule->>'table') INTO count_rows USING row_org;
 IF page_size=0 THEN answer:='[]'::jsonb;
 ELSE
  EXECUTE format('SELECT coalesce(jsonb_agg(page ORDER BY (page->>''key'') COLLATE "C"),''[]''::jsonb) FROM (SELECT jsonb_build_object(''key'',source.%I::text,''content'',jsonb_build_object(%s)) page FROM user_management.%I source WHERE source.organization_id=$1 AND($2 IS NULL OR source.%I::text COLLATE "C">$2 COLLATE "C") ORDER BY source.%I::text COLLATE "C" LIMIT $3) bounded',source_rule->>'keyColumn',array_to_string(projected,','),source_rule->>'table',source_rule->>'keyColumn',source_rule->>'keyColumn') INTO answer USING row_org,after_key,page_size;
  IF octet_length(answer::text)>1048576 OR count_rows>100000 THEN RAISE EXCEPTION 'EXIT_AUTH_METADATA_PAGE_BOUNDS';END IF;
 END IF;
 PERFORM set_config('ue.exit_catalogue_org',coalesce(prior_org,''),true);PERFORM set_config('ue.exit_catalogue_key',coalesce(prior_key,''),true);PERFORM set_config('ue.exit_auth_metadata_org',coalesce(prior_auth_org,''),true);PERFORM set_config('ue.exit_auth_metadata_relation',coalesce(prior_auth_relation,''),true);PERFORM set_config('ue.exit_freeze_lookup',coalesce(prior_lookup,''),true);
 RETURN jsonb_build_object('rows',answer,'totalRows',least(count_rows,100000),'capped',count_rows>100000,'coverage','authoritative_direct_organization');
EXCEPTION WHEN OTHERS THEN
 PERFORM set_config('ue.exit_catalogue_org',coalesce(prior_org,''),true);PERFORM set_config('ue.exit_catalogue_key',coalesce(prior_key,''),true);PERFORM set_config('ue.exit_auth_metadata_org',coalesce(prior_auth_org,''),true);PERFORM set_config('ue.exit_auth_metadata_relation',coalesce(prior_auth_relation,''),true);PERFORM set_config('ue.exit_freeze_lookup',coalesce(prior_lookup,''),true);RAISE;
END;`

export const EXIT_AUTH_METADATA_EXPECTED_ACLS=EXIT_AUTH_METADATA_SOURCES.flatMap(source=>source.columns.map(column=>({
 rolname:EXIT_CATALOGUE_READER,schema:'user_management',table:source.table,column,privilege_type:'SELECT',is_grantable:false,
})))
export const EXIT_AUTH_METADATA_EXPECTED_POLICIES=EXIT_AUTH_METADATA_SOURCES.map(source=>({
 schema:'user_management',table:source.table,polname:'ue_exit_auth_metadata_scope',polcmd:'r',polpermissive:true,check_expression:null,roles:[EXIT_CATALOGUE_READER],
 using_expression:`(((organization_id)::text = NULLIF(current_setting('ue.exit_auth_metadata_org'::text, true), ''::text)) AND (NULLIF(current_setting('ue.exit_auth_metadata_relation'::text, true), ''::text) = '${source.relation}'::text))`,
}))

export function compileExitAuthMetadataSql(){
 const role=EXIT_CATALOGUE_READER
 return [`DO $closed$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='${role}' AND NOT(rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication)) OR EXISTS(SELECT FROM pg_auth_members e JOIN pg_roles r ON r.oid=e.roleid JOIN pg_roles m ON m.oid=e.member WHERE(r.rolname='${role}' AND m.rolname<>'ue_v2_owner') OR m.rolname='${role}') THEN RAISE EXCEPTION 'EXIT_AUTH_METADATA_CLOSED_READER_REQUIRED';END IF;END $closed$;`,
  `GRANT USAGE ON SCHEMA user_management TO ${role};`,...EXIT_AUTH_METADATA_SOURCES.flatMap(source=>[
  `GRANT SELECT(${source.columns.join(',')}) ON ${source.relation} TO ${role};`,
  `CREATE POLICY ue_exit_auth_metadata_scope ON ${source.relation} FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_auth_metadata_org',true),'') AND NULLIF(current_setting('ue.exit_auth_metadata_relation',true),'')='${source.relation}');`,
 ]),`GRANT CREATE ON SCHEMA public TO ${role};`,
  `CREATE FUNCTION public.ue_exit_auth_metadata_page(row_org uuid,programme uuid,classification uuid,classification_digest text,requested_relation text,after_key text,page_size integer) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $exit_auth_metadata$${EXIT_AUTH_METADATA_PAGE_BODY}$exit_auth_metadata$;`,
  `ALTER FUNCTION public.ue_exit_auth_metadata_page(uuid,uuid,uuid,text,text,text,integer) OWNER TO ${role};`,
  `REVOKE ALL ON FUNCTION public.ue_exit_auth_metadata_page(uuid,uuid,uuid,text,text,text,integer) FROM PUBLIC,union_eyes_runtime,union_eyes_system;`,
  `GRANT EXECUTE ON FUNCTION public.ue_exit_auth_metadata_page(uuid,uuid,uuid,text,text,text,integer) TO union_eyes_runtime;`,
  `REVOKE CREATE ON SCHEMA public FROM ${role};`].join('\n')
}

/** Auth table flags sit outside the public policy inspector. ACL and policy
 * rows are merged into the existing independent auth facets by source-contract.
 */
export const INSTITUTION_EXIT_AUTH_METADATA_RELATION_CATALOG_QUERY=`SELECT n.nspname AS schema,c.relname AS table,c.relkind::text AS kind,c.relispartition,c.relrowsecurity,c.relforcerowsecurity,
 pg_get_userbyid(c.relowner) NOT IN('union_eyes_runtime','union_eyes_system','${EXIT_CATALOGUE_READER}','nzila_auth_exit_closure_executor') AS closed_owner
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='user_management' AND c.relname IN('organization_users','org_auth_policies') ORDER BY c.relname`
export function institutionExitAuthMetadataRelationViolations(rows:Record<string,unknown>[]){
 if(rows.length!==2)return ['exact institution exit auth metadata relation family required']
 for(const source of EXIT_AUTH_METADATA_SOURCES){
  const matching=rows.filter(row=>row.schema==='user_management'&&row.table===source.table),row=matching[0]
  if(matching.length!==1||row.kind!=='r'||row.relispartition!==false||row.relrowsecurity!==true||row.relforcerowsecurity!==true||row.closed_owner!==true)
   return ['institution exit auth metadata physical RLS differs:'+source.relation]
 }
 return []
}
