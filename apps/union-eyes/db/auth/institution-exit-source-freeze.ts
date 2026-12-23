import {EXIT_AUTH_METADATA_FREEZE_SOURCES} from './institution-exit-auth-metadata'
import { EXIT_DENIAL_ROW_SQL } from '../../lib/tenant-exit/access-surfaces'
import type { ExitSourceRelation } from './institution-exit-source-relations'
import { EXIT_CATALOGUE_READER } from './institution-exit-catalogue-reader'
/** A durable, exact organization freeze creates a stable relational snapshot
 * across separately committed capture checkpoints. Other organizations keep
 * writing. Every covered writer takes the same transaction lock before DML.
 * Cancellation releases the fence; a replacement classification cannot reuse it.
 */
export function compileExitSourceFreezeSql(relations:readonly ExitSourceRelation[],options:{includeAuthMetadata?:boolean}={}){
  if(relations.some(r=>!/^public\.[a-z_][a-z0-9_]{0,62}$/.test(r.relation)||r.relation!=='public.'+r.table))throw Error('EXIT_FREEZE_SOURCE_RELATIONS_INVALID')
  const role=EXIT_CATALOGUE_READER
  const scoped=relations.filter(r=>r.ownershipPath!==null&&!r.table.startsWith('ue_tenant_exit_')&&!['audit_logs','ue_governance_instrument_versions','ue_authority_approval_requests','ue_authority_approval_decisions'].includes(r.table))
  const registry=Object.fromEntries(scoped.map(r=>{
   const path=r.ownershipPath!
   const joins=path.map((edge,index)=>`JOIN public.${edge.relation} exit_parent_${index} ON exit_parent_${index}.${edge.referencedColumn}=${index?`exit_parent_${index-1}`:'source'}.${edge.column}`).join(' ')
   return [r.table,{dependencies:[r.table,...path.map(e=>e.relation)],lookup:`SELECT ${path.length?`exit_parent_${path.length-1}`:'source'}.organization_id FROM jsonb_populate_record(NULL::public.${r.table},$1) source ${joins}`}]
  }))
  for(const source of EXIT_AUTH_METADATA_FREEZE_SOURCES)registry[source.identity]={dependencies:source.dependencies,lookup:source.lookup}
  const literal=JSON.stringify(registry).replaceAll("'","''")
  return `CREATE TABLE public.ue_tenant_exit_source_freezes(organization_id uuid PRIMARY KEY,programme_id uuid NOT NULL,classification_id uuid NOT NULL,classification_sha256 text NOT NULL,
    relations text[] NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),FOREIGN KEY(programme_id) REFERENCES public.ue_tenant_exit_programmes(id));
ALTER TABLE public.ue_tenant_exit_source_freezes OWNER TO ue_v2_owner;
ALTER TABLE public.ue_tenant_exit_source_freezes ENABLE ROW LEVEL SECURITY;ALTER TABLE public.ue_tenant_exit_source_freezes FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ue_tenant_exit_source_freezes FROM PUBLIC,union_eyes_runtime,union_eyes_system;
GRANT SELECT,INSERT ON public.ue_tenant_exit_source_freezes TO ${role};
GRANT UPDATE(programme_id,classification_id,classification_sha256,relations,created_at) ON public.ue_tenant_exit_source_freezes TO ${role};
CREATE POLICY ue_exit_freeze_reader ON public.ue_tenant_exit_source_freezes TO ${role} USING(true) WITH CHECK(organization_id=NULLIF(current_setting('app.current_org_id',true),'')::uuid);
GRANT SELECT(id,organization_id,phase) ON public.ue_tenant_exit_programmes TO ${role};
CREATE POLICY ue_exit_freeze_programme_reader ON public.ue_tenant_exit_programmes FOR SELECT TO ${role} USING(true);
GRANT CREATE ON SCHEMA public TO ${role};
CREATE FUNCTION public.ue_exit_begin_source_freeze(row_org uuid,programme uuid,classification uuid,classification_digest text) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $begin$
DECLARE v record; prior record; targets text[]; registry jsonb:='${literal}'::jsonb;old_org text:=current_setting('ue.exit_catalogue_org',true);old_key text:=current_setting('ue.exit_catalogue_key',true);
BEGIN
 IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN RAISE EXCEPTION 'EXIT_FREEZE_READ_COMMITTED_REQUIRED' USING ERRCODE='40001';END IF;
 IF coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user)<>'union_eyes_runtime' OR row_org IS DISTINCT FROM NULLIF(current_setting('app.current_org_id',true),'')::uuid
  OR public.ue_tenant_exit_current_authority(row_org,programme,NULL) IS NOT TRUE OR public.ue_exit_classification_current(row_org,classification,NULL) IS NOT TRUE THEN RAISE EXCEPTION 'EXIT_FREEZE_CURRENT_AUTHORITY_REQUIRED';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ue.exit.freeze.org:'||row_org::text,0));
 PERFORM set_config('ue.exit_catalogue_org',row_org::text,true);PERFORM set_config('ue.exit_catalogue_key','exit-portability.'||programme::text,true);
 SELECT id,content,content_sha256 INTO v FROM public.ue_governance_instrument_versions WHERE organization_id=row_org AND instrument_kind='policy' AND instrument_key='exit-portability.'||programme::text AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1;
 IF NOT FOUND OR v.id<>classification OR v.content_sha256<>classification_digest OR v.content->>'schema'<>'ue.exit-institution-classification.v1' OR v.content->>'state'<>'active' OR v.content->>'capturePrincipalId' IS DISTINCT FROM NULLIF(current_setting('app.current_user_id',true),'') THEN RAISE EXCEPTION 'EXIT_FREEZE_CURRENT_CLASSIFICATION_REQUIRED';END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(v.content->'relations') value WHERE value->>'disposition'='portable' AND NOT(registry ? (value->>'relation'))) THEN RAISE EXCEPTION 'EXIT_FREEZE_CANONICAL_SCOPE_REQUIRED';END IF;
 SELECT array_agg(DISTINCT dep.dependency ORDER BY dep.dependency) INTO targets FROM jsonb_array_elements(v.content->'relations') relation_rule(value) CROSS JOIN LATERAL jsonb_array_elements_text(registry->(relation_rule.value->>'relation')->'dependencies') dep(dependency) WHERE relation_rule.value->>'disposition'='portable';
 IF targets IS NULL AND EXISTS(SELECT FROM jsonb_array_elements(coalesce(v.content->'documents','[]'::jsonb)) value WHERE value->>'disposition'='portable') THEN targets:='{}'::text[];END IF;
 IF targets IS NULL OR cardinality(targets)>2000 OR EXISTS(SELECT FROM unnest(targets) t WHERE t !~ '^[a-z_][a-z0-9_]{0,62}$' AND t NOT IN(${EXIT_AUTH_METADATA_FREEZE_SOURCES.map(source=>`'${source.identity}'`).join(',')}) OR t LIKE 'ue_tenant_exit_%' OR t IN('audit_logs','ue_governance_instrument_versions','ue_authority_approval_requests','ue_authority_approval_decisions')) THEN RAISE EXCEPTION 'EXIT_FREEZE_RELATION_SCOPE_INVALID';END IF;
 SELECT * INTO prior FROM public.ue_tenant_exit_source_freezes WHERE organization_id=row_org;
 IF FOUND THEN
  IF prior.programme_id<>programme OR prior.classification_id<>classification OR prior.classification_sha256<>classification_digest OR prior.relations<>targets THEN
   IF NOT EXISTS(SELECT FROM public.ue_tenant_exit_programmes p WHERE p.organization_id=row_org AND p.id=prior.programme_id AND p.phase='cancelled') THEN RAISE EXCEPTION 'EXIT_FREEZE_CONFLICT';END IF;
   UPDATE public.ue_tenant_exit_source_freezes f SET programme_id=programme,classification_id=classification,classification_sha256=classification_digest,relations=targets,created_at=clock_timestamp()
    WHERE f.organization_id=row_org AND f.programme_id=prior.programme_id AND f.classification_id=prior.classification_id AND f.classification_sha256=prior.classification_sha256
     AND EXISTS(SELECT FROM public.ue_tenant_exit_programmes p WHERE p.organization_id=row_org AND p.id=prior.programme_id AND p.phase='cancelled');
   IF NOT FOUND THEN RAISE EXCEPTION 'EXIT_FREEZE_REPLACEMENT_CHANGED_RETRY' USING ERRCODE='40001';END IF;
  END IF;
 ELSE INSERT INTO public.ue_tenant_exit_source_freezes(organization_id,programme_id,classification_id,classification_sha256,relations) VALUES(row_org,programme,classification,classification_digest,targets);END IF;
 PERFORM set_config('ue.exit_catalogue_org',coalesce(old_org,''),true);PERFORM set_config('ue.exit_catalogue_key',coalesce(old_key,''),true);RETURN true;
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.exit_catalogue_org',coalesce(old_org,''),true);PERFORM set_config('ue.exit_catalogue_key',coalesce(old_key,''),true);RAISE;
END;$begin$;
ALTER FUNCTION public.ue_exit_begin_source_freeze(uuid,uuid,uuid,text) OWNER TO ${role};
REVOKE ALL ON FUNCTION public.ue_exit_begin_source_freeze(uuid,uuid,uuid,text) FROM PUBLIC,union_eyes_runtime,union_eyes_system;
GRANT EXECUTE ON FUNCTION public.ue_exit_begin_source_freeze(uuid,uuid,uuid,text) TO union_eyes_runtime;
CREATE FUNCTION public.ue_exit_source_freeze_write_guard() RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $freeze$
DECLARE row_org uuid;old_org uuid;row_orgs uuid[];rechecked_org uuid;rechecked_old_org uuid;rechecked_orgs uuid[];lookup_rows bigint;denial boolean:=false;registry jsonb:='${literal}'::jsonb;lookup_sql text;
 source_identity text:=CASE WHEN TG_TABLE_SCHEMA='public' THEN TG_TABLE_NAME ELSE TG_TABLE_SCHEMA||'.'||TG_TABLE_NAME END;prior_relation text:=current_setting('ue.exit_catalogue_relation',true);prior_lookup text:=current_setting('ue.exit_freeze_lookup',true);
BEGIN
 IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN RAISE EXCEPTION 'EXIT_FREEZE_READ_COMMITTED_REQUIRED' USING ERRCODE='40001';END IF;
 lookup_sql:=registry->source_identity->>'lookup';
 IF lookup_sql IS NULL THEN RAISE EXCEPTION 'EXIT_FREEZE_CANONICAL_SOURCE_REQUIRED';END IF;
 PERFORM set_config('ue.exit_catalogue_relation',source_identity,true);PERFORM set_config('ue.exit_freeze_lookup','true',true);
 IF TG_OP<>'DELETE' THEN EXECUTE lookup_sql INTO row_org USING to_jsonb(NEW);GET DIAGNOSTICS lookup_rows=ROW_COUNT;IF lookup_rows<>1 THEN RAISE EXCEPTION 'EXIT_FREEZE_OWNERSHIP_PATH_UNAVAILABLE_RETRY' USING ERRCODE='40001';END IF;END IF;
 IF TG_OP<>'INSERT' THEN EXECUTE lookup_sql INTO old_org USING to_jsonb(OLD);GET DIAGNOSTICS lookup_rows=ROW_COUNT;IF lookup_rows<>1 THEN RAISE EXCEPTION 'EXIT_FREEZE_OWNERSHIP_PATH_UNAVAILABLE_RETRY' USING ERRCODE='40001';END IF;END IF;
 SELECT array_agg(DISTINCT value ORDER BY value) INTO row_orgs FROM unnest(ARRAY[row_org,old_org]) value WHERE value IS NOT NULL;
 PERFORM set_config('ue.exit_catalogue_relation',coalesce(prior_relation,''),true);PERFORM set_config('ue.exit_freeze_lookup',coalesce(prior_lookup,''),true);
 -- Every unresolved root and indirect owner takes this gate before any org
 -- lock. A NULL-to-owned ancestor move needs the same gate, so global rows
 -- remain writable without allowing an unfenced transition into an org.
 IF(TG_OP<>'DELETE' AND row_org IS NULL) OR(TG_OP<>'INSERT' AND old_org IS NULL) THEN PERFORM pg_advisory_xact_lock(hashtextextended('ue.exit.freeze.unattributed',0));END IF;
 -- Ordinary writers share the org lock and only exclude freeze begin. An owner move keeps it exclusively in both orgs.
 IF TG_OP='UPDATE' AND row_org IS DISTINCT FROM old_org THEN PERFORM pg_advisory_xact_lock(hashtextextended('ue.exit.freeze.org:'||value::text,0)) FROM unnest(row_orgs) value ORDER BY value;
 ELSE PERFORM pg_advisory_xact_lock_shared(hashtextextended('ue.exit.freeze.org:'||value::text,0)) FROM unnest(row_orgs) value ORDER BY value;END IF;
 -- VOLATILE READ COMMITTED SPI queries obtain current snapshots after waiting.
 -- Never add a newly discovered org lock out of order; retry the entire DML.
 PERFORM set_config('ue.exit_catalogue_relation',source_identity,true);PERFORM set_config('ue.exit_freeze_lookup','true',true);
 IF TG_OP<>'DELETE' THEN EXECUTE lookup_sql INTO rechecked_org USING to_jsonb(NEW);GET DIAGNOSTICS lookup_rows=ROW_COUNT;IF lookup_rows<>1 THEN RAISE EXCEPTION 'EXIT_FREEZE_OWNERSHIP_PATH_UNAVAILABLE_RETRY' USING ERRCODE='40001';END IF;END IF;
 IF TG_OP<>'INSERT' THEN EXECUTE lookup_sql INTO rechecked_old_org USING to_jsonb(OLD);GET DIAGNOSTICS lookup_rows=ROW_COUNT;IF lookup_rows<>1 THEN RAISE EXCEPTION 'EXIT_FREEZE_OWNERSHIP_PATH_UNAVAILABLE_RETRY' USING ERRCODE='40001';END IF;END IF;
 SELECT array_agg(DISTINCT value ORDER BY value) INTO rechecked_orgs FROM unnest(ARRAY[rechecked_org,rechecked_old_org]) value WHERE value IS NOT NULL;
 PERFORM set_config('ue.exit_catalogue_relation',coalesce(prior_relation,''),true);PERFORM set_config('ue.exit_freeze_lookup',coalesce(prior_lookup,''),true);
 IF row_orgs IS DISTINCT FROM rechecked_orgs OR row_org IS DISTINCT FROM rechecked_org OR old_org IS DISTINCT FROM rechecked_old_org THEN RAISE EXCEPTION 'EXIT_FREEZE_OWNERSHIP_CHANGED_RETRY' USING ERRCODE='40001';END IF;
 row_org:=coalesce(rechecked_org,rechecked_old_org);
 IF EXISTS(SELECT FROM public.ue_tenant_exit_source_freezes f JOIN public.ue_tenant_exit_programmes p ON p.organization_id=f.organization_id AND p.id=f.programme_id
  WHERE f.organization_id=ANY(row_orgs) AND source_identity=ANY(f.relations) AND p.phase<>'cancelled') THEN
  IF TG_OP='UPDATE' AND cardinality(row_orgs)=1 AND to_regclass('public.ue_tenant_exit_closure_capabilities') IS NOT NULL THEN
   IF EXISTS(SELECT FROM public.ue_tenant_exit_closure_capabilities cap JOIN public.ue_tenant_exit_source_freezes f ON f.organization_id=cap.organization_id AND f.programme_id=cap.programme_id
    WHERE cap.organization_id=row_org AND cap.mint_xid=pg_current_xact_id()::text AND cap.actor_user_id=NULLIF(current_setting('app.current_user_id',true),'') AND cap.consumed_at IS NULL AND cap.expires_at>clock_timestamp()) THEN
    denial:=CASE WHEN TG_TABLE_SCHEMA='user_management' AND TG_TABLE_NAME='organization_users' THEN (to_jsonb(NEW)-ARRAY['is_active','updated_at'] IS NOT DISTINCT FROM to_jsonb(OLD)-ARRAY['is_active','updated_at']) AND to_jsonb(NEW)->>'is_active' IS NOT DISTINCT FROM 'false' ELSE ${EXIT_DENIAL_ROW_SQL} END;
   END IF;
  END IF;
  IF NOT coalesce(denial,false) THEN RAISE EXCEPTION 'EXIT_INSTITUTION_SOURCE_FROZEN' USING ERRCODE='55000';END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD;ELSE RETURN NEW;END IF;
EXCEPTION WHEN OTHERS THEN
 PERFORM set_config('ue.exit_catalogue_relation',coalesce(prior_relation,''),true);PERFORM set_config('ue.exit_freeze_lookup',coalesce(prior_lookup,''),true);RAISE;
END;$freeze$;
ALTER FUNCTION public.ue_exit_source_freeze_write_guard() OWNER TO ${role};
REVOKE ALL ON FUNCTION public.ue_exit_source_freeze_write_guard() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
REVOKE CREATE ON SCHEMA public FROM ${role};
${scoped.map(relation=>`CREATE TRIGGER zz_ue_exit_source_freeze BEFORE INSERT OR UPDATE OR DELETE ON ${relation.relation} FOR EACH ROW EXECUTE FUNCTION public.ue_exit_source_freeze_write_guard();`).join('\n')}
${options.includeAuthMetadata===false?'':EXIT_AUTH_METADATA_FREEZE_SOURCES.map(source=>`CREATE TRIGGER zz_ue_exit_source_freeze BEFORE INSERT OR UPDATE OR DELETE ON ${source.relation} FOR EACH ROW EXECUTE FUNCTION public.ue_exit_source_freeze_write_guard();`).join('\n')}
`}
