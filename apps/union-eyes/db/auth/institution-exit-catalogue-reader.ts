/** Independent organization census/page reader. The closed role can read only
 * one exact adopted, currently approved institution classification and the
 * organization rows named by it. It cannot modify business or auth records.
 */
import {exitOwnershipPredicate,type ExitSourceRelation} from './institution-exit-source-relations'
import { ADOPTED_CRITICAL_INSTRUMENT_BODY } from './adopted-critical-instrument-authority'

export const EXIT_CLASSIFICATION_CURRENT_BODY=ADOPTED_CRITICAL_INSTRUMENT_BODY
export { EXIT_CATALOGUE_READER } from './institution-exit-roles'
import { EXIT_CATALOGUE_READER } from './institution-exit-roles'
import {EXIT_AUTH_METADATA_SOURCES} from './institution-exit-auth-metadata'
import { PLATFORM_ORGANIZATION_ID } from '../../lib/authority/platform-organization'
/** The case-deadline reader's policy on grievances reads grievance_deadlines. A policy on grievance_deadlines
 * that read grievances directly would close a loop for the installer owner, which holds both reader roles, and
 * PostgreSQL then refuses every read of either table. This lookup runs as the catalogue reader alone. */
export const EXIT_GRIEVANCE_SCOPE_BODY=`
BEGIN
 RETURN EXISTS(SELECT 1 FROM public.grievances parent WHERE parent.id=target_grievance AND parent.organization_id=NULLIF(current_setting('ue.exit_catalogue_org',true),'')::uuid);
END;`
export const EXIT_CATALOGUE_PAGE_BODY=`
DECLARE actor text:=NULLIF(current_setting('app.current_user_id',true),''); v record; rule jsonb; column_rule jsonb; leaf jsonb;
 actual_shape text; actual_columns text[]; primary_column text; org_column text; keys text[];key_expression text;scope_sql text;source_rule jsonb;edge jsonb;edge_source text;edge_index integer;fk_valid boolean; projections text[]:='{}'; leaf_projections text[]; projected text;
 answer jsonb; count_rows bigint; prior_org text:=current_setting('ue.exit_catalogue_org',true);prior_key text:=current_setting('ue.exit_catalogue_key',true);
 prior_relation text:=current_setting('ue.exit_catalogue_relation',true);prior_lookup text:=current_setting('ue.exit_freeze_lookup',true);
BEGIN
 IF requested_relation=ANY(ARRAY[${EXIT_AUTH_METADATA_SOURCES.map(source=>`'${source.relation}'`).join(',')}]::text[]) THEN RETURN public.ue_exit_auth_metadata_page(row_org,programme,classification,classification_digest,requested_relation,after_key,page_size);END IF;
 IF coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user)<>'union_eyes_runtime' OR actor IS NULL
  OR row_org IS DISTINCT FROM NULLIF(current_setting('app.current_org_id',true),'')::uuid OR requested_relation !~ '^[a-z_][a-z0-9_]{0,62}$'
  OR page_size IS NULL OR page_size NOT BETWEEN 0 AND 10 OR user_management.auth_business_org_authorized(row_org,CASE WHEN row_org='${PLATFORM_ORGANIZATION_ID}'::uuid THEN ARRAY['executive'] ELSE ARRAY['admin','president'] END) IS NOT TRUE THEN
  RAISE EXCEPTION 'EXIT_CATALOGUE_CURRENT_AUTHORITY_REQUIRED' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ue_instrument:'||row_org::text||':policy:exit-portability.'||programme::text,0));
 IF public.ue_tenant_exit_current_authority(row_org,programme,NULL) IS NOT TRUE THEN RAISE EXCEPTION 'EXIT_CATALOGUE_CURRENT_AUTHORITY_REQUIRED';END IF;
 PERFORM set_config('ue.exit_freeze_lookup','false',true);
 PERFORM set_config('ue.exit_catalogue_org',row_org::text,true);PERFORM set_config('ue.exit_catalogue_key','exit-portability.'||programme::text,true);
 SELECT id,content,content_sha256,approval_request_id INTO v FROM public.ue_governance_instrument_versions
  WHERE organization_id=row_org AND instrument_kind='policy' AND instrument_key='exit-portability.'||programme::text AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1;
 IF (NOT FOUND OR v.id<>classification OR v.content_sha256<>classification_digest OR v.content->>'schema'<>'ue.exit-institution-classification.v1'
  OR v.content->>'state'<>'active' OR v.content->>'organizationId'<>row_org::text OR v.content->>'programmeId'<>programme::text OR v.content->>'capturePrincipalId'<>actor
  OR (v.content->>'validFrom')::bigint>extract(epoch FROM clock_timestamp())*1000 OR (v.content->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000
  OR public.ue_exit_classification_current(row_org,v.id,NULL) IS NOT TRUE) IS NOT FALSE THEN
  RAISE EXCEPTION 'EXIT_CATALOGUE_ADOPTED_CLASSIFICATION_REQUIRED' USING ERRCODE='42501';END IF;
 SELECT value INTO rule FROM jsonb_array_elements(v.content->'relations') value WHERE value->>'relation'=requested_relation;
 IF (rule IS NULL OR rule->>'disposition' NOT IN('portable','retained') OR(page_size>0 AND rule->>'disposition' IS DISTINCT FROM 'portable')) IS NOT FALSE THEN RAISE EXCEPTION 'EXIT_CATALOGUE_RELATION_NOT_PORTABLE' USING ERRCODE='42501';END IF;
 SELECT encode(sha256(convert_to(jsonb_build_array(c.relkind::text,jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),
  'nullable',NOT a.attnotnull,'primary',EXISTS(SELECT FROM pg_index i WHERE i.indrelid=c.oid AND i.indisprimary AND a.attnum=ANY(i.indkey))) ORDER BY a.attnum))::text,'UTF8')),'hex'),array_agg(a.attname::text ORDER BY a.attnum) INTO actual_shape,actual_columns
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
  WHERE n.nspname='public' AND c.relname=requested_relation AND c.relkind IN('r','p') AND NOT c.relispartition GROUP BY c.relkind;
 IF actual_shape IS NULL OR actual_shape<>rule->>'shapeSha256' OR jsonb_typeof(rule->'columns') IS DISTINCT FROM 'array' OR jsonb_array_length(rule->'columns')<>cardinality(actual_columns) OR(SELECT count(DISTINCT value->>'column') FROM jsonb_array_elements(rule->'columns') value)<>cardinality(actual_columns) OR EXISTS(SELECT FROM jsonb_array_elements(rule->'columns') value WHERE NOT(value->>'column'=ANY(actual_columns))) THEN RAISE EXCEPTION 'EXIT_CATALOGUE_SHAPE_CHANGED';END IF;
 source_rule:='__EXIT_CANONICAL_SCOPE_REGISTRY__'::jsonb->requested_relation;
 IF source_rule IS NULL OR coalesce(rule->'ownershipPath','[]'::jsonb) IS DISTINCT FROM source_rule->'path' OR rule->>'organizationColumn' IS DISTINCT FROM 'organization_id' THEN RAISE EXCEPTION 'EXIT_CATALOGUE_CANONICAL_SCOPE_REQUIRED';END IF;
 scope_sql:=source_rule->>'predicate';edge_source:=requested_relation;
 FOR edge IN SELECT value FROM jsonb_array_elements(source_rule->'path') value LOOP
  SELECT EXISTS(SELECT FROM pg_constraint fk JOIN pg_attribute ca ON ca.attrelid=fk.conrelid AND ca.attnum=fk.conkey[1] JOIN pg_attribute pa ON pa.attrelid=fk.confrelid AND pa.attnum=fk.confkey[1]
   WHERE fk.conrelid=('public.'||quote_ident(edge_source))::regclass AND fk.confrelid=('public.'||quote_ident(edge->>'relation'))::regclass AND fk.contype='f' AND fk.convalidated AND cardinality(fk.conkey)=1 AND cardinality(fk.confkey)=1
    AND ca.attname=edge->>'column' AND ca.attnotnull AND pa.attname=edge->>'referencedColumn') INTO fk_valid;
  IF fk_valid IS NOT TRUE THEN RAISE EXCEPTION 'EXIT_CATALOGUE_OWNERSHIP_FK_CHANGED';END IF;
  edge_source:=edge->>'relation';
 END LOOP;
 IF NOT EXISTS(SELECT FROM pg_attribute a WHERE a.attrelid=('public.'||quote_ident(edge_source))::regclass AND a.attname='organization_id' AND a.atttypid='uuid'::regtype) THEN RAISE EXCEPTION 'EXIT_CATALOGUE_OWNERSHIP_ROOT_CHANGED';END IF;
 PERFORM set_config('ue.exit_catalogue_relation',requested_relation,true);
 EXECUTE format('SELECT count(*) FROM (SELECT 1 FROM public.%I source WHERE %s LIMIT 100001) bounded',requested_relation,scope_sql) INTO count_rows USING row_org;
 IF page_size=0 THEN
  PERFORM set_config('ue.exit_catalogue_org',coalesce(prior_org,''),true);PERFORM set_config('ue.exit_catalogue_key',coalesce(prior_key,''),true);PERFORM set_config('ue.exit_catalogue_relation',coalesce(prior_relation,''),true);PERFORM set_config('ue.exit_freeze_lookup',coalesce(prior_lookup,''),true);
  RETURN jsonb_build_object('rows','[]'::jsonb,'totalRows',least(count_rows,100000),'capped',count_rows>100000,'coverage',CASE WHEN jsonb_array_length(source_rule->'path')=0 THEN 'authoritative_direct_organization' ELSE 'authoritative_canonical_parent' END);
 END IF;
 keys:=CASE WHEN rule ? 'keyColumns' THEN ARRAY(SELECT jsonb_array_elements_text(rule->'keyColumns')) ELSE ARRAY[rule->>'keyColumn'] END;
 IF cardinality(keys) NOT BETWEEN 1 AND 8 OR EXISTS(SELECT FROM unnest(keys) k WHERE k IS NULL OR k !~ '^[a-z_][a-z0-9_]{0,62}$' OR k ~* '(password|secret|token|private_key|credential|session_cookie)' OR NOT EXISTS(SELECT FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey) WHERE i.indrelid=('public.'||quote_ident(requested_relation))::regclass AND i.indisprimary AND i.indisvalid AND i.indnkeyatts=cardinality(keys) AND a.attname=k AND(a.atttypid IN('uuid'::regtype,'text'::regtype,'varchar'::regtype,'bpchar'::regtype,'int2'::regtype,'int4'::regtype,'int8'::regtype)))) OR(SELECT count(DISTINCT k) FROM unnest(keys) k)<>cardinality(keys) THEN RAISE EXCEPTION 'EXIT_CATALOGUE_PRIMARY_TUPLE_REQUIRED';END IF;
 SELECT CASE WHEN cardinality(keys)=1 THEN format('source.%I::text',keys[1]) ELSE 'jsonb_build_array('||string_agg(format('source.%I::text',k),',' ORDER BY ord)||')::text' END INTO key_expression FROM unnest(keys) WITH ORDINALITY pair(k,ord);
 IF after_key IS NOT NULL AND octet_length(after_key)>8192 THEN RAISE EXCEPTION 'EXIT_CATALOGUE_CURSOR_BOUNDS';END IF;
 FOR column_rule IN SELECT value FROM jsonb_array_elements(rule->'columns') value LOOP
  IF column_rule->>'handling'='withhold' THEN CONTINUE;END IF;
  IF column_rule->>'column' !~ '^[a-z_][a-z0-9_]{0,62}$' OR column_rule->>'column' ~* '(password|secret|token|private_key|credential|session_cookie)' THEN RAISE EXCEPTION 'EXIT_CATALOGUE_SECRET_REFUSED';END IF;
  IF column_rule->>'handling'='scalar' THEN
   IF NOT EXISTS(SELECT FROM pg_attribute a WHERE a.attrelid=('public.'||quote_ident(requested_relation))::regclass AND a.attname=column_rule->>'column'
    AND a.atttypid NOT IN('json'::regtype,'jsonb'::regtype,'bytea'::regtype) AND a.attndims=0) THEN RAISE EXCEPTION 'EXIT_CATALOGUE_SCALAR_REQUIRED';END IF;
   projected:=format('to_jsonb(source.%I)',column_rule->>'column');
  ELSIF column_rule->>'handling'='json_leaves' THEN
   leaf_projections:='{}';
   FOR leaf IN SELECT value FROM jsonb_array_elements(column_rule->'paths') value LOOP
    IF jsonb_array_length(leaf) NOT BETWEEN 1 AND 8 OR EXISTS(SELECT FROM jsonb_array_elements_text(leaf) segment WHERE segment ~* '(password|secret|token|private_key|credential|session_cookie)' OR segment IN('__proto__','constructor','prototype')) THEN RAISE EXCEPTION 'EXIT_CATALOGUE_JSON_PATH_REFUSED';END IF;
    leaf_projections:=array_append(leaf_projections,format('jsonb_build_object(''path'',%L::jsonb,''value'',source.%I::jsonb #> %L::text[])',leaf::text,column_rule->>'column',ARRAY(SELECT jsonb_array_elements_text(leaf))::text));
   END LOOP;
   projected:='jsonb_build_array('||array_to_string(leaf_projections,',')||')';
  ELSE RAISE EXCEPTION 'EXIT_CATALOGUE_HANDLING_INVALID';END IF;
  projections:=array_append(projections,format('%L,%s',column_rule->>'column',projected));
 END LOOP;
 PERFORM set_config('ue.exit_catalogue_relation',requested_relation,true);
 EXECUTE format('SELECT coalesce(jsonb_agg(page ORDER BY (page->>''key'') COLLATE "C"),''[]''::jsonb) FROM (SELECT jsonb_build_object(''key'',%s,''content'',jsonb_build_object(%s)) page FROM public.%I source WHERE %s AND($2 IS NULL OR (%s) COLLATE "C">$2 COLLATE "C") ORDER BY (%s) COLLATE "C" LIMIT $3) bounded',key_expression,array_to_string(projections,','),requested_relation,scope_sql,key_expression,key_expression)
  INTO answer USING row_org,after_key,page_size;
 IF EXISTS(SELECT FROM jsonb_array_elements(answer) returned(value) CROSS JOIN jsonb_array_elements(rule->'columns') cr(value) CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN cr.value->>'handling'='json_leaves' THEN returned.value->'content'->(cr.value->>'column') ELSE '[]'::jsonb END) leaf_entry(value) WHERE jsonb_typeof(leaf_entry.value->'value') IN('array','object')) THEN RAISE EXCEPTION 'EXIT_CATALOGUE_JSON_LEAF_NOT_SCALAR';END IF;
 IF octet_length(answer::text)>1048576 OR count_rows>100000 THEN RAISE EXCEPTION 'EXIT_CATALOGUE_PAGE_BOUNDS';END IF;
 PERFORM set_config('ue.exit_catalogue_org',coalesce(prior_org,''),true);PERFORM set_config('ue.exit_catalogue_key',coalesce(prior_key,''),true);PERFORM set_config('ue.exit_catalogue_relation',coalesce(prior_relation,''),true);PERFORM set_config('ue.exit_freeze_lookup',coalesce(prior_lookup,''),true);
 RETURN jsonb_build_object('rows',answer,'totalRows',count_rows);
EXCEPTION WHEN OTHERS THEN
 PERFORM set_config('ue.exit_catalogue_org',coalesce(prior_org,''),true);PERFORM set_config('ue.exit_catalogue_key',coalesce(prior_key,''),true);PERFORM set_config('ue.exit_catalogue_relation',coalesce(prior_relation,''),true);PERFORM set_config('ue.exit_freeze_lookup',coalesce(prior_lookup,''),true);RAISE;
END;`
/** Installation is explicit about the physical source relation list. Never grant
 * to future tables or widen a generic runtime/system role. Root supplies the
 * frozen source catalogue from its shared schema/authority registry.
 */
