import { creatorAdminEdgeSql } from './closed-role-membership'
import type { SqlExecutor } from '@/lib/authority/store/executor'

export const EXIT_PORTABILITY_PRIVATE_PREFIX = 'exit-portability.'
export const EXIT_PORTABILITY_PRIVATE_POLICY = 'ue_exit_portability_private_history'
export const EXIT_PORTABILITY_SYSTEM_POLICY = 'ue_exit_portability_system_history_deny'
export const EXIT_PORTABILITY_PRIVATE_SCOPE = ['public.ue_governance_instrument_versions', 'public.ue_authority_approval_requests'] as const
export const EXIT_PORTABILITY_READER = 'nzila_auth_org_authority_reader'
export const EXIT_PORTABILITY_VERSION_GUARD = 'ue_exit_portability_version_guard'
export const EXIT_PORTABILITY_VERSION_ARGUMENTS = 'row_org uuid, programme uuid, candidate uuid, digest text, operation text'
export const EXIT_PORTABILITY_VERSION_SIGNATURE = 'public.ue_exit_portability_version_guard(uuid,uuid,uuid,text,text)'
export const EXIT_PORTABILITY_FENCE = 'ue_exit_portability_private_fence'
export const EXIT_PORTABILITY_KERNEL_LINK = 'ue_exit_portability_kernel_link'
const actorClause = (alias: string) => `(${alias}.authored_by=actor OR ${alias}.content->>'capturePrincipalId'=actor OR ${alias}.approved_by=actor
  OR EXISTS(SELECT FROM public.ue_authority_approval_requests r WHERE r.organization_id=${alias}.organization_id
    AND r.id=${alias}.approval_request_id AND r.subject_type='instrument_version' AND r.subject_id=${alias}.id
    AND r.proposed_by::text=${alias}.authored_by AND r.subject_author_id::text=${alias}.authored_by
    AND r.status IN('open','satisfied') AND actor=ANY(r.named_approver_ids::text[])
    AND actor<>${alias}.authored_by AND actor IS DISTINCT FROM ${alias}.content->>'capturePrincipalId'))`
export const EXIT_PORTABILITY_VERSION_BODY = `
DECLARE caller text:=coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user);
 actor text:=nullif(current_setting('app.current_user_id',true),''); target_key text;
 old_org text:=current_setting('ue.exit_portability_private_org',true);
 old_key text:=current_setting('ue.exit_portability_private_key',true);
 answer boolean:=false;
BEGIN
 IF caller<>'union_eyes_runtime' OR actor IS NULL OR row_org IS NULL OR programme IS NULL
  OR user_management.auth_business_org_authorized(row_org,NULL::text[]) IS NOT TRUE
  OR operation NOT IN('current','approve','append_visible_history','handover_read') THEN RETURN false; END IF;
 target_key:='exit-portability.'||programme::text;
 PERFORM set_config('ue.exit_portability_private_org',row_org::text,true);
 PERFORM set_config('ue.exit_portability_private_key',target_key,true);
 IF operation='append_visible_history' THEN
  IF candidate IS NOT NULL OR digest IS NOT NULL THEN answer:=false;
  ELSE
   SELECT NOT EXISTS(SELECT FROM public.ue_governance_instrument_versions v
    WHERE v.organization_id=row_org AND v.instrument_kind='policy' AND v.instrument_key=target_key
      AND ${actorClause('v')} IS NOT TRUE) INTO answer;
  END IF;
  IF NOT coalesce(answer,false) THEN
   IF NOT coalesce(answer,false) AND to_regprocedure('public.ue_private_author_transition_allowed(uuid,text,uuid,text,text)') IS NOT NULL THEN
    SELECT public.ue_private_author_transition_allowed(row_org,target_key,latest.id,latest.content_sha256,'append') INTO answer
     FROM public.ue_governance_instrument_versions latest WHERE latest.organization_id=row_org AND latest.instrument_key=target_key ORDER BY latest.version DESC LIMIT 1;
   END IF;
  END IF;
 ELSIF operation='handover_read' THEN
  IF to_regprocedure('public.ue_private_author_transition_allowed(uuid,text,uuid,text,text)') IS NOT NULL THEN
   answer:=public.ue_private_author_transition_allowed(row_org,target_key,candidate,digest,'read');
  END IF;
 ELSIF operation='current' AND candidate IS NULL AND digest IS NULL THEN
  answer:=NOT EXISTS(SELECT FROM public.ue_governance_instrument_versions v WHERE v.organization_id=row_org
    AND v.instrument_kind='policy' AND v.instrument_key=target_key AND v.approved_at IS NOT NULL);
 ELSIF candidate IS NOT NULL AND digest ~ '^[0-9a-f]{64}$' THEN
  SELECT EXISTS(SELECT FROM public.ue_governance_instrument_versions v WHERE v.organization_id=row_org
    AND v.instrument_kind='policy' AND v.instrument_key=target_key AND v.id=candidate AND v.content_sha256=digest
    AND (${actorClause('v')} OR public.ue_exit_portability_version_guard(row_org,programme,v.id,v.content_sha256,'handover_read'))
    AND ((operation='current' AND v.approved_at IS NOT NULL AND v.version=(SELECT max(newer.version)
      FROM public.ue_governance_instrument_versions newer WHERE newer.organization_id=row_org
      AND newer.instrument_kind='policy' AND newer.instrument_key=target_key AND newer.approved_at IS NOT NULL))
     OR (operation='approve' AND v.approved_at IS NULL AND NOT EXISTS(SELECT FROM public.ue_governance_instrument_versions newer
      WHERE newer.organization_id=row_org AND newer.instrument_kind='policy' AND newer.instrument_key=target_key
      AND newer.approved_at IS NOT NULL AND newer.version>v.version)))) INTO answer;
 END IF;
 PERFORM set_config('ue.exit_portability_private_org',coalesce(old_org,''),true);
 PERFORM set_config('ue.exit_portability_private_key',coalesce(old_key,''),true);
 RETURN coalesce(answer,false);
EXCEPTION WHEN OTHERS THEN
 PERFORM set_config('ue.exit_portability_private_org',coalesce(old_org,''),true);
 PERFORM set_config('ue.exit_portability_private_key',coalesce(old_key,''),true);
 RAISE;
END;`
export const EXIT_PORTABILITY_READER_EXPRESSION = `instrument_kind='policy' AND instrument_key LIKE 'exit-portability.%'
 AND organization_id::text=NULLIF(current_setting('ue.exit_portability_private_org',true),'')
 AND instrument_key=NULLIF(current_setting('ue.exit_portability_private_key',true),'')`
