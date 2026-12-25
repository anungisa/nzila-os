-- CR-25 prospective UNREGISTERED source; not a deployable independent migration.
-- Requires reconciled 0130 producer storage, current authority and canonical JSON source.
-- This increment never reopens producer rows or enables a worker/scheduler.
CREATE TABLE "ue_decision_proof_attempt_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"recovery_id" uuid,
	"generation" integer NOT NULL,
	"event" text NOT NULL,
	"status" text NOT NULL,
	"attempts" integer NOT NULL,
	"lease_id" uuid,
	"failure_code" text,
	"audit_record_id" uuid,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "ue_proof_attempt_event_generation" CHECK (generation BETWEEN 0 AND 3 AND attempts BETWEEN 0 AND 12),
	CONSTRAINT "ue_proof_attempt_event_type" CHECK (event IN ('original_snapshot','claimed','pending','settled','quarantined','recovery_admitted')),
	CONSTRAINT "ue_proof_attempt_event_failure" CHECK (failure_code ~ '^[A-Z0-9_]{1,96}$')
);
--> statement-breakpoint
CREATE TABLE "ue_decision_proof_recovery_attempts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"envelope_sha256" text NOT NULL,
	"generation" integer NOT NULL,
	"attempt_budget" integer NOT NULL,
	"recovery_mode" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"lease_id" uuid,
	"lease_expires_at" timestamp with time zone,
	"next_attempt_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"finished_at" timestamp with time zone,
	"audit_record_id" uuid,
	"failure_code" text,
	CONSTRAINT "ue_proof_recovery_decision_generation_key" UNIQUE("decision_id","generation"),
	CONSTRAINT "ue_proof_recovery_attempt_generation" CHECK (generation BETWEEN 1 AND 3 AND attempt_budget BETWEEN 1 AND 12 AND attempts BETWEEN 0 AND attempt_budget),
	CONSTRAINT "ue_proof_recovery_attempt_digest" CHECK (envelope_sha256 ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "ue_proof_recovery_attempt_mode" CHECK (recovery_mode IN ('resettle','verify_existing')),
	CONSTRAINT "ue_proof_recovery_attempt_failure" CHECK (failure_code ~ '^[A-Z0-9_]{1,96}$'),
	CONSTRAINT "ue_proof_recovery_attempt_shape" CHECK ((
    (status='pending' AND lease_id IS NULL AND lease_expires_at IS NULL AND finished_at IS NULL AND audit_record_id IS NULL
      AND ((attempts=0 AND failure_code IS NULL) OR (attempts>0 AND attempts<attempt_budget AND failure_code IS NOT NULL)))
    OR (status='processing' AND attempts>0 AND lease_id IS NOT NULL AND lease_expires_at IS NOT NULL AND finished_at IS NULL AND audit_record_id IS NULL AND failure_code IS NULL)
    OR (status='settled' AND attempts>0 AND lease_id IS NULL AND lease_expires_at IS NULL AND finished_at IS NOT NULL AND audit_record_id IS NOT NULL AND failure_code IS NULL)
    OR (status='quarantined' AND lease_id IS NULL AND lease_expires_at IS NULL AND finished_at IS NOT NULL AND audit_record_id IS NULL AND failure_code IS NOT NULL)
  ) IS TRUE)
);
--> statement-breakpoint
CREATE TABLE "ue_decision_proof_recovery_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"envelope_sha256" text NOT NULL,
	"base_generation" integer NOT NULL,
	"terminal_recovery_id" uuid,
	"failure_code" text NOT NULL,
	"failure_class" text NOT NULL,
	"recovery_mode" text NOT NULL,
	"purpose" text NOT NULL,
	"evidence_reference" text NOT NULL,
	"actor_id" text NOT NULL,
	"authority_mandate_id" uuid NOT NULL,
	"policy_version_id" uuid NOT NULL,
	"policy_sha256" text NOT NULL,
	"approval_request_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ue_proof_recovery_request_approval_key" UNIQUE("approval_request_id"),
	CONSTRAINT "ue_proof_recovery_request_generation" CHECK (base_generation BETWEEN 0 AND 2),
	CONSTRAINT "ue_proof_recovery_request_digest" CHECK (envelope_sha256 ~ '^[a-f0-9]{64}$' AND policy_sha256 ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "ue_proof_recovery_request_mode" CHECK (recovery_mode IN ('resettle','verify_existing')),
	CONSTRAINT "ue_proof_recovery_request_failure" CHECK (failure_code ~ '^[A-Z0-9_]{1,96}$' AND failure_class IN ('transient_provider','signing_key_unavailable','transient_ledger','unknown_exhausted')),
	CONSTRAINT "ue_proof_recovery_request_purpose" CHECK (purpose IN ('provider_restored','signing_material_restored','ledger_restored','existing_receipt_reconciliation')),
	CONSTRAINT "ue_proof_recovery_request_reference" CHECK (length(evidence_reference) BETWEEN 3 AND 500 AND evidence_reference ~ '^[A-Za-z0-9][A-Za-z0-9._:/#=-]*$'),
	CONSTRAINT "ue_proof_recovery_request_actor" CHECK (length(actor_id) BETWEEN 1 AND 255 AND actor_id=btrim(actor_id) AND actor_id !~ '[[:cntrl:]]'),
	CONSTRAINT "ue_proof_recovery_request_term" CHECK (isfinite(created_at) AND isfinite(expires_at) AND expires_at>created_at AND expires_at<=created_at+interval '24 hours'),
	CONSTRAINT "ue_proof_recovery_request_predecessor" CHECK ((base_generation=0) = (terminal_recovery_id IS NULL))
);
--> statement-breakpoint
ALTER TABLE "ue_decision_proof_attempt_events" ADD CONSTRAINT "ue_proof_attempt_event_original_fk" FOREIGN KEY ("decision_id") REFERENCES "public"."ue_decision_proof_obligations"("decision_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ue_decision_proof_attempt_events" ADD CONSTRAINT "ue_proof_attempt_event_recovery_fk" FOREIGN KEY ("recovery_id") REFERENCES "public"."ue_decision_proof_recovery_attempts"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ue_decision_proof_recovery_attempts" ADD CONSTRAINT "ue_proof_recovery_attempt_request_fk" FOREIGN KEY ("id") REFERENCES "public"."ue_decision_proof_recovery_requests"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ue_decision_proof_recovery_attempts" ADD CONSTRAINT "ue_proof_recovery_attempt_original_fk" FOREIGN KEY ("decision_id") REFERENCES "public"."ue_decision_proof_obligations"("decision_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ue_decision_proof_recovery_requests" ADD CONSTRAINT "ue_proof_recovery_original_fk" FOREIGN KEY ("decision_id") REFERENCES "public"."ue_decision_proof_obligations"("decision_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "ue_v2_ue_decision_proof_at_ue_proof_attemp_32308c7f6055" ON "ue_decision_proof_attempt_events" USING btree ("decision_id","generation","recorded_at","id");
--> statement-breakpoint
CREATE INDEX "ue_v2_ue_decision_proof_re_ue_proof_recove_703b389eb150" ON "ue_decision_proof_recovery_attempts" USING btree ("status","next_attempt_at","lease_expires_at");
--> statement-breakpoint
ALTER TABLE public.ue_authority_recusals DROP CONSTRAINT ue_authority_recusal_resource_chk;
--> statement-breakpoint
ALTER TABLE public.ue_authority_recusals ADD CONSTRAINT ue_authority_recusal_resource_chk CHECK ((resource_type = ANY (ARRAY['case'::text, 'financial_transaction'::text, 'member_financial_record'::text, 'approval_request'::text, 'governance_review'::text, 'workaid_matter'::text, 'message_thread'::text, 'message_retention'::text, 'council_election'::text, 'proof_obligation'::text])));
--> statement-breakpoint
ALTER TABLE public.ue_authority_delegations DROP CONSTRAINT ue_authority_deleg_nondelegable_chk;
--> statement-breakpoint
ALTER TABLE public.ue_authority_delegations ADD CONSTRAINT ue_authority_deleg_nondelegable_chk CHECK ((NOT (actions && ARRAY['finance:view'::text, 'finance:prepare'::text, 'finance:approve'::text, 'finance:execute'::text, 'finance:reconcile'::text, 'finance:audit'::text, 'case:read_privileged'::text, 'case:disclose_to_member'::text, 'case:export_sealed_evidence'::text, 'case:close'::text, 'review:monitor'::text, 'review:access_evidence'::text, 'review:issue_finding'::text, 'review:request_corrective_action'::text, 'review:enforce'::text, 'review:verify_remediation'::text, 'workaid:refer'::text, 'workaid:receive_disclosure'::text, 'workaid:read_counsel_material'::text, 'message:place_legal_hold'::text, 'message:release_legal_hold'::text, 'message:adopt_retention'::text, 'message:read_retention_policy'::text, 'governance:supersede_certified_result'::text, 'proof:inspect'::text, 'proof:recover'::text])));
--> statement-breakpoint
DO $proof_reader$ BEGIN
    IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='nzila_auth_org_authority_reader' AND NOT(rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication))
      OR has_schema_privilege('nzila_auth_org_authority_reader','public','CREATE')
      OR EXISTS(SELECT FROM pg_auth_members edge JOIN pg_roles reader ON reader.oid=edge.roleid JOIN pg_roles member ON member.oid=edge.member
        WHERE (reader.rolname='nzila_auth_org_authority_reader' AND member.rolname<>'ue_v2_owner') OR member.rolname='nzila_auth_org_authority_reader')
      THEN RAISE EXCEPTION 'UE_PROOF_RECOVERY_BOUNDED_READER_REQUIRED'; END IF;
    IF to_regprocedure('user_management.auth_business_org_authorized(uuid,text[])') IS NULL
      OR to_regprocedure('public.ue_case_decision_compact_json_v1(jsonb)') IS NULL
      OR to_regprocedure('public.ue_case_decision_json_key_v1(text)') IS NULL THEN RAISE EXCEPTION 'UE_PROOF_RECOVERY_CANONICAL_AUTHORITY_REQUIRED'; END IF;
    END $proof_reader$;
GRANT SELECT (id,organization_id,principal_user_id,kind,powers,scope,source_instrument,granted_by,status,effective_at,expires_at,revoked_at,requires_acceptance) ON public.ue_authority_mandates TO nzila_auth_org_authority_reader;
CREATE POLICY ue_proof_recovery_reader ON public.ue_authority_mandates FOR SELECT TO nzila_auth_org_authority_reader USING (organization_id::text=nullif(current_setting('ue.proof_recovery_org',true),''));
GRANT SELECT (organization_id,instrument_type,instrument_id,accepted_by,accepted_at) ON public.ue_authority_acceptances TO nzila_auth_org_authority_reader;
CREATE POLICY ue_proof_recovery_reader ON public.ue_authority_acceptances FOR SELECT TO nzila_auth_org_authority_reader USING (organization_id::text=nullif(current_setting('ue.proof_recovery_org',true),''));
GRANT SELECT (organization_id,principal_user_id,resource_type,resource_id,declared_at,lifted_at,lifted_by) ON public.ue_authority_recusals TO nzila_auth_org_authority_reader;
CREATE POLICY ue_proof_recovery_reader ON public.ue_authority_recusals FOR SELECT TO nzila_auth_org_authority_reader USING (organization_id::text=nullif(current_setting('ue.proof_recovery_org',true),''));
GRANT SELECT (id,organization_id,instrument_kind,instrument_key,version,content,content_sha256,authored_by,approved_by,approved_at,approval_request_id) ON public.ue_governance_instrument_versions TO nzila_auth_org_authority_reader;
CREATE POLICY ue_proof_recovery_reader ON public.ue_governance_instrument_versions FOR SELECT TO nzila_auth_org_authority_reader USING (organization_id::text=nullif(current_setting('ue.proof_recovery_org',true),''));
GRANT SELECT (id,organization_id,subject_type,subject_id,status,risk_class,required_approvals,named_approver_ids,proposed_by,subject_author_id) ON public.ue_authority_approval_requests TO nzila_auth_org_authority_reader;
CREATE POLICY ue_proof_recovery_reader ON public.ue_authority_approval_requests FOR SELECT TO nzila_auth_org_authority_reader USING (organization_id::text=nullif(current_setting('ue.proof_recovery_org',true),''));
GRANT SELECT (organization_id,approval_request_id,decision,delegation_id,approver_user_id,authority_line_user_id) ON public.ue_authority_approval_decisions TO nzila_auth_org_authority_reader;
CREATE POLICY ue_proof_recovery_reader ON public.ue_authority_approval_decisions FOR SELECT TO nzila_auth_org_authority_reader USING (organization_id::text=nullif(current_setting('ue.proof_recovery_org',true),''));
GRANT SELECT (decision_id,organization_id,claim_id,envelope_sha256,status) ON public.ue_decision_proof_obligations TO nzila_auth_org_authority_reader;
CREATE POLICY ue_proof_recovery_reader ON public.ue_decision_proof_obligations FOR SELECT TO nzila_auth_org_authority_reader USING (organization_id::text=nullif(current_setting('ue.proof_recovery_org',true),'') AND decision_id::text=nullif(current_setting('ue.proof_recovery_decision',true),''));
GRANT SELECT (id,organization_id,decision_id,claim_id,envelope_sha256,base_generation,terminal_recovery_id,failure_code,failure_class,purpose,actor_id,authority_mandate_id,policy_version_id,policy_sha256,approval_request_id,created_at,expires_at,recovery_mode,evidence_reference) ON public.ue_decision_proof_recovery_requests TO nzila_auth_org_authority_reader;
CREATE POLICY ue_proof_recovery_reader ON public.ue_decision_proof_recovery_requests FOR SELECT TO nzila_auth_org_authority_reader USING (id::text=nullif(current_setting('ue.proof_recovery_request',true),'') AND
        (coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user)='union_eyes_system'
        OR organization_id::text=nullif(current_setting('app.current_org_id',true),'')));
GRANT SELECT (id,organization_id,decision_id,claim_id,envelope_sha256,generation,attempt_budget,status,recovery_mode) ON public.ue_decision_proof_recovery_attempts TO nzila_auth_org_authority_reader;
CREATE POLICY ue_proof_recovery_reader ON public.ue_decision_proof_recovery_attempts FOR SELECT TO nzila_auth_org_authority_reader USING (organization_id::text=nullif(current_setting('ue.proof_recovery_org',true),'') AND decision_id::text=nullif(current_setting('ue.proof_recovery_decision',true),''));
GRANT USAGE ON SCHEMA public,user_management TO nzila_auth_org_authority_reader;
GRANT EXECUTE ON FUNCTION user_management.auth_business_org_authorized(uuid,text[]),public.ue_case_decision_compact_json_v1(jsonb),public.ue_case_decision_json_key_v1(text) TO nzila_auth_org_authority_reader;
GRANT CREATE ON SCHEMA public TO nzila_auth_org_authority_reader;
CREATE FUNCTION public.ue_decision_proof_recovery_actor(row_org uuid, decision uuid, claim uuid, actor text) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $proof_reader$
DECLARE caller text:=coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user);
 prior_0 text:=current_setting('ue.proof_recovery_org',true);
 prior_1 text:=current_setting('ue.proof_recovery_decision',true);
 prior_2 text:=current_setting('ue.proof_recovery_request',true);
 prior_3 text:=current_setting('app.current_org_id',true);
 prior_4 text:=current_setting('app.current_user_id',true); answer boolean;