export function compileExitCatalogueReaderSql(relations:readonly ExitSourceRelation[]){
  if(new Set(relations.map(r=>r.relation)).size!==relations.length||relations.some(r=>!/^public\.[a-z_][a-z0-9_]{0,62}$/.test(r.relation)||r.relation!=='public.'+r.table))throw Error('EXIT_CATALOGUE_SOURCE_RELATIONS_INVALID')
  const role=EXIT_CATALOGUE_READER
  const scoped=relations.filter(r=>r.ownershipPath!==null&&r.table!=='ue_governance_instrument_versions')
  const registry=Object.fromEntries(scoped.map(r=>[r.table,{path:r.ownershipPath,predicate:exitOwnershipPredicate(r.ownershipPath!,'source','$1')}]))
  const body=EXIT_CATALOGUE_PAGE_BODY.replace('__EXIT_CANONICAL_SCOPE_REGISTRY__',JSON.stringify(registry).replaceAll("'","''"))
  return [`DO $closed$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='${role}' AND NOT(rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication)) OR EXISTS(SELECT FROM pg_auth_members e JOIN pg_roles r ON r.oid=e.roleid JOIN pg_roles m ON m.oid=e.member WHERE(r.rolname='${role}' AND m.rolname<>'ue_v2_owner') OR m.rolname='${role}') THEN RAISE EXCEPTION 'EXIT_CATALOGUE_CLOSED_READER_REQUIRED';END IF;END $closed$;`,
    `GRANT USAGE ON SCHEMA public TO ${role};`,
    `GRANT CREATE ON SCHEMA public TO nzila_auth_org_authority_reader;`,
    `CREATE FUNCTION public.ue_exit_classification_current(row_org uuid,target_version uuid,authority_line text) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $exit_classification$${EXIT_CLASSIFICATION_CURRENT_BODY}$exit_classification$;`,
    `ALTER FUNCTION public.ue_exit_classification_current(uuid,uuid,text) OWNER TO nzila_auth_org_authority_reader;`,
    `REVOKE ALL ON FUNCTION public.ue_exit_classification_current(uuid,uuid,text) FROM PUBLIC,union_eyes_runtime,union_eyes_system;`,
    `GRANT EXECUTE ON FUNCTION public.ue_exit_classification_current(uuid,uuid,text) TO union_eyes_runtime,ue_v2_owner,${role},nzila_auth_exit_closure_executor;`,
    `REVOKE CREATE ON SCHEMA public FROM nzila_auth_org_authority_reader;`,
    `GRANT SELECT(id,organization_id,instrument_kind,instrument_key,version,content,content_sha256,approval_request_id,approved_at) ON public.ue_governance_instrument_versions TO ${role};`,
    `CREATE POLICY ue_exit_catalogue_classification ON public.ue_governance_instrument_versions FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_catalogue_org',true),'') AND instrument_kind='policy' AND instrument_key=NULLIF(current_setting('ue.exit_catalogue_key',true),'') AND instrument_key LIKE 'exit-portability.%');`,
    `GRANT CREATE ON SCHEMA public TO ${role};`,
    `CREATE FUNCTION public.ue_exit_grievance_in_scope(target_grievance uuid) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $exit_grievance_scope$${EXIT_GRIEVANCE_SCOPE_BODY}$exit_grievance_scope$;`,
    `ALTER FUNCTION public.ue_exit_grievance_in_scope(uuid) OWNER TO ${role};`,
    `REVOKE ALL ON FUNCTION public.ue_exit_grievance_in_scope(uuid) FROM PUBLIC,union_eyes_runtime,union_eyes_system;`,
    `REVOKE CREATE ON SCHEMA public FROM ${role};`,
    ...scoped.flatMap(relation=>{
      const roots=scoped.filter(root=>root.table===relation.table||root.ownershipPath!.some(edge=>edge.relation===relation.table)).map(root=>`'${root.table}'`).join(',')
      const parentScope=relation.table==='grievance_deadlines'&&relation.ownershipPath!.length===1&&relation.ownershipPath![0].relation==='grievances'
        ?`public.ue_exit_grievance_in_scope(grievance_deadlines.${relation.ownershipPath![0].column})`
        :exitOwnershipPredicate(relation.ownershipPath!,relation.table,"NULLIF(current_setting('ue.exit_catalogue_org',true),'')::uuid")
      return [`GRANT SELECT(${relation.columns.map(c=>c.name).join(',')}) ON TABLE ${relation.relation} TO ${role};`,
       `CREATE POLICY ue_exit_catalogue_scope ON ${relation.relation} FOR SELECT TO ${role} USING(NULLIF(current_setting('ue.exit_catalogue_relation',true),'')=ANY(ARRAY[${roots}]::text[]) AND(current_setting('ue.exit_freeze_lookup',true)='true' OR ${parentScope}));`]
    }),
    `GRANT CREATE ON SCHEMA public TO ${role};`,
    `CREATE FUNCTION public.ue_exit_catalogue_page(row_org uuid,programme uuid,classification uuid,classification_digest text,requested_relation text,after_key text,page_size integer) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $exit_catalogue$${body}$exit_catalogue$;`,
    `ALTER FUNCTION public.ue_exit_catalogue_page(uuid,uuid,uuid,text,text,text,integer) OWNER TO ${role};`,
    `REVOKE ALL ON FUNCTION public.ue_exit_catalogue_page(uuid,uuid,uuid,text,text,text,integer) FROM PUBLIC,union_eyes_runtime,union_eyes_system;`,
    `GRANT EXECUTE ON FUNCTION public.ue_exit_catalogue_page(uuid,uuid,uuid,text,text,text,integer) TO union_eyes_runtime,${role};`,
    `REVOKE CREATE ON SCHEMA public FROM ${role};`].join('\n')
}