export const EXIT_PORTABILITY_APPROVAL_READER_EXPRESSION = `subject_type='instrument_version'
 AND organization_id::text=NULLIF(current_setting('ue.exit_portability_private_org',true),'')
 AND id IN(SELECT scoped.approval_request_id FROM public.ue_governance_instrument_versions scoped
  WHERE scoped.organization_id=ue_authority_approval_requests.organization_id AND scoped.instrument_kind='policy'
   AND scoped.instrument_key=NULLIF(current_setting('ue.exit_portability_private_key',true),'')
   AND scoped.instrument_key LIKE 'exit-portability.%')`
export const EXIT_PORTABILITY_PRIVATE_EXPRESSION = `
instrument_key NOT LIKE 'exit-portability.%' OR (
  current_user::text='union_eyes_runtime'::text
  AND user_management.auth_business_org_authorized(organization_id,NULL::text[])
  AND (
    authored_by=NULLIF(current_setting('app.current_user_id',true),'')
    OR content->>'capturePrincipalId'=NULLIF(current_setting('app.current_user_id',true),'')
    OR approved_by=NULLIF(current_setting('app.current_user_id',true),'')
    OR public.ue_exit_portability_version_guard(organization_id,split_part(instrument_key,'.',2)::uuid,id,content_sha256,'handover_read')
    OR EXISTS(SELECT 1 FROM public.ue_authority_approval_requests r
      WHERE r.organization_id=ue_governance_instrument_versions.organization_id
        AND r.id=ue_governance_instrument_versions.approval_request_id
        AND r.subject_type='instrument_version' AND r.subject_id=ue_governance_instrument_versions.id
        AND r.proposed_by::text=ue_governance_instrument_versions.authored_by
        AND r.subject_author_id::text=ue_governance_instrument_versions.authored_by
        AND r.status IN('open','satisfied')
        AND NULLIF(current_setting('app.current_user_id',true),'')=ANY(r.named_approver_ids::text[])
        AND NULLIF(current_setting('app.current_user_id',true),'')<>ue_governance_instrument_versions.authored_by
        AND NULLIF(current_setting('app.current_user_id',true),'') IS DISTINCT FROM ue_governance_instrument_versions.content->>'capturePrincipalId')
  )
)`

/** Additive privacy only. No role, table/column grant, generic policy or record is
 * changed. A missing canonical session predicate/source owner refuses install.
 */
