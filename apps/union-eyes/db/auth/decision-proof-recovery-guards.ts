import type { PhysicalGuardContract } from './physical-guard-catalog'

export const PROOF_RECOVERY_REQUEST_GUARD = `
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
END;`

export const PROOF_RECOVERY_ATTEMPT_GUARD = `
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
END;`

export const PROOF_RECOVERY_RECORD_EVENT = `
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
END;`

export const PROOF_RECOVERY_EVENT_GUARD = `
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'PROOF_ATTEMPT_HISTORY_RETAINED' USING ERRCODE='23514'; END IF;
 IF pg_trigger_depth()<2 THEN RAISE EXCEPTION 'PROOF_ATTEMPT_HISTORY_TRIGGER_ONLY' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END;`

export const PROOF_RECOVERY_AUDIT_GUARD = `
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
END;`

const functions = [
  ['ue_proof_recovery_request_guard', PROOF_RECOVERY_REQUEST_GUARD],
  ['ue_proof_recovery_attempt_guard', PROOF_RECOVERY_ATTEMPT_GUARD],
  ['ue_proof_recovery_record_event', PROOF_RECOVERY_RECORD_EVENT],
  ['ue_proof_recovery_event_guard', PROOF_RECOVERY_EVENT_GUARD],
  ['ue_proof_recovery_audit_guard', PROOF_RECOVERY_AUDIT_GUARD],
].map(([name, body]) => ({ name, body, returns: 'trigger', args: '', volatility: 'v', language: 'plpgsql', path: 'pg_catalog', callable: false }))
const requests = 'ue_decision_proof_recovery_requests', attempts = 'ue_decision_proof_recovery_attempts', events = 'ue_decision_proof_attempt_events'
const trigger = (table: string, name: string, fn: string, event: string, type: number, deferred = false) => ({
  table_name: table, name, function_name: fn, tgtype: type, tgdeferrable: deferred, tginitdeferred: deferred, args_hex: '',
  definition: `CREATE ${deferred ? 'CONSTRAINT ' : ''}TRIGGER ${name} ${event} ON public.${table}${deferred ? ' DEFERRABLE INITIALLY DEFERRED' : ''}
  FOR EACH ${type === 34 ? 'STATEMENT' : 'ROW'} EXECUTE FUNCTION public.${fn}()`,
})
export const PROOF_RECOVERY_GUARDS: PhysicalGuardContract = {
  source: 'apps/union-eyes/db/auth/decision-proof-recovery-guards.ts', references: [{ path: 'apps/union-eyes/db/migrations-platform/0133_decision_proof_recovery.sql', sha256: 'fe46c0be3a63a0e6cd9c07578fce4446be6191cbebdc0ea3d42551b327eb4f98' }], tables: [requests, attempts, events], exclusiveTriggers: true,
  functions: functions.filter(fn => fn.name !== 'ue_proof_recovery_record_event'), constraints: [], triggers: [
    trigger(requests, 'ue_proof_recovery_request_guard', functions[0].name, 'BEFORE INSERT OR UPDATE OR DELETE', 31),
    trigger(requests, 'ue_proof_recovery_request_no_truncate', functions[0].name, 'BEFORE TRUNCATE', 34),
    trigger(attempts, 'ue_proof_recovery_attempt_guard', functions[1].name, 'BEFORE INSERT OR UPDATE OR DELETE', 31),
    trigger(attempts, 'ue_proof_recovery_attempt_no_truncate', functions[1].name, 'BEFORE TRUNCATE', 34),
    trigger(attempts, 'ue_proof_recovery_record_event', functions[2].name, 'AFTER INSERT OR UPDATE', 21),
    trigger(events, 'ue_proof_recovery_event_guard', functions[3].name, 'BEFORE INSERT OR UPDATE OR DELETE', 31),
    trigger(events, 'ue_proof_recovery_event_no_truncate', functions[3].name, 'BEFORE TRUNCATE', 34),
    trigger(requests, 'ue_proof_recovery_request_atomic_audit', functions[4].name, 'AFTER INSERT', 5, true),
    trigger(attempts, 'ue_proof_recovery_attempt_atomic_audit', functions[4].name, 'AFTER INSERT', 5, true),
  ],
}
/** Original storage keeps its exclusive0130 guard. This additional source-owned AFTER
 * trigger records actual future transitions and a lazy aggregate of pre-installation state. */
export const PROOF_ORIGINAL_ATTEMPT_HISTORY_GUARD: PhysicalGuardContract = {
  source: 'apps/union-eyes/db/auth/decision-proof-recovery-guards.ts', references: [{ path: 'apps/union-eyes/db/migrations-platform/0133_decision_proof_recovery.sql', sha256: 'fe46c0be3a63a0e6cd9c07578fce4446be6191cbebdc0ea3d42551b327eb4f98' }], tables: ['ue_decision_proof_obligations'],
  functions: [functions[2]], constraints: [], triggers: [
    trigger('ue_decision_proof_obligations', 'ue_proof_original_record_event', functions[2].name, 'AFTER INSERT OR UPDATE', 21),
  ],
}
