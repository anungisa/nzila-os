import {RETENTION_DECISION_LOCK_PREFIX} from './retention-decision-fence'
import { EXIT_BUSINESS_ACCESS_SURFACES } from '../../lib/tenant-exit/access-surfaces'
export { EXIT_CLOSURE_EXECUTOR } from './institution-exit-roles'
import { EXIT_CLOSURE_EXECUTOR } from './institution-exit-roles'
import { PLATFORM_ORGANIZATION_ID } from '../../lib/authority/platform-organization'
/** This closed role gets no auth writer, credential, profile, bearer, general
 * business writer or role-membership authority. Its exact-org aggregate census
 * is available only to the same transaction that consumed live critical2.
 */
export function compileExitClosureCapabilitySql(){
 const role=EXIT_CLOSURE_EXECUTOR
 const census=EXIT_BUSINESS_ACCESS_SURFACES.map(s=>`'${s.surface}',(SELECT count(*) FROM public.${s.table} WHERE organization_id=row_org AND ${s.live})`).join(',')
 return `
CREATE TABLE public.ue_tenant_exit_closure_capabilities(id uuid PRIMARY KEY,organization_id uuid NOT NULL,programme_id uuid NOT NULL REFERENCES public.ue_tenant_exit_programmes(id),operation_id uuid NOT NULL,
 actor_user_id text NOT NULL,nonce_sha256 text NOT NULL,mint_xid text NOT NULL,expires_at timestamptz NOT NULL,closure_version_id uuid NOT NULL,closure_sha256 text NOT NULL,
 outcome jsonb,consumed_at timestamptz,CONSTRAINT ue_exit_closure_operation_uq UNIQUE(organization_id,programme_id,operation_id));
ALTER TABLE public.ue_tenant_exit_closure_capabilities OWNER TO ue_v2_owner;
ALTER TABLE public.ue_tenant_exit_closure_capabilities ENABLE ROW LEVEL SECURITY;ALTER TABLE public.ue_tenant_exit_closure_capabilities FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ue_tenant_exit_closure_capabilities FROM PUBLIC,union_eyes_runtime,union_eyes_system;
GRANT USAGE ON SCHEMA public TO ${role};GRANT USAGE ON SCHEMA user_management TO ${role};
GRANT SELECT,INSERT,UPDATE ON public.ue_tenant_exit_closure_capabilities TO ${role};
GRANT SELECT(organization_id,programme_id,mint_xid,actor_user_id,consumed_at,expires_at) ON public.ue_tenant_exit_closure_capabilities TO nzila_auth_exit_catalogue_reader;
CREATE POLICY ue_exit_freeze_capability ON public.ue_tenant_exit_closure_capabilities FOR SELECT TO nzila_auth_exit_catalogue_reader USING(organization_id=NULLIF(current_setting('app.current_org_id',true),'')::uuid AND actor_user_id=NULLIF(current_setting('app.current_user_id',true),'') AND mint_xid=pg_current_xact_id()::text);
CREATE POLICY ue_exit_closure_own_capability ON public.ue_tenant_exit_closure_capabilities TO ${role} USING(organization_id=NULLIF(current_setting('app.current_org_id',true),'')::uuid) WITH CHECK(organization_id=NULLIF(current_setting('app.current_org_id',true),'')::uuid);
GRANT SELECT(organization_id,user_id,is_active) ON user_management.organization_users,user_management.user_sessions TO ${role};
CREATE POLICY ue_exit_closure_auth_memberships ON user_management.organization_users FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),''));
CREATE POLICY ue_exit_closure_auth_sessions ON user_management.user_sessions FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),''));
GRANT SELECT(id,organization_id,phase,manifest_sha256,effective_at,proposed_by,approval_request_id) ON public.ue_tenant_exit_programmes TO ${role};
CREATE POLICY ue_exit_closure_programme ON public.ue_tenant_exit_programmes TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),'')) WITH CHECK(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),''));
GRANT SELECT(id,organization_id,instrument_kind,instrument_key,version,content,content_sha256,approved_at,authored_by,approved_by,approval_request_id) ON public.ue_governance_instrument_versions TO ${role};
CREATE POLICY ue_exit_closure_plan ON public.ue_governance_instrument_versions FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),'') AND instrument_kind='policy' AND instrument_key='exit-closure-plan.'||NULLIF(current_setting('ue.exit_closure_programme',true),''));
GRANT SELECT(id,organization_id,proposed_by,subject_author_id,named_approver_ids) ON public.ue_authority_approval_requests TO ${role};
CREATE POLICY ue_exit_closure_approval_lockset ON public.ue_authority_approval_requests FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),'') AND id=ANY(coalesce(NULLIF(current_setting('ue.exit_closure_requests',true),''),'{}')::uuid[]));
GRANT SELECT(organization_id,approval_request_id,approver_user_id,authority_line_user_id) ON public.ue_authority_approval_decisions TO ${role};
CREATE POLICY ue_exit_closure_vote_lockset ON public.ue_authority_approval_decisions FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),'') AND approval_request_id=ANY(coalesce(NULLIF(current_setting('ue.exit_closure_requests',true),''),'{}')::uuid[]));
GRANT SELECT(id,organization_id,programme_id,event_type,actor_user_id,payload) ON public.ue_tenant_exit_lifecycle_events TO ${role};
CREATE POLICY ue_exit_closure_receipt ON public.ue_tenant_exit_lifecycle_events FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),'') AND programme_id::text=NULLIF(current_setting('ue.exit_closure_programme',true),''));
${EXIT_BUSINESS_ACCESS_SURFACES.map(s=>`GRANT SELECT(organization_id,${s.columns.join(',')}) ON public.${s.table} TO ${role};CREATE POLICY ue_exit_closure_census ON public.${s.table} FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),''));`).join('\n')}
GRANT SELECT(xmin) ON public.audit_logs TO ${role};
GRANT SELECT(organization_id,user_id,action,resource_type,resource_id,details) ON public.audit_logs TO ${role};
CREATE POLICY ue_exit_closure_intent_audit ON public.audit_logs FOR SELECT TO ${role} USING(organization_id=NULLIF(current_setting('app.current_org_id',true),'')::uuid AND action='tenant_exit.termination_started' AND resource_type='ue_tenant_exit_closure_capabilities' AND user_id::text=NULLIF(current_setting('app.current_user_id',true),''));
GRANT CREATE ON SCHEMA public TO ${role};
CREATE FUNCTION public.ue_exit_prepare_closure(row_org uuid,programme uuid,operation uuid,nonce uuid,closure_version uuid,closure_digest text) RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $prepare$
DECLARE plan record;receipt record;cap uuid:=gen_random_uuid();people text[];locked_people text[];resources text[];keys text[];prior_requests text:=current_setting('ue.exit_closure_requests',true);prior_org text:=current_setting('ue.exit_closure_org',true);prior_programme text:=current_setting('ue.exit_closure_programme',true);
BEGIN
 IF coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user)<>'union_eyes_runtime' OR row_org IS DISTINCT FROM NULLIF(current_setting('app.current_org_id',true),'')::uuid
  OR user_management.auth_business_org_authorized(row_org,CASE WHEN row_org='${PLATFORM_ORGANIZATION_ID}'::uuid THEN ARRAY['executive'] ELSE ARRAY['admin','president'] END) IS NOT TRUE THEN RAISE EXCEPTION 'EXIT_CLOSURE_CURRENT_CRITICAL_AUTHORITY_REQUIRED';END IF;
 IF pg_try_advisory_xact_lock(hashtextextended('ue.exit.org-auth:'||row_org::text,0)) IS NOT TRUE THEN RAISE EXCEPTION 'EXIT_ORG_AUTH_GATE_BUSY' USING ERRCODE='40001';END IF;
 keys:=ARRAY['exit-portability.'||programme::text,'exit-closure-plan.'||programme::text,'information-inventory','retention'];
 PERFORM pg_advisory_xact_lock(hashtextextended('ue_instrument:'||row_org::text||':policy:'||key,0)) FROM unnest(keys) key ORDER BY key;
 PERFORM set_config('ue.exit_closure_org',row_org::text,true);PERFORM set_config('ue.exit_closure_programme',programme::text,true);
 SELECT v.id,v.content,v.content_sha256,v.authored_by,v.approved_by,v.approval_request_id AS policy_request_id,p.approval_request_id AS programme_request_id,p.proposed_by,p.manifest_sha256,p.phase,p.effective_at INTO plan FROM public.ue_governance_instrument_versions v JOIN public.ue_tenant_exit_programmes p ON p.organization_id=v.organization_id AND p.id=programme
 WHERE v.organization_id=row_org AND v.instrument_kind='policy' AND v.instrument_key='exit-closure-plan.'||programme::text AND v.approved_at IS NOT NULL ORDER BY v.version DESC LIMIT 1;
 IF (NOT FOUND OR plan.id<>closure_version OR plan.content_sha256<>closure_digest OR plan.phase<>'delivered' OR plan.effective_at>clock_timestamp()
  OR plan.content->>'schema'<>'ue.exit-closure-plan.v1' OR plan.content->>'state'<>'active' OR plan.content->>'organizationId'<>row_org::text OR plan.content->>'programmeId'<>programme::text OR plan.content->>'exportManifestSha256'<>plan.manifest_sha256
  OR (plan.content->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000) IS NOT FALSE THEN RAISE EXCEPTION 'EXIT_CLOSURE_EXACT_ADOPTED_PLAN_REQUIRED';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ue_instrument:'||row_org::text||':policy:retention-obligation.'||(value->>'recordId'),0)) FROM jsonb_array_elements(plan.content->'residualObligations') value WHERE value->>'kind' IN('retention','disposition') ORDER BY value->>'recordId';
 PERFORM set_config('ue.exit_closure_requests',ARRAY[plan.policy_request_id,plan.programme_request_id]::text,true);
 SELECT array_agg(DISTINCT person ORDER BY person) INTO people FROM(
  SELECT user_id::text AS person FROM user_management.organization_users WHERE organization_id=row_org
  UNION SELECT user_id::text FROM user_management.user_sessions WHERE organization_id=row_org
  UNION SELECT user_id FROM public.organization_members WHERE organization_id=row_org
  UNION SELECT unnest(ARRAY[NULLIF(current_setting('app.current_user_id',true),''),plan.authored_by,plan.approved_by,plan.proposed_by])
  UNION SELECT proposed_by::text FROM public.ue_authority_approval_requests WHERE organization_id=row_org
  UNION SELECT subject_author_id::text FROM public.ue_authority_approval_requests WHERE organization_id=row_org
  UNION SELECT unnest(named_approver_ids::text[]) FROM public.ue_authority_approval_requests WHERE organization_id=row_org
  UNION SELECT approver_user_id::text FROM public.ue_authority_approval_decisions WHERE organization_id=row_org
  UNION SELECT authority_line_user_id::text FROM public.ue_authority_approval_decisions WHERE organization_id=row_org) source WHERE person IS NOT NULL;
 IF cardinality(people)>5000 OR EXISTS(SELECT FROM unnest(people) p WHERE length(p) NOT BETWEEN 1 AND 255 OR p~'[[:space:][:cntrl:]]') THEN RAISE EXCEPTION 'EXIT_CLOSURE_PRINCIPAL_BOUNDS';END IF;
 resources:=ARRAY[programme::text,closure_version::text,plan.programme_request_id::text,plan.policy_request_id::text];
 PERFORM pg_advisory_xact_lock(hashtextextended(lock_key,0)) FROM(SELECT 0 tier,'ue.case-mail.principal:'||p lock_key FROM unnest(people) p UNION SELECT 1,'ue.case-mail.resource:'||r FROM unnest(resources) r) locks ORDER BY tier,lock_key;
 locked_people:=people;
 SELECT array_agg(DISTINCT person ORDER BY person) INTO people FROM(
  SELECT user_id::text AS person FROM user_management.organization_users WHERE organization_id=row_org
  UNION SELECT user_id::text FROM user_management.user_sessions WHERE organization_id=row_org
  UNION SELECT user_id FROM public.organization_members WHERE organization_id=row_org
  UNION SELECT unnest(ARRAY[NULLIF(current_setting('app.current_user_id',true),''),plan.authored_by,plan.approved_by,plan.proposed_by])
  UNION SELECT proposed_by::text FROM public.ue_authority_approval_requests WHERE organization_id=row_org
  UNION SELECT subject_author_id::text FROM public.ue_authority_approval_requests WHERE organization_id=row_org
  UNION SELECT unnest(named_approver_ids::text[]) FROM public.ue_authority_approval_requests WHERE organization_id=row_org
  UNION SELECT approver_user_id::text FROM public.ue_authority_approval_decisions WHERE organization_id=row_org
  UNION SELECT authority_line_user_id::text FROM public.ue_authority_approval_decisions WHERE organization_id=row_org) source WHERE person IS NOT NULL;
 IF people IS DISTINCT FROM locked_people OR public.ue_tenant_exit_current_authority(row_org,programme,NULL) IS NOT TRUE OR public.ue_exit_classification_current(row_org,closure_version,NULL) IS NOT TRUE THEN RAISE EXCEPTION 'EXIT_CLOSURE_CURRENT_CRITICAL_AUTHORITY_REQUIRED';END IF;
 SELECT payload INTO receipt FROM public.ue_tenant_exit_lifecycle_events WHERE organization_id=row_org AND programme_id=programme AND event_type='transfer_verified' AND payload->'receipt'->>'operationId'=plan.content->'transfer'->>'operationId';
 IF (NOT FOUND OR receipt.payload->'receipt'->>'manifestSha256'<>plan.manifest_sha256 OR receipt.payload->'receipt'->>'objectSetSha256'<>plan.content->'transfer'->>'objectSetSha256' OR receipt.payload->'receipt'->>'institutionalContentAuthorityVerified'<>'true') IS NOT FALSE THEN RAISE EXCEPTION 'EXIT_CLOSURE_INDEPENDENT_TRANSFER_REQUIRED';END IF;
 IF pg_try_advisory_xact_lock(hashtextextended('${RETENTION_DECISION_LOCK_PREFIX}'||row_org::text,0)) IS NOT TRUE THEN RAISE EXCEPTION 'EXIT_RETENTION_GATE_BUSY' USING ERRCODE='40001';END IF;
 INSERT INTO public.ue_tenant_exit_closure_capabilities(id,organization_id,programme_id,operation_id,actor_user_id,nonce_sha256,mint_xid,expires_at,closure_version_id,closure_sha256)
 VALUES(cap,row_org,programme,operation,NULLIF(current_setting('app.current_user_id',true),''),encode(sha256(convert_to(nonce::text,'UTF8')),'hex'),pg_current_xact_id()::text,clock_timestamp()+interval '5 minutes',closure_version,closure_digest);
 PERFORM set_config('ue.exit_closure_org',coalesce(prior_org,''),true);PERFORM set_config('ue.exit_closure_programme',coalesce(prior_programme,''),true);PERFORM set_config('ue.exit_closure_requests',coalesce(prior_requests,''),true);RETURN cap;
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.exit_closure_org',coalesce(prior_org,''),true);PERFORM set_config('ue.exit_closure_programme',coalesce(prior_programme,''),true);PERFORM set_config('ue.exit_closure_requests',coalesce(prior_requests,''),true);RAISE;
END;$prepare$;
ALTER FUNCTION public.ue_exit_prepare_closure(uuid,uuid,uuid,uuid,uuid,text) OWNER TO ${role};
REVOKE ALL ON FUNCTION public.ue_exit_prepare_closure(uuid,uuid,uuid,uuid,uuid,text) FROM PUBLIC,union_eyes_runtime,union_eyes_system;
GRANT EXECUTE ON FUNCTION public.ue_exit_prepare_closure(uuid,uuid,uuid,uuid,uuid,text) TO union_eyes_runtime;
CREATE FUNCTION public.ue_exit_readback_closure(row_org uuid,programme uuid,operation uuid,nonce uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $readback$
DECLARE cap record;counts jsonb;prior text:=current_setting('ue.exit_closure_org',true);
BEGIN
 IF coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user)<>'union_eyes_runtime' THEN RAISE EXCEPTION 'EXIT_CLOSURE_RUNTIME_REQUIRED';END IF;
 SELECT * INTO cap FROM public.ue_tenant_exit_closure_capabilities WHERE organization_id=row_org AND programme_id=programme AND operation_id=operation FOR UPDATE;
 IF (NOT FOUND OR cap.actor_user_id IS DISTINCT FROM NULLIF(current_setting('app.current_user_id',true),'') OR cap.mint_xid<>pg_current_xact_id()::text OR cap.expires_at<=clock_timestamp()
  OR cap.nonce_sha256<>encode(sha256(convert_to(nonce::text,'UTF8')),'hex') OR cap.consumed_at IS NOT NULL) IS NOT FALSE THEN RAISE EXCEPTION 'EXIT_CLOSURE_PREBOUND_INVOCATION_REQUIRED';END IF;
 PERFORM set_config('ue.exit_closure_org',row_org::text,true);
 counts:=jsonb_build_object('auth_memberships',(SELECT count(*) FROM user_management.organization_users WHERE organization_id=row_org AND is_active IS NOT FALSE),
  'auth_organization_sessions',(SELECT count(*) FROM user_management.user_sessions WHERE organization_id=row_org AND is_active IS NOT FALSE),${census});
 UPDATE public.ue_tenant_exit_closure_capabilities SET outcome=coalesce(outcome,'{}'::jsonb)||jsonb_build_object('accessCounts',counts,'allAccessEnded',NOT EXISTS(SELECT FROM jsonb_each_text(counts) item WHERE item.value::bigint<>0),
  'organizationId',row_org,'programmeId',programme,'operationId',operation,'disposalAuthorized',false,'globalAccountTermination',false,'residualClosureVerified',false),consumed_at=clock_timestamp() WHERE id=cap.id;
 PERFORM set_config('ue.exit_closure_org',coalesce(prior,''),true);
 RETURN (SELECT outcome FROM public.ue_tenant_exit_closure_capabilities WHERE id=cap.id);
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.exit_closure_org',coalesce(prior,''),true);RAISE;
END;$readback$;
ALTER FUNCTION public.ue_exit_readback_closure(uuid,uuid,uuid,uuid) OWNER TO ${role};
REVOKE ALL ON FUNCTION public.ue_exit_readback_closure(uuid,uuid,uuid,uuid) FROM PUBLIC,union_eyes_runtime,union_eyes_system;
GRANT EXECUTE ON FUNCTION public.ue_exit_readback_closure(uuid,uuid,uuid,uuid) TO union_eyes_runtime;
CREATE FUNCTION public.ue_exit_closure_capability_audit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $audit$ BEGIN
 IF NOT EXISTS(SELECT FROM public.audit_logs a WHERE a.organization_id=NEW.organization_id AND a.user_id::text=NEW.actor_user_id AND a.action='tenant_exit.termination_started' AND a.resource_type='ue_tenant_exit_closure_capabilities' AND a.resource_id::text=NEW.id::text AND a.details->>'programmeId'=NEW.programme_id::text AND a.details->>'operationId'=NEW.operation_id::text AND a.xmin::text=(pg_current_xact_id()::text::numeric % 4294967296)::text) THEN RAISE EXCEPTION 'EXIT_CLOSURE_DURABLE_INTENT_REQUIRED';END IF;RETURN NULL;END;$audit$;
ALTER FUNCTION public.ue_exit_closure_capability_audit() OWNER TO ${role};REVOKE ALL ON FUNCTION public.ue_exit_closure_capability_audit() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
CREATE CONSTRAINT TRIGGER ue_exit_closure_capability_audit AFTER INSERT ON public.ue_tenant_exit_closure_capabilities DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.ue_exit_closure_capability_audit();
REVOKE CREATE ON SCHEMA public FROM ${role};
`}