BEGIN
 IF caller<>'union_eyes_runtime' OR row_org IS NULL OR decision IS NULL OR claim IS NULL OR actor IS NULL
   OR actor IS DISTINCT FROM nullif(current_setting('app.current_user_id',true),'')
   OR row_org::text IS DISTINCT FROM nullif(current_setting('app.current_org_id',true),'')
   OR user_management.auth_business_org_authorized(row_org,NULL::text[]) IS NOT TRUE THEN RETURN false; END IF;
 PERFORM set_config('ue.proof_recovery_org',row_org::text,true);
 PERFORM set_config('ue.proof_recovery_decision',decision::text,true);
 SELECT (
 (SELECT count(*)=1 AND bool_and(u.is_active IS TRUE AND u.lifecycle_state='active' AND ou.is_active IS TRUE)
 FROM user_management.users u JOIN user_management.organization_users ou ON ou.user_id=u.user_id
 WHERE u.user_id=actor AND ou.organization_id=row_org) AND NOT EXISTS(SELECT FROM public.ue_authority_recusals
 WHERE organization_id=row_org AND principal_user_id=actor
 AND ((resource_type='proof_obligation' AND resource_id=decision) OR (resource_type='case' AND resource_id=claim))
 AND ((lifted_at IS NOT NULL AND isfinite(declared_at) AND isfinite(lifted_at)
  AND lifted_at >= declared_at AND lifted_at <= clock_timestamp()
  AND lifted_by IS NOT NULL AND lifted_by <> principal_user_id
  AND length(lifted_by) BETWEEN 1 AND 255 AND lifted_by = btrim(lifted_by)
  AND lifted_by !~ '[[:cntrl:]]') IS NOT TRUE))
 AND NOT EXISTS(SELECT FROM public.ue_authority_mandates operational WHERE operational.organization_id=row_org
   AND operational.principal_user_id=actor AND operational.kind IN ('executive_office','financial') AND operational.status='active' AND operational.revoked_at IS NULL
 AND isfinite(operational.effective_at) AND isfinite(operational.expires_at)
 AND operational.effective_at<=clock_timestamp() AND operational.expires_at>clock_timestamp() AND operational.expires_at>operational.effective_at
 AND btrim(operational.source_instrument)<>'' AND operational.granted_by<>operational.principal_user_id
   AND (operational.requires_acceptance IS NOT TRUE OR EXISTS(SELECT FROM public.ue_authority_acceptances a
     WHERE a.organization_id=row_org AND a.instrument_type='mandate' AND a.instrument_id=operational.id
       AND a.accepted_by=actor AND isfinite(a.accepted_at) AND a.accepted_at<=clock_timestamp())))
 AND EXISTS(SELECT FROM public.ue_authority_mandates m WHERE m.organization_id=row_org AND m.principal_user_id=actor
   AND m.kind='governance_review' AND m.status='active' AND m.revoked_at IS NULL
 AND isfinite(m.effective_at) AND isfinite(m.expires_at)
 AND m.effective_at<=clock_timestamp() AND m.expires_at>clock_timestamp() AND m.expires_at>m.effective_at
 AND btrim(m.source_instrument)<>'' AND m.granted_by<>m.principal_user_id 
   AND m.powers @> ARRAY['recover_proof']::text[] AND NOT EXISTS(SELECT FROM unnest(m.powers) power WHERE btrim(power)='' OR power<>btrim(power))
   AND jsonb_typeof(m.scope)='object' AND (m.scope-ARRAY['unitIds','territoryIds','resourceIds','accountIds','classificationCeiling'])='{}'::jsonb
   AND jsonb_typeof(m.scope->'resourceIds')='array' AND m.scope->'resourceIds' @> jsonb_build_array(decision::text)
   AND NOT EXISTS(SELECT FROM jsonb_each(m.scope) field WHERE
     CASE WHEN field.key='classificationCeiling' THEN field.value NOT IN ('"standard"'::jsonb,'"confidential"'::jsonb)
       WHEN jsonb_typeof(field.value)<>'array' THEN true ELSE EXISTS(SELECT FROM jsonb_array_elements(field.value) element
         WHERE jsonb_typeof(element)<>'string' OR element#>>'{}' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') END)
   AND EXISTS(SELECT FROM public.ue_authority_acceptances a WHERE a.organization_id=row_org AND a.instrument_type='mandate'
     AND a.instrument_id=m.id AND a.accepted_by=actor AND isfinite(a.accepted_at) AND a.accepted_at<=clock_timestamp()))) IS TRUE INTO answer;
 PERFORM set_config('ue.proof_recovery_org',coalesce(prior_0,''),true);
 PERFORM set_config('ue.proof_recovery_decision',coalesce(prior_1,''),true);
 PERFORM set_config('ue.proof_recovery_request',coalesce(prior_2,''),true);
 PERFORM set_config('app.current_org_id',coalesce(prior_3,''),true);
 PERFORM set_config('app.current_user_id',coalesce(prior_4,''),true);
 RETURN coalesce(answer,false);
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.proof_recovery_org',coalesce(prior_0,''),true);
 PERFORM set_config('ue.proof_recovery_decision',coalesce(prior_1,''),true);
 PERFORM set_config('ue.proof_recovery_request',coalesce(prior_2,''),true);
 PERFORM set_config('app.current_org_id',coalesce(prior_3,''),true);
 PERFORM set_config('app.current_user_id',coalesce(prior_4,''),true); RAISE;
END;$proof_reader$;
ALTER FUNCTION public.ue_decision_proof_recovery_actor(uuid,uuid,uuid,text) OWNER TO nzila_auth_org_authority_reader;
REVOKE ALL ON FUNCTION public.ue_decision_proof_recovery_actor(uuid,uuid,uuid,text) FROM PUBLIC,union_eyes_runtime,union_eyes_system;
GRANT EXECUTE ON FUNCTION public.ue_decision_proof_recovery_actor(uuid,uuid,uuid,text) TO ue_v2_owner,union_eyes_runtime;
CREATE FUNCTION public.ue_decision_proof_recovery_live(recovery uuid) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $proof_reader$
DECLARE caller text:=coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user);
 prior_0 text:=current_setting('ue.proof_recovery_org',true);
 prior_1 text:=current_setting('ue.proof_recovery_decision',true);
 prior_2 text:=current_setting('ue.proof_recovery_request',true);
 prior_3 text:=current_setting('app.current_org_id',true);
 prior_4 text:=current_setting('app.current_user_id',true); q record; attempt_row record; p record; v record; policy_request record;
 votes integer:=0; answer boolean; named text[]; configured text[]; voter text;
BEGIN
 IF recovery IS NULL OR caller NOT IN ('union_eyes_runtime','union_eyes_system') THEN RETURN false; END IF;
 -- Internal request-ID scope grants no caller identity. Runtime organization scope is retained until its actual session is verified.
 PERFORM set_config('ue.proof_recovery_request',recovery::text,true);
 SELECT id,organization_id,decision_id,claim_id,envelope_sha256,base_generation,terminal_recovery_id,failure_code,failure_class,purpose,actor_id,authority_mandate_id,policy_version_id,policy_sha256,approval_request_id,created_at,expires_at,recovery_mode,evidence_reference INTO q FROM public.ue_decision_proof_recovery_requests WHERE id=recovery;
 IF NOT FOUND THEN PERFORM set_config('ue.proof_recovery_org',coalesce(prior_0,''),true);
 PERFORM set_config('ue.proof_recovery_decision',coalesce(prior_1,''),true);
 PERFORM set_config('ue.proof_recovery_request',coalesce(prior_2,''),true);
 PERFORM set_config('app.current_org_id',coalesce(prior_3,''),true);
 PERFORM set_config('app.current_user_id',coalesce(prior_4,''),true); RETURN false; END IF;
 IF caller='union_eyes_runtime' AND (q.actor_id IS DISTINCT FROM nullif(current_setting('app.current_user_id',true),'')
   OR q.organization_id::text IS DISTINCT FROM nullif(current_setting('app.current_org_id',true),'')
   OR user_management.auth_business_org_authorized(q.organization_id,NULL::text[]) IS NOT TRUE) THEN PERFORM set_config('ue.proof_recovery_org',coalesce(prior_0,''),true);
 PERFORM set_config('ue.proof_recovery_decision',coalesce(prior_1,''),true);
 PERFORM set_config('ue.proof_recovery_request',coalesce(prior_2,''),true);
 PERFORM set_config('app.current_org_id',coalesce(prior_3,''),true);
 PERFORM set_config('app.current_user_id',coalesce(prior_4,''),true); RETURN false; END IF;
 PERFORM set_config('ue.proof_recovery_org',q.organization_id::text,true);
 PERFORM set_config('ue.proof_recovery_decision',q.decision_id::text,true);
 PERFORM set_config('app.current_org_id',q.organization_id::text,true);
 PERFORM set_config('app.current_user_id',q.actor_id,true);
 SELECT (
 (SELECT count(*)=1 AND bool_and(u.is_active IS TRUE AND u.lifecycle_state='active' AND ou.is_active IS TRUE)
 FROM user_management.users u JOIN user_management.organization_users ou ON ou.user_id=u.user_id
 WHERE u.user_id=q.actor_id AND ou.organization_id=q.organization_id) AND NOT EXISTS(SELECT FROM public.ue_authority_recusals
 WHERE organization_id=q.organization_id AND principal_user_id=q.actor_id
 AND ((resource_type='proof_obligation' AND resource_id=q.decision_id) OR (resource_type='case' AND resource_id=q.claim_id))
 AND ((lifted_at IS NOT NULL AND isfinite(declared_at) AND isfinite(lifted_at)
  AND lifted_at >= declared_at AND lifted_at <= clock_timestamp()
  AND lifted_by IS NOT NULL AND lifted_by <> principal_user_id
  AND length(lifted_by) BETWEEN 1 AND 255 AND lifted_by = btrim(lifted_by)
  AND lifted_by !~ '[[:cntrl:]]') IS NOT TRUE))
 AND NOT EXISTS(SELECT FROM public.ue_authority_mandates operational WHERE operational.organization_id=q.organization_id
   AND operational.principal_user_id=q.actor_id AND operational.kind IN ('executive_office','financial') AND operational.status='active' AND operational.revoked_at IS NULL
 AND isfinite(operational.effective_at) AND isfinite(operational.expires_at)
 AND operational.effective_at<=clock_timestamp() AND operational.expires_at>clock_timestamp() AND operational.expires_at>operational.effective_at
 AND btrim(operational.source_instrument)<>'' AND operational.granted_by<>operational.principal_user_id
   AND (operational.requires_acceptance IS NOT TRUE OR EXISTS(SELECT FROM public.ue_authority_acceptances a
     WHERE a.organization_id=q.organization_id AND a.instrument_type='mandate' AND a.instrument_id=operational.id
       AND a.accepted_by=q.actor_id AND isfinite(a.accepted_at) AND a.accepted_at<=clock_timestamp())))
 AND EXISTS(SELECT FROM public.ue_authority_mandates m WHERE m.organization_id=q.organization_id AND m.principal_user_id=q.actor_id
   AND m.kind='governance_review' AND m.status='active' AND m.revoked_at IS NULL
 AND isfinite(m.effective_at) AND isfinite(m.expires_at)
 AND m.effective_at<=clock_timestamp() AND m.expires_at>clock_timestamp() AND m.expires_at>m.effective_at
 AND btrim(m.source_instrument)<>'' AND m.granted_by<>m.principal_user_id AND m.id=q.authority_mandate_id
   AND m.powers @> ARRAY['recover_proof']::text[] AND NOT EXISTS(SELECT FROM unnest(m.powers) power WHERE btrim(power)='' OR power<>btrim(power))
   AND jsonb_typeof(m.scope)='object' AND (m.scope-ARRAY['unitIds','territoryIds','resourceIds','accountIds','classificationCeiling'])='{}'::jsonb
   AND jsonb_typeof(m.scope->'resourceIds')='array' AND m.scope->'resourceIds' @> jsonb_build_array(q.decision_id::text)
   AND NOT EXISTS(SELECT FROM jsonb_each(m.scope) field WHERE
     CASE WHEN field.key='classificationCeiling' THEN field.value NOT IN ('"standard"'::jsonb,'"confidential"'::jsonb)
       WHEN jsonb_typeof(field.value)<>'array' THEN true ELSE EXISTS(SELECT FROM jsonb_array_elements(field.value) element
         WHERE jsonb_typeof(element)<>'string' OR element#>>'{}' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') END)
   AND EXISTS(SELECT FROM public.ue_authority_acceptances a WHERE a.organization_id=q.organization_id AND a.instrument_type='mandate'
     AND a.instrument_id=m.id AND a.accepted_by=q.actor_id AND isfinite(a.accepted_at) AND a.accepted_at<=clock_timestamp()))) IS TRUE INTO answer;
 IF NOT coalesce(answer,false) THEN PERFORM set_config('ue.proof_recovery_org',coalesce(prior_0,''),true);
 PERFORM set_config('ue.proof_recovery_decision',coalesce(prior_1,''),true);
 PERFORM set_config('ue.proof_recovery_request',coalesce(prior_2,''),true);
 PERFORM set_config('app.current_org_id',coalesce(prior_3,''),true);
 PERFORM set_config('app.current_user_id',coalesce(prior_4,''),true); RETURN false; END IF;
 SELECT id,organization_id,decision_id,claim_id,envelope_sha256,generation,attempt_budget,status,recovery_mode INTO attempt_row FROM public.ue_decision_proof_recovery_attempts WHERE id=recovery AND organization_id=q.organization_id
   AND decision_id=q.decision_id AND claim_id=q.claim_id AND envelope_sha256=q.envelope_sha256
   AND generation=q.base_generation+1 AND recovery_mode=q.recovery_mode AND status IN ('pending','processing');
 IF NOT FOUND OR NOT isfinite(q.created_at) OR NOT isfinite(q.expires_at) OR q.created_at>clock_timestamp()
   OR q.expires_at<=clock_timestamp() OR q.expires_at<=q.created_at THEN PERFORM set_config('ue.proof_recovery_org',coalesce(prior_0,''),true);
 PERFORM set_config('ue.proof_recovery_decision',coalesce(prior_1,''),true);
 PERFORM set_config('ue.proof_recovery_request',coalesce(prior_2,''),true);
 PERFORM set_config('app.current_org_id',coalesce(prior_3,''),true);
 PERFORM set_config('app.current_user_id',coalesce(prior_4,''),true); RETURN false; END IF;
 IF NOT EXISTS(SELECT FROM public.ue_decision_proof_obligations o WHERE o.decision_id=q.decision_id AND o.organization_id=q.organization_id
   AND o.claim_id=q.claim_id AND o.envelope_sha256=q.envelope_sha256 AND o.status='quarantined')
   OR q.base_generation<>(SELECT coalesce(max(generation),0) FROM public.ue_decision_proof_recovery_attempts
     WHERE organization_id=q.organization_id AND decision_id=q.decision_id AND id<>recovery)
   OR q.terminal_recovery_id IS DISTINCT FROM (SELECT id FROM public.ue_decision_proof_recovery_attempts
     WHERE organization_id=q.organization_id AND decision_id=q.decision_id AND id<>recovery ORDER BY generation DESC LIMIT 1)
   OR (q.terminal_recovery_id IS NOT NULL AND NOT EXISTS(SELECT FROM public.ue_decision_proof_recovery_attempts
     WHERE id=q.terminal_recovery_id AND organization_id=q.organization_id AND decision_id=q.decision_id AND status='quarantined'))
   THEN PERFORM set_config('ue.proof_recovery_org',coalesce(prior_0,''),true);
 PERFORM set_config('ue.proof_recovery_decision',coalesce(prior_1,''),true);
 PERFORM set_config('ue.proof_recovery_request',coalesce(prior_2,''),true);
 PERFORM set_config('app.current_org_id',coalesce(prior_3,''),true);
 PERFORM set_config('app.current_user_id',coalesce(prior_4,''),true); RETURN false; END IF;
 SELECT id,organization_id,instrument_kind,instrument_key,version,content,content_sha256,authored_by,approved_by,approved_at,approval_request_id INTO p FROM public.ue_governance_instrument_versions WHERE organization_id=q.organization_id AND id=q.policy_version_id
   AND instrument_kind='policy' AND instrument_key='proof-recovery' AND approved_at IS NOT NULL AND approved_at<=clock_timestamp()
   AND authored_by<>approved_by AND content_sha256=q.policy_sha256
   AND content_sha256=encode(sha256(convert_to(public.ue_case_decision_compact_json_v1(content),'UTF8')),'hex')
   AND version=(SELECT max(version) FROM public.ue_governance_instrument_versions WHERE organization_id=q.organization_id
     AND instrument_kind='policy' AND instrument_key='proof-recovery' AND approved_at IS NOT NULL);
 IF NOT FOUND THEN PERFORM set_config('ue.proof_recovery_org',coalesce(prior_0,''),true);
 PERFORM set_config('ue.proof_recovery_decision',coalesce(prior_1,''),true);
 PERFORM set_config('ue.proof_recovery_request',coalesce(prior_2,''),true);
 PERFORM set_config('app.current_org_id',coalesce(prior_3,''),true);
 PERFORM set_config('app.current_user_id',coalesce(prior_4,''),true); RETURN false; END IF;
 SELECT id INTO policy_request FROM public.ue_authority_approval_requests WHERE organization_id=q.organization_id
   AND id=p.approval_request_id AND subject_type='instrument_version' AND subject_id=p.id AND status='satisfied';
 IF NOT FOUND OR NOT EXISTS(SELECT FROM public.ue_authority_approval_decisions d WHERE d.organization_id=q.organization_id
   AND d.approval_request_id=policy_request.id AND d.decision='approved' AND d.delegation_id IS NULL
   AND d.approver_user_id=d.authority_line_user_id AND d.approver_user_id=p.approved_by AND d.approver_user_id<>p.authored_by)
   THEN PERFORM set_config('ue.proof_recovery_org',coalesce(prior_0,''),true);
 PERFORM set_config('ue.proof_recovery_decision',coalesce(prior_1,''),true);
 PERFORM set_config('ue.proof_recovery_request',coalesce(prior_2,''),true);
 PERFORM set_config('app.current_org_id',coalesce(prior_3,''),true);
 PERFORM set_config('app.current_user_id',coalesce(prior_4,''),true); RETURN false; END IF;
 IF jsonb_typeof(p.content)<>'object' OR (p.content-ARRAY['schema','organizationId','allowedFailureClasses','maxRecoveryGenerations',
   'maxAttemptsPerRecovery','authorizationMinutes','approverIds'])<>'{}'::jsonb
   OR NOT(p.content ?& ARRAY['schema','organizationId','allowedFailureClasses','maxRecoveryGenerations','maxAttemptsPerRecovery','authorizationMinutes','approverIds'])
   OR p.content->>'schema' IS DISTINCT FROM 'ue.proof-recovery-policy.v1' OR p.content->>'organizationId' IS DISTINCT FROM q.organization_id::text
   OR EXISTS(SELECT FROM unnest(ARRAY['maxRecoveryGenerations','maxAttemptsPerRecovery','authorizationMinutes']) key
     WHERE jsonb_typeof(p.content->key)<>'number' OR p.content->>key !~ '^[0-9]+$')
   OR (p.content->>'maxRecoveryGenerations')::integer NOT BETWEEN 1 AND 3
   OR (p.content->>'maxAttemptsPerRecovery')::integer NOT BETWEEN 1 AND 12
   OR (p.content->>'authorizationMinutes')::integer NOT BETWEEN 1 AND 1440
   OR attempt_row.generation>(p.content->>'maxRecoveryGenerations')::integer OR attempt_row.attempt_budget>(p.content->>'maxAttemptsPerRecovery')::integer
   OR attempt_row.attempt_budget<1 OR q.expires_at>q.created_at+make_interval(mins=>(p.content->>'authorizationMinutes')::integer)
   OR jsonb_typeof(p.content->'allowedFailureClasses')<>'array' OR NOT(p.content->'allowedFailureClasses' ? q.failure_class)
   OR EXISTS(SELECT FROM jsonb_array_elements(p.content->'allowedFailureClasses') c WHERE jsonb_typeof(c)<>'string')
   OR EXISTS(SELECT FROM jsonb_array_elements_text(p.content->'allowedFailureClasses') c
      WHERE c NOT IN ('transient_provider','signing_key_unavailable','transient_ledger','unknown_exhausted'))
   OR q.purpose NOT IN ('provider_restored','signing_material_restored','ledger_restored','existing_receipt_reconciliation')
   OR q.recovery_mode NOT IN ('resettle','verify_existing') OR (q.failure_class='unknown_exhausted' AND q.recovery_mode<>'verify_existing')
   OR jsonb_typeof(p.content->'approverIds')<>'array' OR jsonb_array_length(p.content->'approverIds') NOT BETWEEN 2 AND 10
   OR EXISTS(SELECT FROM jsonb_array_elements(p.content->'approverIds') person WHERE jsonb_typeof(person)<>'string')
   THEN PERFORM set_config('ue.proof_recovery_org',coalesce(prior_0,''),true);
 PERFORM set_config('ue.proof_recovery_decision',coalesce(prior_1,''),true);
 PERFORM set_config('ue.proof_recovery_request',coalesce(prior_2,''),true);
 PERFORM set_config('app.current_org_id',coalesce(prior_3,''),true);
 PERFORM set_config('app.current_user_id',coalesce(prior_4,''),true); RETURN false; END IF;
 SELECT array_agg(value ORDER BY value) INTO configured FROM jsonb_array_elements_text(p.content->'approverIds');
 IF cardinality(configured)<>(SELECT count(DISTINCT value) FROM unnest(configured) value)
   OR EXISTS(SELECT FROM unnest(configured) value WHERE length(value) NOT BETWEEN 1 AND 255 OR value<>btrim(value) OR value~'[[:cntrl:]]')
   THEN PERFORM set_config('ue.proof_recovery_org',coalesce(prior_0,''),true);
 PERFORM set_config('ue.proof_recovery_decision',coalesce(prior_1,''),true);
 PERFORM set_config('ue.proof_recovery_request',coalesce(prior_2,''),true);
 PERFORM set_config('app.current_org_id',coalesce(prior_3,''),true);
 PERFORM set_config('app.current_user_id',coalesce(prior_4,''),true); RETURN false; END IF;
 SELECT id,named_approver_ids,subject_author_id INTO v FROM public.ue_authority_approval_requests WHERE id=q.approval_request_id AND organization_id=q.organization_id
   AND subject_type='decision_proof_recovery' AND subject_id=q.id AND status='satisfied' AND risk_class='critical'
   AND required_approvals=2 AND proposed_by=q.actor_id;
 IF NOT FOUND THEN PERFORM set_config('ue.proof_recovery_org',coalesce(prior_0,''),true);
 PERFORM set_config('ue.proof_recovery_decision',coalesce(prior_1,''),true);
 PERFORM set_config('ue.proof_recovery_request',coalesce(prior_2,''),true);
 PERFORM set_config('app.current_org_id',coalesce(prior_3,''),true);
 PERFORM set_config('app.current_user_id',coalesce(prior_4,''),true); RETURN false; END IF;
 SELECT array_agg(value ORDER BY value) INTO named FROM unnest(v.named_approver_ids) value;
 IF named IS DISTINCT FROM configured OR q.actor_id=ANY(configured)
   OR EXISTS(SELECT FROM public.ue_authority_approval_decisions WHERE organization_id=q.organization_id
     AND approval_request_id=v.id AND decision='rejected') THEN PERFORM set_config('ue.proof_recovery_org',coalesce(prior_0,''),true);
 PERFORM set_config('ue.proof_recovery_decision',coalesce(prior_1,''),true);
 PERFORM set_config('ue.proof_recovery_request',coalesce(prior_2,''),true);
 PERFORM set_config('app.current_org_id',coalesce(prior_3,''),true);
 PERFORM set_config('app.current_user_id',coalesce(prior_4,''),true); RETURN false; END IF;
 FOR voter IN SELECT DISTINCT d.approver_user_id FROM public.ue_authority_approval_decisions d
   WHERE d.organization_id=q.organization_id AND d.approval_request_id=v.id AND d.decision='approved' AND d.delegation_id IS NULL
     AND d.approver_user_id=d.authority_line_user_id AND d.approver_user_id=ANY(configured)
     AND d.approver_user_id<>q.actor_id AND d.approver_user_id IS DISTINCT FROM v.subject_author_id
 LOOP
   PERFORM set_config('app.current_user_id',voter,true);
   SELECT ((SELECT count(*)=1 AND bool_and(u.is_active IS TRUE AND u.lifecycle_state='active' AND ou.is_active IS TRUE AND (CASE WHEN q.organization_id='00000000-0000-0000-0000-000000000000'::uuid THEN lower(ou.role) IN ('executive') ELSE lower(ou.role) IN ('secretary_treasurer','vice_president','president') END))
 FROM user_management.users u JOIN user_management.organization_users ou ON ou.user_id=u.user_id
 WHERE u.user_id=voter AND ou.organization_id=q.organization_id) AND NOT EXISTS(SELECT FROM public.ue_authority_recusals
 WHERE organization_id=q.organization_id AND principal_user_id=voter
 AND ((resource_type='proof_obligation' AND resource_id=q.decision_id) OR (resource_type='case' AND resource_id=q.claim_id))
 AND ((lifted_at IS NOT NULL AND isfinite(declared_at) AND isfinite(lifted_at)
  AND lifted_at >= declared_at AND lifted_at <= clock_timestamp()
  AND lifted_by IS NOT NULL AND lifted_by <> principal_user_id
  AND length(lifted_by) BETWEEN 1 AND 255 AND lifted_by = btrim(lifted_by)
  AND lifted_by !~ '[[:cntrl:]]') IS NOT TRUE))
     AND NOT EXISTS(SELECT FROM public.ue_authority_recusals WHERE organization_id=q.organization_id AND principal_user_id=voter
       AND resource_type='approval_request' AND resource_id=v.id AND ((lifted_at IS NOT NULL AND isfinite(declared_at) AND isfinite(lifted_at)
  AND lifted_at >= declared_at AND lifted_at <= clock_timestamp()
  AND lifted_by IS NOT NULL AND lifted_by <> principal_user_id
  AND length(lifted_by) BETWEEN 1 AND 255 AND lifted_by = btrim(lifted_by)
  AND lifted_by !~ '[[:cntrl:]]') IS NOT TRUE))) IS TRUE INTO answer;
   IF coalesce(answer,false) THEN votes:=votes+1; END IF;
 END LOOP;
 PERFORM set_config('ue.proof_recovery_org',coalesce(prior_0,''),true);
 PERFORM set_config('ue.proof_recovery_decision',coalesce(prior_1,''),true);
 PERFORM set_config('ue.proof_recovery_request',coalesce(prior_2,''),true);
 PERFORM set_config('app.current_org_id',coalesce(prior_3,''),true);
 PERFORM set_config('app.current_user_id',coalesce(prior_4,''),true);
 RETURN votes>=2;
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.proof_recovery_org',coalesce(prior_0,''),true);
 PERFORM set_config('ue.proof_recovery_decision',coalesce(prior_1,''),true);
 PERFORM set_config('ue.proof_recovery_request',coalesce(prior_2,''),true);
 PERFORM set_config('app.current_org_id',coalesce(prior_3,''),true);
 PERFORM set_config('app.current_user_id',coalesce(prior_4,''),true); RAISE;
END;$proof_reader$;
ALTER FUNCTION public.ue_decision_proof_recovery_live(uuid) OWNER TO nzila_auth_org_authority_reader;
REVOKE ALL ON FUNCTION public.ue_decision_proof_recovery_live(uuid) FROM PUBLIC,union_eyes_runtime,union_eyes_system;
GRANT EXECUTE ON FUNCTION public.ue_decision_proof_recovery_live(uuid) TO ue_v2_owner,union_eyes_runtime,union_eyes_system;
REVOKE CREATE ON SCHEMA public FROM nzila_auth_org_authority_reader;
--> statement-breakpoint
ALTER TABLE public.ue_decision_proof_recovery_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ue_decision_proof_recovery_requests FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ue_decision_proof_recovery_requests FROM PUBLIC,union_eyes_runtime,union_eyes_system;
REVOKE SELECT ("id","organization_id","decision_id","claim_id","envelope_sha256","base_generation","terminal_recovery_id","failure_code","failure_class","recovery_mode","purpose","evidence_reference","actor_id","authority_mandate_id","policy_version_id","policy_sha256","approval_request_id","created_at","expires_at") ON public.ue_decision_proof_recovery_requests FROM PUBLIC,union_eyes_runtime,union_eyes_system;
REVOKE INSERT ("id","organization_id","decision_id","claim_id","envelope_sha256","base_generation","terminal_recovery_id","failure_code","failure_class","recovery_mode","purpose","evidence_reference","actor_id","authority_mandate_id","policy_version_id","policy_sha256","approval_request_id","created_at","expires_at") ON public.ue_decision_proof_recovery_requests FROM PUBLIC,union_eyes_runtime,union_eyes_system;
REVOKE UPDATE ("id","organization_id","decision_id","claim_id","envelope_sha256","base_generation","terminal_recovery_id","failure_code","failure_class","recovery_mode","purpose","evidence_reference","actor_id","authority_mandate_id","policy_version_id","policy_sha256","approval_request_id","created_at","expires_at") ON public.ue_decision_proof_recovery_requests FROM PUBLIC,union_eyes_runtime,union_eyes_system;
REVOKE REFERENCES ("id","organization_id","decision_id","claim_id","envelope_sha256","base_generation","terminal_recovery_id","failure_code","failure_class","recovery_mode","purpose","evidence_reference","actor_id","authority_mandate_id","policy_version_id","policy_sha256","approval_request_id","created_at","expires_at") ON public.ue_decision_proof_recovery_requests FROM PUBLIC,union_eyes_runtime,union_eyes_system;
GRANT SELECT ("id","organization_id","decision_id","claim_id","envelope_sha256","base_generation","terminal_recovery_id","failure_code","failure_class","recovery_mode","purpose","evidence_reference","actor_id","authority_mandate_id","policy_version_id","policy_sha256","approval_request_id","created_at","expires_at") ON public.ue_decision_proof_recovery_requests TO union_eyes_runtime;
GRANT SELECT ("id","organization_id","decision_id","claim_id","envelope_sha256","base_generation","terminal_recovery_id","failure_code","failure_class","recovery_mode","purpose","evidence_reference","actor_id","authority_mandate_id","policy_version_id","policy_sha256","approval_request_id","created_at","expires_at") ON public.ue_decision_proof_recovery_requests TO union_eyes_system;
CREATE POLICY ue_proof_recovery_read ON public.ue_decision_proof_recovery_requests FOR SELECT TO union_eyes_runtime USING (
        organization_id::text=nullif(current_setting('app.current_org_id',true),'')
        AND public.ue_decision_proof_recovery_actor(organization_id,decision_id,claim_id,nullif(current_setting('app.current_user_id',true),'')));
CREATE POLICY ue_proof_recovery_worker_read ON public.ue_decision_proof_recovery_requests FOR SELECT TO union_eyes_system USING (true);
CREATE POLICY "ue_v2_verified_business_session" ON public."ue_decision_proof_recovery_requests" AS RESTRICTIVE FOR ALL TO union_eyes_runtime USING ((SELECT user_management.auth_business_org_authorized(NULLIF(current_setting('app.current_org_id',true),'')::uuid,NULL::text[]))) WITH CHECK ((SELECT user_management.auth_business_org_authorized(NULLIF(current_setting('app.current_org_id',true),'')::uuid,NULL::text[])));
GRANT INSERT ("id","organization_id","decision_id","claim_id","envelope_sha256","base_generation","terminal_recovery_id","failure_code","failure_class","recovery_mode","purpose","evidence_reference","actor_id","authority_mandate_id","policy_version_id","policy_sha256","approval_request_id","created_at","expires_at") ON public.ue_decision_proof_recovery_requests TO union_eyes_runtime;
CREATE POLICY ue_proof_recovery_insert ON public.ue_decision_proof_recovery_requests FOR INSERT TO union_eyes_runtime WITH CHECK (
          organization_id::text=nullif(current_setting('app.current_org_id',true),'')
          AND public.ue_decision_proof_recovery_actor(organization_id,decision_id,claim_id,nullif(current_setting('app.current_user_id',true),'')));
ALTER TABLE public.ue_decision_proof_recovery_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ue_decision_proof_recovery_attempts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ue_decision_proof_recovery_attempts FROM PUBLIC,union_eyes_runtime,union_eyes_system;
REVOKE SELECT ("id","organization_id","decision_id","claim_id","envelope_sha256","generation","attempt_budget","recovery_mode","status","attempts","lease_id","lease_expires_at","next_attempt_at","created_at","finished_at","audit_record_id","failure_code") ON public.ue_decision_proof_recovery_attempts FROM PUBLIC,union_eyes_runtime,union_eyes_system;
REVOKE INSERT ("id","organization_id","decision_id","claim_id","envelope_sha256","generation","attempt_budget","recovery_mode","status","attempts","lease_id","lease_expires_at","next_attempt_at","created_at","finished_at","audit_record_id","failure_code") ON public.ue_decision_proof_recovery_attempts FROM PUBLIC,union_eyes_runtime,union_eyes_system;
REVOKE UPDATE ("id","organization_id","decision_id","claim_id","envelope_sha256","generation","attempt_budget","recovery_mode","status","attempts","lease_id","lease_expires_at","next_attempt_at","created_at","finished_at","audit_record_id","failure_code") ON public.ue_decision_proof_recovery_attempts FROM PUBLIC,union_eyes_runtime,union_eyes_system;
REVOKE REFERENCES ("id","organization_id","decision_id","claim_id","envelope_sha256","generation","attempt_budget","recovery_mode","status","attempts","lease_id","lease_expires_at","next_attempt_at","created_at","finished_at","audit_record_id","failure_code") ON public.ue_decision_proof_recovery_attempts FROM PUBLIC,union_eyes_runtime,union_eyes_system;
GRANT SELECT ("id","organization_id","decision_id","claim_id","envelope_sha256","generation","attempt_budget","recovery_mode","status","attempts","lease_id","lease_expires_at","next_attempt_at","created_at","finished_at","audit_record_id","failure_code") ON public.ue_decision_proof_recovery_attempts TO union_eyes_runtime;
GRANT SELECT ("id","organization_id","decision_id","claim_id","envelope_sha256","generation","attempt_budget","recovery_mode","status","attempts","lease_id","lease_expires_at","next_attempt_at","created_at","finished_at","audit_record_id","failure_code") ON public.ue_decision_proof_recovery_attempts TO union_eyes_system;
CREATE POLICY ue_proof_recovery_read ON public.ue_decision_proof_recovery_attempts FOR SELECT TO union_eyes_runtime USING (
        organization_id::text=nullif(current_setting('app.current_org_id',true),'')
        AND public.ue_decision_proof_recovery_actor(organization_id,decision_id,claim_id,nullif(current_setting('app.current_user_id',true),'')));
CREATE POLICY ue_proof_recovery_worker_read ON public.ue_decision_proof_recovery_attempts FOR SELECT TO union_eyes_system USING (true);
CREATE POLICY "ue_v2_verified_business_session" ON public."ue_decision_proof_recovery_attempts" AS RESTRICTIVE FOR ALL TO union_eyes_runtime USING ((SELECT user_management.auth_business_org_authorized(NULLIF(current_setting('app.current_org_id',true),'')::uuid,NULL::text[]))) WITH CHECK ((SELECT user_management.auth_business_org_authorized(NULLIF(current_setting('app.current_org_id',true),'')::uuid,NULL::text[])));
GRANT INSERT ("id","organization_id","decision_id","claim_id","envelope_sha256","generation","attempt_budget","recovery_mode","status","attempts","lease_id","lease_expires_at","next_attempt_at","created_at","finished_at","audit_record_id","failure_code") ON public.ue_decision_proof_recovery_attempts TO union_eyes_runtime;
CREATE POLICY ue_proof_recovery_insert ON public.ue_decision_proof_recovery_attempts FOR INSERT TO union_eyes_runtime WITH CHECK (
          organization_id::text=nullif(current_setting('app.current_org_id',true),'')
          AND public.ue_decision_proof_recovery_actor(organization_id,decision_id,claim_id,nullif(current_setting('app.current_user_id',true),'')));
GRANT UPDATE ("status","attempts","lease_id","lease_expires_at","next_attempt_at","finished_at","audit_record_id","failure_code") ON public.ue_decision_proof_recovery_attempts TO union_eyes_system;
CREATE POLICY ue_proof_recovery_worker_transition ON public.ue_decision_proof_recovery_attempts FOR UPDATE TO union_eyes_system USING (true) WITH CHECK (true);
ALTER TABLE public.ue_decision_proof_attempt_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ue_decision_proof_attempt_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ue_decision_proof_attempt_events FROM PUBLIC,union_eyes_runtime,union_eyes_system;
REVOKE SELECT ("id","organization_id","decision_id","claim_id","recovery_id","generation","event","status","attempts","lease_id","failure_code","audit_record_id","recorded_at") ON public.ue_decision_proof_attempt_events FROM PUBLIC,union_eyes_runtime,union_eyes_system;
REVOKE INSERT ("id","organization_id","decision_id","claim_id","recovery_id","generation","event","status","attempts","lease_id","failure_code","audit_record_id","recorded_at") ON public.ue_decision_proof_attempt_events FROM PUBLIC,union_eyes_runtime,union_eyes_system;
REVOKE UPDATE ("id","organization_id","decision_id","claim_id","recovery_id","generation","event","status","attempts","lease_id","failure_code","audit_record_id","recorded_at") ON public.ue_decision_proof_attempt_events FROM PUBLIC,union_eyes_runtime,union_eyes_system;
REVOKE REFERENCES ("id","organization_id","decision_id","claim_id","recovery_id","generation","event","status","attempts","lease_id","failure_code","audit_record_id","recorded_at") ON public.ue_decision_proof_attempt_events FROM PUBLIC,union_eyes_runtime,union_eyes_system;
GRANT SELECT ("id","organization_id","decision_id","claim_id","recovery_id","generation","event","status","attempts","lease_id","failure_code","audit_record_id","recorded_at") ON public.ue_decision_proof_attempt_events TO union_eyes_runtime;
GRANT SELECT ("id","organization_id","decision_id","claim_id","recovery_id","generation","event","status","attempts","lease_id","failure_code","audit_record_id","recorded_at") ON public.ue_decision_proof_attempt_events TO union_eyes_system;
CREATE POLICY ue_proof_recovery_read ON public.ue_decision_proof_attempt_events FOR SELECT TO union_eyes_runtime USING (
        organization_id::text=nullif(current_setting('app.current_org_id',true),'')
        AND public.ue_decision_proof_recovery_actor(organization_id,decision_id,claim_id,nullif(current_setting('app.current_user_id',true),'')));
CREATE POLICY ue_proof_recovery_worker_read ON public.ue_decision_proof_attempt_events FOR SELECT TO union_eyes_system USING (true);
CREATE POLICY "ue_v2_verified_business_session" ON public."ue_decision_proof_attempt_events" AS RESTRICTIVE FOR ALL TO union_eyes_runtime USING ((SELECT user_management.auth_business_org_authorized(NULLIF(current_setting('app.current_org_id',true),'')::uuid,NULL::text[]))) WITH CHECK ((SELECT user_management.auth_business_org_authorized(NULLIF(current_setting('app.current_org_id',true),'')::uuid,NULL::text[])));
GRANT INSERT ("id","organization_id","decision_id","claim_id","recovery_id","generation","event","status","attempts","lease_id","failure_code","audit_record_id","recorded_at") ON public.ue_decision_proof_attempt_events TO union_eyes_runtime;
GRANT INSERT ("id","organization_id","decision_id","claim_id","recovery_id","generation","event","status","attempts","lease_id","failure_code","audit_record_id","recorded_at") ON public.ue_decision_proof_attempt_events TO union_eyes_system;
CREATE POLICY ue_proof_recovery_history_record ON public.ue_decision_proof_attempt_events FOR INSERT TO union_eyes_runtime
          WITH CHECK (organization_id::text=nullif(current_setting('app.current_org_id',true),'') AND pg_trigger_depth()>0);
CREATE POLICY ue_proof_recovery_history_worker_record ON public.ue_decision_proof_attempt_events FOR INSERT TO union_eyes_system WITH CHECK (pg_trigger_depth()>0);
GRANT SELECT ("decision_id","organization_id","claim_id","envelope_sha256","status","attempts","failure_code","created_at","audit_record_id") ON public.ue_decision_proof_obligations TO union_eyes_runtime;
GRANT SELECT ("failure_code","finished_at") ON public.ue_decision_proof_obligations TO union_eyes_system;
CREATE POLICY ue_proof_recovery_original_metadata ON public.ue_decision_proof_obligations FOR SELECT TO union_eyes_runtime USING (
      organization_id::text=nullif(current_setting('app.current_org_id',true),'')
      AND public.ue_decision_proof_recovery_actor(organization_id,decision_id,claim_id,nullif(current_setting('app.current_user_id',true),'')));
CREATE VIEW public.ue_decision_proof_recovery_inventory WITH (security_invoker=true,security_barrier=true) AS SELECT o.decision_id,o.organization_id,o.claim_id,o.envelope_sha256,
  coalesce(a.status,o.status) AS status,coalesce(a.attempts,o.attempts)::integer AS attempts,
  CASE WHEN a.id IS NULL THEN o.failure_code ELSE a.failure_code END AS failure_code,coalesce(a.generation,0)::integer AS recovery_generation,
  (o.attempts+coalesce((SELECT sum(h.attempts) FROM public.ue_decision_proof_recovery_attempts h
    WHERE h.organization_id=o.organization_id AND h.decision_id=o.decision_id),0))::integer AS lifetime_attempts,
  coalesce(a.attempt_budget,12)::integer AS generation_budget,a.id AS active_recovery_id,
  coalesce(a.audit_record_id,o.audit_record_id) AS audit_record_id,o.created_at
 FROM public.ue_decision_proof_obligations o
 LEFT JOIN LATERAL (SELECT r.id,r.status,r.attempts,r.failure_code,r.generation,r.attempt_budget,r.audit_record_id
   FROM public.ue_decision_proof_recovery_attempts r WHERE r.organization_id=o.organization_id AND r.decision_id=o.decision_id
   ORDER BY r.generation DESC LIMIT 1) a ON true;
REVOKE ALL ON public.ue_decision_proof_recovery_inventory FROM PUBLIC,union_eyes_runtime,union_eyes_system;
GRANT SELECT ON public.ue_decision_proof_recovery_inventory TO union_eyes_runtime,union_eyes_system;
--> statement-breakpoint
CREATE FUNCTION public."ue_proof_recovery_record_event"() RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $ue_guard$
DECLARE prior record; current_row record; recovery uuid; gen int; event_kind text;
BEGIN
 IF TG_TABLE_NAME='ue_decision_proof_obligations' THEN
   current_row:=NEW;recovery:=NULL;gen:=0;
   IF TG_OP='INSERT' THEN event_kind:='original_snapshot';
   ELSE
     IF NOT EXISTS(SELECT FROM public.ue_decision_proof_attempt_events e WHERE e.decision_id=NEW.decision_id AND e.generation=0) THEN
       INSERT INTO public.ue_decision_proof_attempt_events(organization_id,decision_id,claim_id,recovery_id,generation,event,status,attempts,lease_id,failure_code,audit_record_id)
       VALUES(OLD.organization_id,OLD.decision_id,OLD.claim_id,NULL,0,'original_snapshot',OLD.status,OLD.attempts,OLD.lease_id,OLD.failure_code,OLD.audit_record_id);
     END IF;
     event_kind:=CASE WHEN NEW.status='processing' THEN 'claimed' ELSE NEW.status END;
   END IF;
 ELSE current_row:=NEW;recovery:=NEW.id;gen:=NEW.generation;
   IF TG_OP='INSERT' THEN
     IF public.ue_decision_proof_recovery_live(NEW.id) IS NOT TRUE THEN
       RAISE EXCEPTION 'PROOF_RECOVERY_CURRENT_AUTHORITY_REQUIRED' USING ERRCODE='42501'; END IF;
     IF NOT EXISTS(SELECT FROM public.ue_decision_proof_attempt_events e WHERE e.decision_id=NEW.decision_id AND e.generation=0) THEN
       SELECT organization_id,decision_id,claim_id,status,attempts,NULL::uuid AS lease_id,failure_code,audit_record_id INTO prior
         FROM public.ue_decision_proof_obligations WHERE decision_id=NEW.decision_id AND organization_id=NEW.organization_id;
       INSERT INTO public.ue_decision_proof_attempt_events(organization_id,decision_id,claim_id,recovery_id,generation,event,status,attempts,lease_id,failure_code,audit_record_id)
       VALUES(prior.organization_id,prior.decision_id,prior.claim_id,NULL,0,'original_snapshot',prior.status,prior.attempts,prior.lease_id,prior.failure_code,prior.audit_record_id);
     END IF;
     event_kind:='recovery_admitted';
   ELSE event_kind:=CASE WHEN NEW.status='processing' THEN 'claimed' ELSE NEW.status END; END IF;
 END IF;
 INSERT INTO public.ue_decision_proof_attempt_events(organization_id,decision_id,claim_id,recovery_id,generation,event,status,attempts,lease_id,failure_code,audit_record_id)
 VALUES(current_row.organization_id,current_row.decision_id,current_row.claim_id,recovery,gen,event_kind,current_row.status,current_row.attempts,current_row.lease_id,current_row.failure_code,current_row.audit_record_id);
 RETURN NULL;
END;$ue_guard$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public."ue_proof_recovery_record_event"() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
--> statement-breakpoint
CREATE TRIGGER ue_proof_original_record_event AFTER INSERT OR UPDATE ON public.ue_decision_proof_obligations
  FOR EACH ROW EXECUTE FUNCTION public.ue_proof_recovery_record_event();
--> statement-breakpoint
CREATE FUNCTION public."ue_proof_recovery_request_guard"() RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $ue_guard$
DECLARE current_row record; policy record; expected_class text; expected_mode text; expected_purpose text; base_code text;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'PROOF_RECOVERY_REQUEST_RETAINED' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ue.proof-recovery:'||NEW.organization_id::text||':'||NEW.decision_id::text,0));
 IF NEW.actor_id IS DISTINCT FROM nullif(current_setting('app.current_user_id',true),'')
   OR public.ue_decision_proof_recovery_actor(NEW.organization_id,NEW.decision_id,NEW.claim_id,NEW.actor_id) IS NOT TRUE THEN
   RAISE EXCEPTION 'PROOF_RECOVERY_CURRENT_AUTHORITY_REQUIRED' USING ERRCODE='42501'; END IF;
 SELECT * INTO current_row FROM public.ue_decision_proof_recovery_inventory
  WHERE organization_id=NEW.organization_id AND decision_id=NEW.decision_id;
 IF NOT FOUND OR current_row.status<>'quarantined' OR current_row.claim_id<>NEW.claim_id
   OR current_row.envelope_sha256<>NEW.envelope_sha256 OR current_row.recovery_generation<>NEW.base_generation
   OR current_row.active_recovery_id IS DISTINCT FROM NEW.terminal_recovery_id OR current_row.failure_code IS DISTINCT FROM NEW.failure_code THEN
   RAISE EXCEPTION 'PROOF_RECOVERY_TERMINAL_SNAPSHOT_STALE' USING ERRCODE='23514'; END IF;
 base_code:=regexp_replace(NEW.failure_code,'_RETRY_EXHAUSTED$','');
 IF base_code='PROVIDER_OBJECT_UNAVAILABLE' THEN expected_class:='transient_provider';expected_mode:='resettle';expected_purpose:='provider_restored';
 ELSIF base_code IN ('LEDGER_SIGNING_KEY_UNAVAILABLE','HISTORICAL_SIGNING_KEY_UNAVAILABLE') THEN expected_class:='signing_key_unavailable';expected_mode:='resettle';expected_purpose:='signing_material_restored';
 ELSIF base_code='LEDGER_READ_UNAVAILABLE' THEN expected_class:='transient_ledger';expected_mode:='resettle';expected_purpose:='ledger_restored';
 ELSIF NEW.failure_code IN ('PROOF_RETRY_EXHAUSTED','PROOF_PENDING_RETRY_EXHAUSTED','LEASE_RETRY_EXHAUSTED') THEN expected_class:='unknown_exhausted';expected_mode:='verify_existing';expected_purpose:='existing_receipt_reconciliation';
 ELSE RAISE EXCEPTION 'PROOF_RECOVERY_FAILURE_PROHIBITED' USING ERRCODE='23514'; END IF;
 IF (NEW.failure_class,NEW.recovery_mode,NEW.purpose) IS DISTINCT FROM (expected_class,expected_mode,expected_purpose) THEN
   RAISE EXCEPTION 'PROOF_RECOVERY_CLASSIFICATION_SUBSTITUTED' USING ERRCODE='23514'; END IF;
 SELECT v.* INTO policy FROM public.ue_governance_instrument_versions v
  WHERE v.organization_id=NEW.organization_id AND v.instrument_kind='policy' AND v.instrument_key='proof-recovery'
    AND v.approved_at IS NOT NULL ORDER BY v.version DESC LIMIT 1;
 IF NOT FOUND OR policy.id<>NEW.policy_version_id OR policy.content_sha256<>NEW.policy_sha256
   OR policy.content->>'schema' IS DISTINCT FROM 'ue.proof-recovery-policy.v1' OR policy.content->>'organizationId' IS DISTINCT FROM NEW.organization_id::text
   OR policy.approved_by=policy.authored_by OR policy.approved_at>clock_timestamp() OR NOT isfinite(policy.approved_at)
   OR encode(sha256(convert_to(public.ue_case_decision_compact_json_v1(policy.content),'UTF8')),'hex')<>policy.content_sha256
   OR policy.content-ARRAY['schema','organizationId','allowedFailureClasses','maxRecoveryGenerations','maxAttemptsPerRecovery','authorizationMinutes','approverIds']<>'{}'::jsonb
   OR jsonb_typeof(policy.content->'allowedFailureClasses') IS DISTINCT FROM 'array'
   OR (policy.content->'allowedFailureClasses' ? NEW.failure_class) IS NOT TRUE
   OR jsonb_typeof(policy.content->'maxRecoveryGenerations') IS DISTINCT FROM 'number'
   OR (policy.content->>'maxRecoveryGenerations')::numeric NOT BETWEEN 1 AND 3
   OR trunc((policy.content->>'maxRecoveryGenerations')::numeric)<>(policy.content->>'maxRecoveryGenerations')::numeric
   OR NEW.base_generation>=(policy.content->>'maxRecoveryGenerations')::numeric
   OR jsonb_typeof(policy.content->'maxAttemptsPerRecovery') IS DISTINCT FROM 'number'
   OR (policy.content->>'maxAttemptsPerRecovery')::numeric NOT BETWEEN 1 AND 12
   OR trunc((policy.content->>'maxAttemptsPerRecovery')::numeric)<>(policy.content->>'maxAttemptsPerRecovery')::numeric
   OR jsonb_typeof(policy.content->'authorizationMinutes') IS DISTINCT FROM 'number'
   OR (policy.content->>'authorizationMinutes')::numeric NOT BETWEEN 1 AND 1440
   OR trunc((policy.content->>'authorizationMinutes')::numeric)<>(policy.content->>'authorizationMinutes')::numeric
   OR NEW.created_at>clock_timestamp()+interval '1 second' OR NEW.expires_at<=clock_timestamp()
   OR NEW.expires_at>NEW.created_at+make_interval(mins=>(policy.content->>'authorizationMinutes')::int)
   OR jsonb_typeof(policy.content->'approverIds') IS DISTINCT FROM 'array'
   OR jsonb_array_length(policy.content->'approverIds') NOT BETWEEN 2 AND 10
   OR (policy.content->'approverIds' ? NEW.actor_id) THEN
   RAISE EXCEPTION 'PROOF_RECOVERY_ADOPTED_POLICY_REQUIRED' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT FROM public.ue_authority_approval_requests q
   WHERE q.id=policy.approval_request_id AND q.organization_id=NEW.organization_id AND q.subject_type='instrument_version'
    AND q.subject_id=policy.id AND q.status='satisfied' AND EXISTS(SELECT FROM public.ue_authority_approval_decisions d
      WHERE d.organization_id=q.organization_id AND d.approval_request_id=q.id AND d.decision='approved'
       AND d.authority_line_user_id=policy.approved_by AND d.approver_user_id<>policy.authored_by))
   OR NOT EXISTS(SELECT FROM public.ue_authority_approval_requests q WHERE q.id=NEW.approval_request_id
     AND q.organization_id=NEW.organization_id AND q.subject_type='decision_proof_recovery' AND q.subject_id=NEW.id
     AND q.proposed_by=NEW.actor_id AND q.subject_author_id=NEW.actor_id AND q.required_approvals=2 AND q.risk_class='critical'
     AND q.eligible_capacities::text[]=ARRAY['executive']::text[] AND cardinality(q.adverse_user_ids)=0
     AND q.named_approver_ids::text[]=(SELECT array_agg(value::text ORDER BY value::text) FROM jsonb_array_elements_text(policy.content->'approverIds') value)) THEN
   RAISE EXCEPTION 'PROOF_RECOVERY_EXACT_KERNEL_REQUEST_REQUIRED' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END;$ue_guard$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public."ue_proof_recovery_request_guard"() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
--> statement-breakpoint
CREATE FUNCTION public."ue_proof_recovery_attempt_guard"() RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $ue_guard$
DECLARE request_row record; predecessor record; policy record;
BEGIN
 IF TG_OP IN ('DELETE','TRUNCATE') THEN RAISE EXCEPTION 'PROOF_RECOVERY_ATTEMPT_RETAINED' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN
   PERFORM pg_advisory_xact_lock(hashtextextended('ue.proof-recovery:'||NEW.organization_id::text||':'||NEW.decision_id::text,0));
   SELECT * INTO request_row FROM public.ue_decision_proof_recovery_requests WHERE id=NEW.id AND organization_id=NEW.organization_id;
   IF NOT FOUND OR NEW.decision_id<>request_row.decision_id OR NEW.claim_id<>request_row.claim_id
     OR NEW.envelope_sha256<>request_row.envelope_sha256 OR NEW.recovery_mode<>request_row.recovery_mode
     OR NEW.generation<>request_row.base_generation+1 OR NEW.status<>'pending' OR NEW.attempts<>0
     OR request_row.actor_id IS DISTINCT FROM nullif(current_setting('app.current_user_id',true),'') THEN
     RAISE EXCEPTION 'PROOF_RECOVERY_ATTEMPT_BINDING_INVALID' USING ERRCODE='23514'; END IF;
   SELECT * INTO predecessor FROM public.ue_decision_proof_recovery_inventory WHERE organization_id=NEW.organization_id AND decision_id=NEW.decision_id;
   IF NOT FOUND OR predecessor.status<>'quarantined' OR predecessor.recovery_generation<>request_row.base_generation
     OR predecessor.active_recovery_id IS DISTINCT FROM request_row.terminal_recovery_id
     OR predecessor.failure_code IS DISTINCT FROM request_row.failure_code OR predecessor.envelope_sha256<>request_row.envelope_sha256 THEN
     RAISE EXCEPTION 'PROOF_RECOVERY_TERMINAL_SNAPSHOT_STALE' USING ERRCODE='23514'; END IF;
   SELECT content INTO policy FROM public.ue_governance_instrument_versions WHERE organization_id=NEW.organization_id AND id=request_row.policy_version_id;
   IF NOT FOUND OR NEW.attempt_budget<>(policy.content->>'maxAttemptsPerRecovery')::int THEN
     RAISE EXCEPTION 'PROOF_RECOVERY_BUDGET_SUBSTITUTED' USING ERRCODE='23514'; END IF;
   RETURN NEW;
 END IF;
 IF (to_jsonb(NEW)-ARRAY['status','attempts','lease_id','lease_expires_at','next_attempt_at','finished_at','audit_record_id','failure_code'])
    IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','attempts','lease_id','lease_expires_at','next_attempt_at','finished_at','audit_record_id','failure_code']) THEN
   RAISE EXCEPTION 'PROOF_RECOVERY_ATTEMPT_IMMUTABLE' USING ERRCODE='23514'; END IF;
 IF OLD.status IN ('pending','processing') AND NEW.status='processing' AND NEW.attempts=OLD.attempts+1
   AND OLD.attempts<OLD.attempt_budget AND NEW.lease_id IS NOT NULL AND NEW.lease_id IS DISTINCT FROM OLD.lease_id
   AND (CASE WHEN OLD.status='pending' THEN OLD.next_attempt_at ELSE OLD.lease_expires_at END)<=clock_timestamp()
   AND NEW.lease_expires_at>clock_timestamp() AND NEW.lease_expires_at<=clock_timestamp()+interval '10 minutes'
   AND public.ue_decision_proof_recovery_live(OLD.id) IS TRUE THEN RETURN NEW; END IF;
 IF OLD.status='processing' AND NEW.status IN ('pending','settled','quarantined') AND NEW.attempts=OLD.attempts
   AND OLD.lease_expires_at>clock_timestamp()
   AND (NEW.status='quarantined' OR public.ue_decision_proof_recovery_live(OLD.id) IS TRUE)
   AND (NEW.status<>'pending' OR (NEW.next_attempt_at>clock_timestamp() AND NEW.next_attempt_at<=clock_timestamp()+interval '1 hour')) THEN RETURN NEW; END IF;
 IF OLD.status IN ('pending','processing') AND NEW.status='quarantined' AND NEW.attempts=OLD.attempts
   AND (public.ue_decision_proof_recovery_live(OLD.id) IS NOT TRUE OR
     (OLD.attempts=OLD.attempt_budget AND OLD.status='processing' AND OLD.lease_expires_at<=clock_timestamp())) THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'PROOF_RECOVERY_ATTEMPT_TRANSITION_REFUSED' USING ERRCODE='23514';
END;$ue_guard$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public."ue_proof_recovery_attempt_guard"() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
--> statement-breakpoint
CREATE FUNCTION public."ue_proof_recovery_event_guard"() RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $ue_guard$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'PROOF_ATTEMPT_HISTORY_RETAINED' USING ERRCODE='23514'; END IF;
 IF pg_trigger_depth()<2 THEN RAISE EXCEPTION 'PROOF_ATTEMPT_HISTORY_TRIGGER_ONLY' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END;$ue_guard$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public."ue_proof_recovery_event_guard"() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
--> statement-breakpoint
CREATE FUNCTION public."ue_proof_recovery_audit_guard"() RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $ue_guard$
DECLARE actor text; expected_action text;
BEGIN
 IF TG_TABLE_NAME='ue_decision_proof_recovery_requests' THEN actor:=NEW.actor_id;expected_action:='decision_proof.recovery.propose';
 ELSE SELECT actor_id INTO actor FROM public.ue_decision_proof_recovery_requests WHERE id=NEW.id AND organization_id=NEW.organization_id;
   expected_action:='decision_proof.recovery.admit'; END IF;
 IF NOT EXISTS(SELECT FROM public.audit_logs a WHERE a.organization_id=NEW.organization_id AND a.user_id=actor
   AND a.resource_type=TG_TABLE_NAME AND a.resource_id::text=NEW.id::text AND a.action=expected_action
   AND a.details->>'decisionId'=NEW.decision_id::text AND a.details->>'envelopeDigest'=NEW.envelope_sha256
   AND public.ue_case_domain_row_current(a.xmin)) THEN
   RAISE EXCEPTION 'PROOF_RECOVERY_ATOMIC_AUDIT_REQUIRED' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END;$ue_guard$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public."ue_proof_recovery_audit_guard"() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
--> statement-breakpoint
CREATE TRIGGER ue_proof_recovery_request_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_decision_proof_recovery_requests
  FOR EACH ROW EXECUTE FUNCTION public.ue_proof_recovery_request_guard();
--> statement-breakpoint
CREATE TRIGGER ue_proof_recovery_request_no_truncate BEFORE TRUNCATE ON public.ue_decision_proof_recovery_requests
  FOR EACH STATEMENT EXECUTE FUNCTION public.ue_proof_recovery_request_guard();
--> statement-breakpoint
CREATE TRIGGER ue_proof_recovery_attempt_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_decision_proof_recovery_attempts
  FOR EACH ROW EXECUTE FUNCTION public.ue_proof_recovery_attempt_guard();
--> statement-breakpoint
CREATE TRIGGER ue_proof_recovery_attempt_no_truncate BEFORE TRUNCATE ON public.ue_decision_proof_recovery_attempts
  FOR EACH STATEMENT EXECUTE FUNCTION public.ue_proof_recovery_attempt_guard();
--> statement-breakpoint
CREATE TRIGGER ue_proof_recovery_record_event AFTER INSERT OR UPDATE ON public.ue_decision_proof_recovery_attempts
  FOR EACH ROW EXECUTE FUNCTION public.ue_proof_recovery_record_event();
--> statement-breakpoint
CREATE TRIGGER ue_proof_recovery_event_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_decision_proof_attempt_events
  FOR EACH ROW EXECUTE FUNCTION public.ue_proof_recovery_event_guard();
--> statement-breakpoint
CREATE TRIGGER ue_proof_recovery_event_no_truncate BEFORE TRUNCATE ON public.ue_decision_proof_attempt_events
  FOR EACH STATEMENT EXECUTE FUNCTION public.ue_proof_recovery_event_guard();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER ue_proof_recovery_request_atomic_audit AFTER INSERT ON public.ue_decision_proof_recovery_requests DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.ue_proof_recovery_audit_guard();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER ue_proof_recovery_attempt_atomic_audit AFTER INSERT ON public.ue_decision_proof_recovery_attempts DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.ue_proof_recovery_audit_guard();