/** The count-only reader shares current canonical approval, exact private
 * adopted scope and physical shape validation. It has no JSON/plaintext row
 * projection and reports a cap instead of claiming a whole-estate zero.
 */
export const EXIT_CATALOGUE_CENSUS_BODY=`
DECLARE page jsonb;
BEGIN
 page:=public.ue_exit_catalogue_page(row_org,programme,classification,classification_digest,requested_relation,NULL::text,0);
 RETURN jsonb_build_object('relation',requested_relation,'count',(page->>'totalRows')::integer,'capped',(page->>'capped')::boolean,'coverage',page->>'coverage','classificationVersionId',classification,'classificationSha256',classification_digest);
END;`
export function compileExitCatalogueCensusSql(){return `
GRANT CREATE ON SCHEMA public TO ${EXIT_CATALOGUE_READER};
CREATE FUNCTION public.ue_exit_catalogue_census(row_org uuid,programme uuid,classification uuid,classification_digest text,requested_relation text) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $exit_census$${EXIT_CATALOGUE_CENSUS_BODY}$exit_census$;
ALTER FUNCTION public.ue_exit_catalogue_census(uuid,uuid,uuid,text,text) OWNER TO ${EXIT_CATALOGUE_READER};
REVOKE ALL ON FUNCTION public.ue_exit_catalogue_census(uuid,uuid,uuid,text,text) FROM PUBLIC,union_eyes_runtime,union_eyes_system;
GRANT EXECUTE ON FUNCTION public.ue_exit_catalogue_census(uuid,uuid,uuid,text,text) TO union_eyes_runtime;
REVOKE CREATE ON SCHEMA public FROM ${EXIT_CATALOGUE_READER};
`}