export function compileExitPortabilityPrivacySql() {
  return `DO $portability_privacy$ BEGIN
    IF NOT EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname='ue_governance_instrument_versions' AND c.relkind='r'
        AND c.relrowsecurity AND c.relforcerowsecurity AND pg_get_userbyid(c.relowner)='ue_v2_owner')
      OR to_regprocedure('user_management.auth_business_org_authorized(uuid,text[])') IS NULL
      OR to_regclass('public.ue_authority_approval_requests') IS NULL
      THEN RAISE EXCEPTION 'EXIT_PORTABILITY_CANONICAL_PRIVATE_PREREQUISITES_REQUIRED'; END IF;
    IF EXISTS(SELECT FROM pg_policy WHERE polrelid='public.ue_governance_instrument_versions'::regclass
      AND polname IN('${EXIT_PORTABILITY_PRIVATE_POLICY}','${EXIT_PORTABILITY_SYSTEM_POLICY}'))
      THEN RAISE EXCEPTION 'EXIT_PORTABILITY_EXISTING_PRIVATE_POLICY_REQUIRES_RECONCILIATION'; END IF;
  END $portability_privacy$;
  DO $portability_reader$ BEGIN
    IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='${EXIT_PORTABILITY_READER}'
      AND NOT(rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication))
      OR has_schema_privilege('${EXIT_PORTABILITY_READER}','public','CREATE')
      OR has_schema_privilege('${EXIT_PORTABILITY_READER}','public','USAGE WITH GRANT OPTION')
      OR EXISTS(SELECT FROM pg_auth_members edge JOIN pg_roles reader ON reader.oid=edge.roleid JOIN pg_roles member ON member.oid=edge.member
        WHERE (reader.rolname='${EXIT_PORTABILITY_READER}' AND member.rolname<>'ue_v2_owner') OR member.rolname='${EXIT_PORTABILITY_READER}')
      OR NOT has_schema_privilege('${EXIT_PORTABILITY_READER}','public','USAGE')
      OR NOT has_function_privilege('${EXIT_PORTABILITY_READER}','user_management.auth_business_org_authorized(uuid,text[])','EXECUTE')
      OR has_table_privilege('${EXIT_PORTABILITY_READER}','public.ue_governance_instrument_versions','SELECT')
      OR has_table_privilege('${EXIT_PORTABILITY_READER}','public.ue_authority_approval_requests','SELECT')
      THEN RAISE EXCEPTION 'EXIT_PORTABILITY_EXISTING_CLOSED_READER_REQUIRED'; END IF;
    IF EXISTS(SELECT FROM unnest(ARRAY['id','organization_id','instrument_kind','instrument_key','version','content','content_sha256','authored_by','approved_by','approved_at','approval_request_id']) col
      WHERE NOT has_column_privilege('${EXIT_PORTABILITY_READER}','public.ue_governance_instrument_versions',col,'SELECT'))
      OR EXISTS(SELECT FROM unnest(ARRAY['id','organization_id','subject_type','subject_id','status','named_approver_ids','proposed_by','subject_author_id']) col
      WHERE NOT has_column_privilege('${EXIT_PORTABILITY_READER}','public.ue_authority_approval_requests',col,'SELECT'))
      THEN RAISE EXCEPTION 'EXIT_PORTABILITY_EXISTING_COLUMN_GRANTS_REQUIRED'; END IF;
    IF EXISTS(SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
      AND p.proname IN('${EXIT_PORTABILITY_VERSION_GUARD}','${EXIT_PORTABILITY_FENCE}','${EXIT_PORTABILITY_KERNEL_LINK}'))
      THEN RAISE EXCEPTION 'EXIT_PORTABILITY_EXISTING_HELPER_REQUIRES_RECONCILIATION'; END IF;
  END $portability_reader$;
  CREATE POLICY ue_exit_portability_private_reader ON public.ue_governance_instrument_versions
    FOR SELECT TO ${EXIT_PORTABILITY_READER} USING(${EXIT_PORTABILITY_READER_EXPRESSION});
  CREATE POLICY ue_exit_portability_private_approval_reader ON public.ue_authority_approval_requests
    FOR SELECT TO ${EXIT_PORTABILITY_READER} USING(${EXIT_PORTABILITY_APPROVAL_READER_EXPRESSION});
  GRANT CREATE ON SCHEMA public TO ${EXIT_PORTABILITY_READER};
  CREATE FUNCTION public.${EXIT_PORTABILITY_VERSION_GUARD}(${EXIT_PORTABILITY_VERSION_ARGUMENTS}) RETURNS boolean
    LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $portability_reader$${EXIT_PORTABILITY_VERSION_BODY}$portability_reader$;
  ALTER FUNCTION ${EXIT_PORTABILITY_VERSION_SIGNATURE} OWNER TO ${EXIT_PORTABILITY_READER};
  REVOKE ALL ON FUNCTION ${EXIT_PORTABILITY_VERSION_SIGNATURE} FROM PUBLIC,union_eyes_runtime,union_eyes_system;
  GRANT EXECUTE ON FUNCTION ${EXIT_PORTABILITY_VERSION_SIGNATURE} TO union_eyes_runtime;
  REVOKE CREATE ON SCHEMA public FROM ${EXIT_PORTABILITY_READER};
  CREATE POLICY ${EXIT_PORTABILITY_PRIVATE_POLICY} ON public.ue_governance_instrument_versions
    AS RESTRICTIVE FOR SELECT TO union_eyes_runtime
    USING(${EXIT_PORTABILITY_PRIVATE_EXPRESSION});
  CREATE POLICY ${EXIT_PORTABILITY_SYSTEM_POLICY} ON public.ue_governance_instrument_versions
    AS RESTRICTIVE FOR SELECT TO union_eyes_system USING(instrument_key NOT LIKE 'exit-portability.%');
  CREATE FUNCTION public.${EXIT_PORTABILITY_FENCE}() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog
    AS $portability_fence$${EXIT_PORTABILITY_FENCE_BODY}$portability_fence$;
  ALTER FUNCTION public.${EXIT_PORTABILITY_FENCE}() OWNER TO ue_v2_owner;
  REVOKE ALL ON FUNCTION public.${EXIT_PORTABILITY_FENCE}() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
  CREATE TRIGGER ${EXIT_PORTABILITY_FENCE} BEFORE INSERT OR UPDATE ON public.ue_governance_instrument_versions
    FOR EACH ROW EXECUTE FUNCTION public.${EXIT_PORTABILITY_FENCE}();
  CREATE FUNCTION public.${EXIT_PORTABILITY_KERNEL_LINK}() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog
    AS $portability_kernel$${EXIT_PORTABILITY_KERNEL_LINK_BODY}$portability_kernel$;
  ALTER FUNCTION public.${EXIT_PORTABILITY_KERNEL_LINK}() OWNER TO ue_v2_owner;
  REVOKE ALL ON FUNCTION public.${EXIT_PORTABILITY_KERNEL_LINK}() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
  CREATE CONSTRAINT TRIGGER ${EXIT_PORTABILITY_KERNEL_LINK} AFTER INSERT OR UPDATE ON public.ue_governance_instrument_versions
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.${EXIT_PORTABILITY_KERNEL_LINK}();`
}

