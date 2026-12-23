/** Durable evidence on the existing canonical programme; this is not an
 * alternative approval or programme state machine. No destructive operation.
 */
import { compileBusinessSessionPolicy } from './business-session-policy'
export const EXIT_LIFECYCLE_TABLE='ue_tenant_exit_lifecycle_events'
export function compileExitLifecycleSql(){return `
CREATE TABLE public.ue_tenant_exit_lifecycle_events(
 id uuid PRIMARY KEY,organization_id uuid NOT NULL,programme_id uuid NOT NULL,operation_id uuid NOT NULL,
 event_type text NOT NULL CHECK(event_type IN('capture_checkpoint','transfer_upload_checkpoint','transfer_prepared','transfer_verified','transfer_refused','termination_started','termination_verified','custody_accepted','closure_verified')),
 actor_user_id text NOT NULL,payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object' AND octet_length(payload::text)<=1048576),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(programme_id) REFERENCES public.ue_tenant_exit_programmes(id),
 CONSTRAINT ue_exit_lifecycle_operation_event_uq UNIQUE(organization_id,programme_id,operation_id,event_type));
ALTER TABLE public.ue_tenant_exit_lifecycle_events OWNER TO ue_v2_owner;
ALTER TABLE public.ue_tenant_exit_lifecycle_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ue_tenant_exit_lifecycle_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ue_tenant_exit_lifecycle_events FROM PUBLIC,union_eyes_runtime,union_eyes_system;
GRANT SELECT,INSERT ON public.ue_tenant_exit_lifecycle_events TO union_eyes_runtime;
CREATE POLICY ue_exit_lifecycle_boundary ON public.ue_tenant_exit_lifecycle_events AS RESTRICTIVE FOR ALL TO union_eyes_runtime
 USING(organization_id=NULLIF(current_setting('app.current_org_id',true),'')::uuid AND user_management.auth_business_org_authorized(organization_id,NULL::text[]))
 WITH CHECK(organization_id=NULLIF(current_setting('app.current_org_id',true),'')::uuid AND actor_user_id=NULLIF(current_setting('app.current_user_id',true),'') AND user_management.auth_business_org_authorized(organization_id,NULL::text[]));
CREATE POLICY ue_exit_lifecycle_allow ON public.ue_tenant_exit_lifecycle_events FOR ALL TO union_eyes_runtime USING(organization_id=NULLIF(current_setting('app.current_org_id',true),'')::uuid) WITH CHECK(organization_id=NULLIF(current_setting('app.current_org_id',true),'')::uuid);
${compileBusinessSessionPolicy(EXIT_LIFECYCLE_TABLE)}
CREATE FUNCTION public.ue_exit_lifecycle_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $guard$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'EXIT_LIFECYCLE_EVIDENCE_RETAINED';END IF;
 IF NEW.actor_user_id IS DISTINCT FROM NULLIF(current_setting('app.current_user_id',true),'') OR current_user<>'union_eyes_runtime'
  OR user_management.auth_business_org_authorized(NEW.organization_id,NULL::text[]) IS NOT TRUE
  OR(NEW.event_type<>'custody_accepted' AND public.ue_tenant_exit_current_authority(NEW.organization_id,NEW.programme_id,NULL) IS NOT TRUE)
 THEN RAISE EXCEPTION 'EXIT_LIFECYCLE_CURRENT_AUTHORITY_REQUIRED' USING ERRCODE='42501';END IF;
 IF NEW.event_type='custody_accepted' AND NOT EXISTS(SELECT FROM public.ue_governance_instrument_versions v CROSS JOIN LATERAL jsonb_array_elements(v.content->'residualObligations') obligation
  WHERE v.organization_id=NEW.organization_id AND v.id::text=NEW.payload->>'closureVersionId' AND v.content_sha256=NEW.payload->>'closureSha256' AND v.instrument_kind='policy' AND v.instrument_key='exit-closure-plan.'||NEW.programme_id::text AND v.approved_at IS NOT NULL
   AND NOT EXISTS(SELECT FROM public.ue_governance_instrument_versions newer WHERE newer.organization_id=v.organization_id AND newer.instrument_kind=v.instrument_kind AND newer.instrument_key=v.instrument_key AND newer.approved_at IS NOT NULL AND newer.version>v.version)
   AND obligation->>'obligationId'=NEW.payload->>'obligationId' AND obligation->>'responsiblePrincipalId'=NEW.actor_user_id AND obligation->>'handling'='retain_and_review') THEN RAISE EXCEPTION 'EXIT_CUSTODY_ACTUAL_NAMED_PRINCIPAL_REQUIRED';END IF;
 NEW.created_at:=clock_timestamp();RETURN NEW;
END;$guard$;
ALTER FUNCTION public.ue_exit_lifecycle_guard() OWNER TO ue_v2_owner;
REVOKE ALL ON FUNCTION public.ue_exit_lifecycle_guard() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
CREATE TRIGGER ue_exit_lifecycle_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_tenant_exit_lifecycle_events FOR EACH ROW EXECUTE FUNCTION public.ue_exit_lifecycle_guard();
CREATE FUNCTION public.ue_exit_lifecycle_audit() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $audit$
BEGIN
 IF NOT EXISTS(SELECT FROM public.audit_logs a WHERE a.organization_id=NEW.organization_id AND a.user_id::text=NEW.actor_user_id AND a.action='tenant_exit.'||NEW.event_type
  AND a.resource_type='ue_tenant_exit_lifecycle_events' AND a.resource_id::text=NEW.id::text AND a.details->>'programmeId'=NEW.programme_id::text AND a.details->>'operationId'=NEW.operation_id::text AND public.ue_case_domain_row_current(a.xmin))
 THEN RAISE EXCEPTION 'EXIT_LIFECYCLE_ATOMIC_AUDIT_REQUIRED';END IF;RETURN NULL;
END;$audit$;
ALTER FUNCTION public.ue_exit_lifecycle_audit() OWNER TO ue_v2_owner;
REVOKE ALL ON FUNCTION public.ue_exit_lifecycle_audit() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
CREATE CONSTRAINT TRIGGER ue_exit_lifecycle_audit AFTER INSERT ON public.ue_tenant_exit_lifecycle_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.ue_exit_lifecycle_audit();
`}