export const EXIT_PORTABILITY_PRIVACY_CATALOG_QUERY = `SELECT pg_get_userbyid(c.relowner) AS owner,
  c.relrowsecurity,c.relforcerowsecurity,p.polname,p.polcmd,p.polpermissive,
  ARRAY(SELECT CASE WHEN role=0 THEN 'PUBLIC'::text ELSE pg_get_userbyid(role)::text END
    FROM unnest(p.polroles) role ORDER BY 1) AS roles,
  pg_get_expr(p.polqual,p.polrelid) AS using,pg_get_expr(p.polwithcheck,p.polrelid) AS check,
  (SELECT jsonb_build_object('name',sp.polname,'command',sp.polcmd,'permissive',sp.polpermissive,
    'roles',ARRAY(SELECT pg_get_userbyid(role)::text FROM unnest(sp.polroles) role ORDER BY 1),
    'using',pg_get_expr(sp.polqual,sp.polrelid),'check',pg_get_expr(sp.polwithcheck,sp.polrelid))
    FROM pg_policy sp WHERE sp.polrelid=c.oid AND sp.polname='${EXIT_PORTABILITY_SYSTEM_POLICY}') AS system_policy,
  (SELECT jsonb_agg(jsonb_build_object('table',owned.relname,'name',rp.polname,'command',rp.polcmd,'permissive',rp.polpermissive,
    'roles',ARRAY(SELECT pg_get_userbyid(role)::text FROM unnest(rp.polroles) role ORDER BY 1),
    'using',pg_get_expr(rp.polqual,rp.polrelid),'check',pg_get_expr(rp.polwithcheck,rp.polrelid)) ORDER BY owned.relname)
    FROM pg_policy rp JOIN pg_class owned ON owned.oid=rp.polrelid JOIN pg_namespace ns ON ns.oid=owned.relnamespace
    WHERE ns.nspname='public' AND ((owned.relname='ue_governance_instrument_versions' AND rp.polname='ue_exit_portability_private_reader')
      OR(owned.relname='ue_authority_approval_requests' AND rp.polname='ue_exit_portability_private_approval_reader'))) AS reader_policies,
  (SELECT jsonb_agg(jsonb_build_object('name',f.proname,'body',f.prosrc,'owner',pg_get_userbyid(f.proowner),
    'args',pg_get_function_identity_arguments(f.oid),'returns',f.prorettype::regtype::text,'definer',f.prosecdef,
    'config',f.proconfig,'volatile',f.provolatile,'parallel',f.proparallel,'leakproof',f.proleakproof,'set',f.proretset,
    'strict',f.proisstrict,'language',l.lanname,'defaults',f.pronargdefaults,
    'kind',f.prokind,'cost',f.procost,'rows',f.prorows,'support',f.prosupport::text,'argmodes',f.proargmodes,'argnames',f.proargnames,
    'callers',ARRAY(SELECT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END::text
      FROM aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a WHERE a.privilege_type='EXECUTE' ORDER BY 1),
    'no_grant_options',NOT EXISTS(SELECT FROM aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a WHERE a.is_grantable AND a.grantee<>f.proowner)) ORDER BY f.proname)
    FROM pg_proc f JOIN pg_namespace ns ON ns.oid=f.pronamespace JOIN pg_language l ON l.oid=f.prolang
    WHERE ns.nspname='public' AND f.proname IN('${EXIT_PORTABILITY_VERSION_GUARD}','${EXIT_PORTABILITY_FENCE}','${EXIT_PORTABILITY_KERNEL_LINK}')) AS functions,
  (SELECT jsonb_agg(jsonb_build_object('name',t.tgname,'enabled',t.tgenabled,'type',t.tgtype,'internal',t.tgisinternal,
    'function',f.proname,'columns',t.tgattr::text,'arguments',octet_length(t.tgargs),'condition',pg_get_expr(t.tgqual,t.tgrelid),
    'deferrable',t.tgdeferrable,'deferred',t.tginitdeferred) ORDER BY t.tgname)
    FROM pg_trigger t JOIN pg_proc f ON f.oid=t.tgfoid WHERE t.tgrelid=c.oid AND t.tgname IN('${EXIT_PORTABILITY_FENCE}','${EXIT_PORTABILITY_KERNEL_LINK}')) AS triggers,
  EXISTS(SELECT FROM pg_roles r WHERE r.rolname='${EXIT_PORTABILITY_READER}'
    AND NOT(r.rolsuper OR r.rolbypassrls OR r.rolcanlogin OR r.rolinherit OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication)
    AND NOT EXISTS(SELECT FROM pg_auth_members edge JOIN pg_roles member ON member.oid=edge.member
      WHERE (edge.roleid=r.oid AND member.rolname<>'ue_v2_owner' AND NOT ${creatorAdminEdgeSql('edge')}) OR edge.member=r.oid)) AS reader_closed,
  has_schema_privilege('${EXIT_PORTABILITY_READER}','public','CREATE') AS reader_create,
  has_schema_privilege('${EXIT_PORTABILITY_READER}','public','USAGE') AS reader_usage,
  has_schema_privilege('${EXIT_PORTABILITY_READER}','public','USAGE WITH GRANT OPTION') AS reader_usage_grant_option,
  has_table_privilege('${EXIT_PORTABILITY_READER}','public.ue_governance_instrument_versions','SELECT') AS reader_gov_table_select,
  has_table_privilege('${EXIT_PORTABILITY_READER}','public.ue_authority_approval_requests','SELECT') AS reader_approval_table_select,
  NOT EXISTS(SELECT FROM unnest(ARRAY['id','organization_id','instrument_kind','instrument_key','version','content','content_sha256','authored_by','approved_by','approved_at','approval_request_id']) col
    WHERE NOT has_column_privilege('${EXIT_PORTABILITY_READER}','public.ue_governance_instrument_versions',col,'SELECT')) AS reader_gov_columns,
  NOT EXISTS(SELECT FROM unnest(ARRAY['id','organization_id','subject_type','subject_id','status','named_approver_ids','proposed_by','subject_author_id']) col
    WHERE NOT has_column_privilege('${EXIT_PORTABILITY_READER}','public.ue_authority_approval_requests',col,'SELECT')) AS reader_approval_columns
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  LEFT JOIN pg_policy p ON p.polrelid=c.oid AND p.polname='${EXIT_PORTABILITY_PRIVATE_POLICY}'
  WHERE n.nspname='public' AND c.relname='ue_governance_instrument_versions'`

// Independently pinned PostgreSQL deparse; only whitespace normalization is
// allowed. Parentheses, casts, role/session bindings and subject checks matter.
export const EXIT_PORTABILITY_PRIVATE_CATALOG_EXPRESSION = "((instrument_key !~~ 'exit-portability.%'::text) OR (((CURRENT_USER)::text = 'union_eyes_runtime'::text) AND user_management.auth_business_org_authorized(organization_id, NULL::text[]) AND ((authored_by = NULLIF(current_setting('app.current_user_id'::text, true), ''::text)) OR ((content ->> 'capturePrincipalId'::text) = NULLIF(current_setting('app.current_user_id'::text, true), ''::text)) OR (approved_by = NULLIF(current_setting('app.current_user_id'::text, true), ''::text)) OR ue_exit_portability_version_guard(organization_id, (split_part(instrument_key, '.'::text, 2))::uuid, id, content_sha256, 'handover_read'::text) OR (EXISTS ( SELECT 1 FROM ue_authority_approval_requests r WHERE ((r.organization_id = ue_governance_instrument_versions.organization_id) AND (r.id = ue_governance_instrument_versions.approval_request_id) AND (r.subject_type = 'instrument_version'::text) AND (r.subject_id = ue_governance_instrument_versions.id) AND ((r.proposed_by)::text = ue_governance_instrument_versions.authored_by) AND ((r.subject_author_id)::text = ue_governance_instrument_versions.authored_by) AND (r.status = ANY (ARRAY['open'::text, 'satisfied'::text])) AND (NULLIF(current_setting('app.current_user_id'::text, true), ''::text) = ANY ((r.named_approver_ids)::text[])) AND (NULLIF(current_setting('app.current_user_id'::text, true), ''::text) <> ue_governance_instrument_versions.authored_by) AND (NULLIF(current_setting('app.current_user_id'::text, true), ''::text) IS DISTINCT FROM (ue_governance_instrument_versions.content ->> 'capturePrincipalId'::text))))))))"
// Schema qualification differs only with visibility of public in search_path;
// both complete deparses are pinned, with no token/parenthesis rewriting.
const privateCatalogExpressions = [EXIT_PORTABILITY_PRIVATE_CATALOG_EXPRESSION,
  EXIT_PORTABILITY_PRIVATE_CATALOG_EXPRESSION.replace('FROM ue_authority_approval_requests r', 'FROM public.ue_authority_approval_requests r'),
  EXIT_PORTABILITY_PRIVATE_CATALOG_EXPRESSION.replace('OR ue_exit_portability_version_guard(', 'OR public.ue_exit_portability_version_guard('),
  EXIT_PORTABILITY_PRIVATE_CATALOG_EXPRESSION.replace('FROM ue_authority_approval_requests r', 'FROM public.ue_authority_approval_requests r').replace('OR ue_exit_portability_version_guard(', 'OR public.ue_exit_portability_version_guard(')]
export const EXIT_PORTABILITY_READER_CATALOG_EXPRESSION = "((instrument_kind = 'policy'::text) AND (instrument_key ~~ 'exit-portability.%'::text) AND ((organization_id)::text = NULLIF(current_setting('ue.exit_portability_private_org'::text, true), ''::text)) AND (instrument_key = NULLIF(current_setting('ue.exit_portability_private_key'::text, true), ''::text)))"
export const EXIT_PORTABILITY_APPROVAL_CATALOG_EXPRESSION = "((subject_type = 'instrument_version'::text) AND ((organization_id)::text = NULLIF(current_setting('ue.exit_portability_private_org'::text, true), ''::text)) AND (id IN ( SELECT scoped.approval_request_id FROM ue_governance_instrument_versions scoped WHERE ((scoped.organization_id = ue_authority_approval_requests.organization_id) AND (scoped.instrument_kind = 'policy'::text) AND (scoped.instrument_key = NULLIF(current_setting('ue.exit_portability_private_key'::text, true), ''::text)) AND (scoped.instrument_key ~~ 'exit-portability.%'::text)))))"
export const EXIT_PORTABILITY_FENCE_BODY = `
DECLARE actor text:=nullif(current_setting('app.current_user_id',true),'');
BEGIN
 IF NEW.instrument_key NOT LIKE 'exit-portability.%' AND (TG_OP='INSERT' OR OLD.instrument_key NOT LIKE 'exit-portability.%') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND (OLD.organization_id IS DISTINCT FROM NEW.organization_id OR OLD.instrument_key IS DISTINCT FROM NEW.instrument_key)
  THEN RAISE EXCEPTION 'EXIT_PORTABILITY_PRIVATE_IDENTITY_IMMUTABLE' USING ERRCODE='42501'; END IF;
 IF current_user::text<>'union_eyes_runtime' OR NEW.instrument_kind<>'policy' OR actor IS NULL
  OR user_management.auth_business_org_authorized(NEW.organization_id,NULL::text[]) IS NOT TRUE
  OR NEW.approval_request_id IS NULL OR (TG_OP='INSERT' AND NEW.authored_by IS DISTINCT FROM actor)
  THEN RAISE EXCEPTION 'EXIT_PORTABILITY_CANONICAL_WRITER_REQUIRED' USING ERRCODE='42501'; END IF;
 IF octet_length(NEW.content::text)>(CASE WHEN NEW.content->>'schema'='ue.exit-institution-classification.v1' THEN 4194304 ELSE 65536 END) THEN RAISE EXCEPTION 'EXIT_PORTABILITY_POLICY_BYTES_EXCEEDED' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ue_instrument:'||NEW.organization_id::text||':policy:'||NEW.instrument_key,0));
 IF NOT EXISTS(SELECT FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relname='ue_governance_instrument_versions' AND c.relrowsecurity AND c.relforcerowsecurity
    AND pg_get_userbyid(c.relowner)='ue_v2_owner' AND p.polname='${EXIT_PORTABILITY_PRIVATE_POLICY}'
    AND p.polcmd='r' AND NOT p.polpermissive AND p.polwithcheck IS NULL
    AND (SELECT array_agg(pg_get_userbyid(role)::text ORDER BY pg_get_userbyid(role)::text) FROM unnest(p.polroles) role)=ARRAY['union_eyes_runtime']::text[]
    AND regexp_replace(pg_get_expr(p.polqual,p.polrelid),'[[:space:]]+',' ','g')='${privateCatalogExpressions[3].replaceAll("'", "''")}')
  THEN RAISE EXCEPTION 'EXIT_PORTABILITY_PRIVATE_STORAGE_REQUIRED' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT FROM pg_policy p WHERE p.polrelid='public.ue_governance_instrument_versions'::regclass
  AND p.polname='${EXIT_PORTABILITY_SYSTEM_POLICY}' AND p.polcmd='r' AND NOT p.polpermissive AND p.polwithcheck IS NULL
  AND (SELECT array_agg(pg_get_userbyid(role)::text) FROM unnest(p.polroles) role)=ARRAY['union_eyes_system']::text[]
  AND pg_get_expr(p.polqual,p.polrelid)='(instrument_key !~~ ''exit-portability.%''::text)')
  THEN RAISE EXCEPTION 'EXIT_PORTABILITY_PRIVATE_STORAGE_REQUIRED' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END;`
export const EXIT_PORTABILITY_KERNEL_LINK_BODY = `
DECLARE request_row record;
BEGIN
 IF NEW.instrument_key NOT LIKE 'exit-portability.%' THEN RETURN NULL; END IF;
 SELECT r.* INTO request_row FROM public.ue_authority_approval_requests r
  WHERE r.organization_id=NEW.organization_id AND r.id=NEW.approval_request_id AND r.subject_type='instrument_version'
    AND r.subject_id=NEW.id AND r.proposed_by::text=NEW.authored_by AND r.subject_author_id::text=NEW.authored_by;
 IF NEW.instrument_kind<>'policy' OR request_row.id IS NULL OR cardinality(request_row.named_approver_ids)<(CASE WHEN NEW.content->>'schema'='ue.exit-institution-classification.v1' THEN 2 ELSE 1 END)
  OR(NEW.content->>'schema'='ue.exit-institution-classification.v1' AND(request_row.risk_class<>'critical' OR request_row.required_approvals<>2))
  OR NEW.authored_by=ANY(request_row.named_approver_ids::text[])
  OR NEW.content->>'capturePrincipalId'=ANY(request_row.named_approver_ids::text[])
  OR request_row.status NOT IN('open','satisfied')
  THEN RAISE EXCEPTION 'EXIT_PORTABILITY_BOUND_NAMED_KERNEL_APPROVAL_REQUIRED' USING ERRCODE='42501'; END IF;
 IF NEW.approved_at IS NOT NULL AND (request_row.status<>'satisfied' OR NOT isfinite(NEW.approved_at)
  OR NEW.approved_at>clock_timestamp() OR NEW.approved_at<request_row.decided_at
  OR NEW.approved_by IS NULL OR NEW.approved_by=NEW.authored_by OR NEW.approved_by=NEW.content->>'capturePrincipalId'
  OR NOT EXISTS(SELECT FROM public.ue_authority_approval_decisions d WHERE d.organization_id=NEW.organization_id
    AND d.approval_request_id=NEW.approval_request_id AND d.decision='approved' AND d.delegation_id IS NULL
    AND d.approver_user_id::text=NEW.approved_by AND d.authority_line_user_id::text=NEW.approved_by
    AND NEW.approved_by=ANY(request_row.named_approver_ids::text[])))
  THEN RAISE EXCEPTION 'EXIT_PORTABILITY_EXACT_INDEPENDENT_KERNEL_APPROVAL_REQUIRED' USING ERRCODE='42501'; END IF;
 RETURN NULL;
END;`
const expression = (value: unknown) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
export function exitPortabilityPrivacyViolations(rows: readonly Record<string, unknown>[]) {
  const row = rows[0]
  return rows.length === 1 && row.owner === 'ue_v2_owner' && row.relrowsecurity === true && row.relforcerowsecurity === true &&
    row.polname === EXIT_PORTABILITY_PRIVATE_POLICY && row.polcmd === 'r' && row.polpermissive === false && row.check === null &&
    JSON.stringify(row.roles) === JSON.stringify(['union_eyes_runtime']) &&
    privateCatalogExpressions.some(expected => expression(row.using) === expression(expected)) &&
    row.reader_closed === true && row.reader_create === false && row.reader_usage === true && row.reader_usage_grant_option === false &&
    row.reader_gov_table_select === false && row.reader_approval_table_select === false && row.reader_gov_columns === true && row.reader_approval_columns === true &&
    sourceMetadataMatches(row)
    ? [] : ['Exit portability exact private history policy is absent or changed']
}

function sourceMetadataMatches(row: Record<string, unknown>) {
  const policies = row.reader_policies as Array<Record<string, unknown>> | null
  const functions = row.functions as Array<Record<string, unknown>> | null
  const triggers = row.triggers as Array<Record<string, unknown>> | null
  const system = row.system_policy as Record<string, unknown> | null
  if (!system || system.name !== EXIT_PORTABILITY_SYSTEM_POLICY || system.command !== 'r' || system.permissive !== false || system.check !== null ||
      JSON.stringify(system.roles) !== JSON.stringify(['union_eyes_system']) || expression(system.using) !== "(instrument_key !~~ 'exit-portability.%'::text)") return false
  if (!policies || policies.length !== 2 || !functions || functions.length !== 3 || !triggers || triggers.length !== 2) return false
  const guard = functions.find(fn => fn.name === EXIT_PORTABILITY_VERSION_GUARD), fence = functions.find(fn => fn.name === EXIT_PORTABILITY_FENCE)
  for (const fn of functions) if (fn.language !== 'plpgsql' || fn.volatile !== 'v' || fn.parallel !== 'u' || fn.leakproof !== false || fn.set !== false ||
      fn.strict !== false || fn.defaults !== 0 || fn.kind !== 'f' || fn.cost !== 100 || fn.rows !== 0 || fn.support !== '-'
      || fn.argmodes !== null || JSON.stringify(fn.argnames) !== JSON.stringify(fn.name === EXIT_PORTABILITY_VERSION_GUARD ? ['row_org','programme','candidate','digest','operation'] : null)
      || fn.no_grant_options !== true || JSON.stringify(fn.config) !== JSON.stringify(['search_path=pg_catalog'])) return false
  if (!guard || guard.owner !== EXIT_PORTABILITY_READER || guard.body !== EXIT_PORTABILITY_VERSION_BODY || guard.args !== EXIT_PORTABILITY_VERSION_ARGUMENTS ||
      guard.returns !== 'boolean' || guard.definer !== true || JSON.stringify(guard.callers) !== JSON.stringify([EXIT_PORTABILITY_READER, 'union_eyes_runtime']) ||
      !fence || fence.owner !== 'ue_v2_owner' || fence.body !== EXIT_PORTABILITY_FENCE_BODY || fence.args !== '' || fence.returns !== 'trigger' ||
      fence.definer !== false || JSON.stringify(fence.callers) !== JSON.stringify(['ue_v2_owner'])) return false
  const link = functions.find(fn => fn.name === EXIT_PORTABILITY_KERNEL_LINK)
  if (!link || link.owner !== 'ue_v2_owner' || link.body !== EXIT_PORTABILITY_KERNEL_LINK_BODY || link.args !== '' || link.returns !== 'trigger' ||
      link.definer !== false || JSON.stringify(link.callers) !== JSON.stringify(['ue_v2_owner'])) return false
  for (const policy of policies) {
    const expected = policy.table === 'ue_governance_instrument_versions' ? EXIT_PORTABILITY_READER_CATALOG_EXPRESSION : EXIT_PORTABILITY_APPROVAL_CATALOG_EXPRESSION
    if (policy.name !== (policy.table === 'ue_governance_instrument_versions' ? 'ue_exit_portability_private_reader' : 'ue_exit_portability_private_approval_reader') ||
        policy.command !== 'r' || policy.permissive !== true || policy.check !== null || JSON.stringify(policy.roles) !== JSON.stringify([EXIT_PORTABILITY_READER]) ||
        ![expected, expected.replace('FROM ue_governance_instrument_versions scoped', 'FROM public.ue_governance_instrument_versions scoped')].some(value => expression(policy.using) === expression(value))) return false
  }
  for (const trigger of triggers) {
    const deferred = trigger.name === EXIT_PORTABILITY_KERNEL_LINK
    if (trigger.name !== (deferred ? EXIT_PORTABILITY_KERNEL_LINK : EXIT_PORTABILITY_FENCE) || trigger.function !== trigger.name || trigger.enabled !== 'O' ||
      trigger.type !== (deferred ? 21 : 23) || trigger.internal !== false || trigger.columns !== '' || trigger.arguments !== 0 || trigger.condition !== null ||
      trigger.deferrable !== deferred || trigger.deferred !== deferred) return false
  }
  return true
}

export async function exitPortabilityVersionGuardIn(exec: SqlExecutor, organizationId: string, key: string,
  candidate: { id: string; contentSha256: string } | null, operation: 'current' | 'approve' | 'append_visible_history') {
  if (!key.startsWith(EXIT_PORTABILITY_PRIVATE_PREFIX)) return true
  await assertExitPortabilityPrivacyIn(exec, key)
  const rows = (await exec.query<{ admitted: boolean }>(`SELECT public.${EXIT_PORTABILITY_VERSION_GUARD}($1::uuid,$2::uuid,$3::uuid,$4,$5) AS admitted`,
    [organizationId, key.slice(EXIT_PORTABILITY_PRIVATE_PREFIX.length), candidate?.id ?? null, candidate?.contentSha256 ?? null, operation])).rows
  return rows.length === 1 && rows[0].admitted === true
}

/** Call before any reserved append, approval or history read. Presence of a
 * similarly named permissive policy never authorizes plaintext storage/read.
 */
export async function assertExitPortabilityPrivacyIn(exec: SqlExecutor, key: string) {
  if (!key.startsWith(EXIT_PORTABILITY_PRIVATE_PREFIX)) return
  if (exitPortabilityPrivacyViolations((await exec.query(EXIT_PORTABILITY_PRIVACY_CATALOG_QUERY)).rows).length)
    throw Error('EXIT_PORTABILITY_PRIVATE_STORAGE_REQUIRED')
}
