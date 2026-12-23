import { RETENTION_DECISION_LOCK_PREFIX } from './retention-decision-fence'

export const SCHEDULED_INBOUND_OWNER = 'ue_inbound_expiry_owner'
export const SCHEDULED_INBOUND_ACTOR = 'system:retention-inbound'
export const SCHEDULED_INBOUND_ACTION = 'retention.inbound.scheduled'
export const SCHEDULED_INBOUND_FUNCTION = 'ue_run_scheduled_inbound_expiry'
export const SCHEDULED_INBOUND_SIGNATURE = `${SCHEDULED_INBOUND_FUNCTION}(uuid,uuid,uuid,uuid)`
export const SCHEDULED_INBOUND_TABLES = [
  'ue_governance_instrument_versions', 'ue_legal_holds', 'ue_integration_inbound_deliveries',
  'ue_retention_dispositions', 'audit_logs', 'ue_authority_approval_requests', 'ue_authority_approval_decisions',
] as const

const idExpression = `(
  SELECT (substr(h,1,12)||'8'||substr(h,14,3)||'8'||substr(h,18,15))::uuid
  FROM (SELECT encode(sha256(convert_to(
    'ue:inbound-expiry:v1:'||target_org::text||':'||target_source::text||':'||target_version::text||':'||run_key::text,
    'UTF8')), 'hex') AS h) digest
)`

export const SCHEDULED_INBOUND_ID_SQL = `CREATE FUNCTION public.ue_scheduled_inbound_receipt_id(
  target_org uuid, target_source uuid, target_version uuid, run_key uuid
) RETURNS uuid LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $id$
SELECT ${idExpression};
$id$;`

/** Canonical JSON for the closed plan schema, matching the existing instrument hash producer. */
export const SCHEDULED_INBOUND_PLAN_CANONICAL_SQL = `CREATE FUNCTION public.ue_retention_plan_canonical_json(value jsonb)
RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path=pg_catalog AS $canonical$
DECLARE answer text;
BEGIN
  CASE jsonb_typeof(value)
    WHEN 'object' THEN SELECT '{'||coalesce(string_agg(to_jsonb(e.key)::text||':'||public.ue_retention_plan_canonical_json(e.value),',' ORDER BY e.key COLLATE "C"),'')||'}'
      INTO answer FROM jsonb_each(value) e;
    WHEN 'array' THEN SELECT '['||coalesce(string_agg(public.ue_retention_plan_canonical_json(e.value),',' ORDER BY e.ordinality),'')||']'
      INTO answer FROM jsonb_array_elements(value) WITH ORDINALITY e;
    ELSE answer := value::text;
  END CASE;
  RETURN answer;
END;
$canonical$;`

const fields = (row: string) => `jsonb_build_object(
  'id',${row}.id,'policySource',${row}.policy_source,'retainDays',${row}.retain_days,
  'eligible',${row}.eligible,'disposed',${row}.disposed,'held',${row}.held,
  'runAt',to_char(${row}.run_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
)`

const scopeVariables = (keys: string[]) => keys.map(key =>
  `prior_${key} text := coalesce(current_setting('ue.inbound_expiry_${key}',true),'');`).join('\n  ')
const restoreScope = (keys: string[]) => keys.map(key =>
  `PERFORM set_config('ue.inbound_expiry_${key}',prior_${key},true);`).join('\n  ')
const batchScope = ['org', 'source', 'receipt']
const holdInForce = (org: string, source: string) => `EXISTS (SELECT 1 FROM public.ue_legal_holds h WHERE h.organization_id=${org} AND h.released_at IS NULL
    AND 'inbound_payload'=ANY(h.data_classes) AND (h.resource_ids IS NULL OR ${source}=ANY(h.resource_ids)))`
const stillDue = (org: string, source: string, runAt: string, retainDays: string) => `EXISTS (SELECT 1 FROM public.ue_integration_inbound_deliveries d
    WHERE d.organization_id=${org} AND d.source_id=${source} AND d.status='executed' AND d.payload_expired_at IS NULL
      AND isfinite(d.executed_at) AND d.executed_at<=${runAt}-make_interval(days=>${retainDays}))`
const auditScope = ['org', 'receipt']

export const SCHEDULED_INBOUND_RUN_SQL = `CREATE FUNCTION public.${SCHEDULED_INBOUND_FUNCTION}(
  target_org uuid, target_source uuid, target_version uuid, run_key uuid
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $run$
DECLARE
  ${scopeVariables(batchScope)}
  prior_actor text := current_setting('app.current_user_id',true);
  receipt_id uuid;
  receipt jsonb;
  binding jsonb;
  policy record;
  execution_plan record;
  plan_start timestamptz;
  plan_end timestamptz;
  period_text text;
  period integer;
  cutoff timestamptz;
  on_hold boolean;
  eligible_count integer;
  disposed_count integer;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'union_eyes_system'
    OR nullif(current_setting('app.current_org_id',true),'') IS NOT NULL
    OR nullif(prior_actor,'') IS NOT NULL
    OR current_setting('transaction_isolation') <> 'read committed'
    OR target_org IS NULL OR target_source IS NULL OR target_version IS NULL OR run_key IS NULL THEN
    RAISE EXCEPTION 'UE_INBOUND_EXPIRY_CALLER_DENIED' USING ERRCODE='42501';
  END IF;
  receipt_id := public.ue_scheduled_inbound_receipt_id(target_org,target_source,target_version,run_key);
  PERFORM set_config('ue.inbound_expiry_org',target_org::text,true);
  PERFORM set_config('ue.inbound_expiry_source',target_source::text,true);
  PERFORM set_config('ue.inbound_expiry_receipt',receipt_id::text,true);
  PERFORM pg_advisory_xact_lock(hashtextextended('${RETENTION_DECISION_LOCK_PREFIX}'||target_org::text,0));

  <<run_batch>> BEGIN
  SELECT ${fields('d')} INTO receipt FROM public.ue_retention_dispositions d WHERE d.id=receipt_id;
  IF FOUND THEN
    SELECT a.details INTO binding FROM public.audit_logs a WHERE a.id=receipt_id;
    IF NOT FOUND OR binding->>'sourceId' IS DISTINCT FROM target_source::text
      OR binding->>'policyVersionId' IS DISTINCT FROM target_version::text
      OR binding->>'runId' IS DISTINCT FROM run_key::text THEN
      RAISE EXCEPTION 'UE_INBOUND_EXPIRY_AUDIT_REQUIRED' USING ERRCODE='23514';
    END IF;
    receipt := receipt || jsonb_build_object('policyContentSha256',binding->>'policyContentSha256',
      'executionPlanVersionId',binding->>'executionPlanVersionId','executionPlanSha256',binding->>'executionPlanSha256','replayed',true);
    EXIT run_batch;
  END IF;

  SELECT v.id,v.version,v.content,v.content_sha256,v.authored_by,v.approved_by,v.approved_at INTO policy
    FROM public.ue_governance_instrument_versions v
    WHERE v.organization_id=target_org AND v.instrument_kind='policy' AND v.instrument_key='retention'
      AND v.approved_at IS NOT NULL ORDER BY v.version DESC LIMIT 1;
  cutoff := clock_timestamp();
  IF NOT FOUND OR policy.id<>target_version OR nullif(btrim(policy.authored_by),'') IS NULL
    OR nullif(btrim(policy.approved_by),'') IS NULL OR policy.approved_by=policy.authored_by
    OR NOT isfinite(policy.approved_at) OR policy.approved_at>cutoff
    OR coalesce(policy.content_sha256,'') !~ '^[0-9a-f]{64}$'
    OR policy.content->>'schema' IS DISTINCT FROM 'ue.retention.v1'
    OR lower(policy.content->>'scheduledInboundSourceId') IS DISTINCT FROM target_source::text THEN
    EXIT run_batch;
  END IF;
  period_text := policy.content #>> '{classes,inbound_payload,retainDays}';
  IF jsonb_typeof(policy.content #> '{classes,inbound_payload,retainDays}') IS DISTINCT FROM 'number'
    OR period_text !~ '^[0-9]{1,5}$' THEN EXIT run_batch; END IF;
  period := period_text::integer;
  IF period NOT BETWEEN 180 AND 36500 THEN EXIT run_batch; END IF;

  -- Same organization fence covers plan approval, policy adoption, holds and this mutation.
  SELECT v.id,v.content,v.content_sha256,v.authored_by,v.approved_by,v.approved_at,v.approval_request_id
    INTO execution_plan FROM public.ue_governance_instrument_versions v
    WHERE v.organization_id=target_org AND v.instrument_kind='policy' AND v.instrument_key='retention-execution-plan'
      AND v.approved_at IS NOT NULL ORDER BY v.version DESC LIMIT 1;
  IF NOT FOUND OR execution_plan.approval_request_id IS NULL OR execution_plan.approved_by IS NULL
    OR execution_plan.approved_by=execution_plan.authored_by OR NOT isfinite(execution_plan.approved_at)
    OR execution_plan.approved_at>cutoff OR execution_plan.content->>'schema' IS DISTINCT FROM 'ue.retention-execution-plan.v1'
    OR lower(execution_plan.content->>'organizationId') IS DISTINCT FROM target_org::text
    OR jsonb_typeof(execution_plan.content) IS DISTINCT FROM 'object'
    OR EXISTS(SELECT 1 FROM unnest(ARRAY['schema','organizationId','purpose','notBefore','expiresAt']) k
      WHERE jsonb_typeof(execution_plan.content->k) IS DISTINCT FROM 'string')
    OR jsonb_typeof(execution_plan.content->'entries') IS DISTINCT FROM 'array'
    OR coalesce(length(btrim(execution_plan.content->>'purpose')),0) NOT BETWEEN 10 AND 500
    OR execution_plan.content_sha256 IS DISTINCT FROM encode(sha256(convert_to(public.ue_retention_plan_canonical_json(execution_plan.content),'UTF8')),'hex') THEN
    RAISE EXCEPTION 'UE_RETENTION_EXECUTION_PLAN_NOT_CURRENT' USING ERRCODE='42501';
  END IF;
  IF (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(execution_plan.content) key)
      IS DISTINCT FROM ARRAY['entries','expiresAt','notBefore','organizationId','purpose','schema']::text[]
    OR jsonb_array_length(execution_plan.content->'entries') NOT BETWEEN 1 AND 20
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(execution_plan.content->'entries') e WHERE jsonb_typeof(e) IS DISTINCT FROM 'object'
      OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(CASE WHEN jsonb_typeof(e)='object' THEN e ELSE '{}'::jsonb END) key) IS DISTINCT FROM ARRAY['organizationId','policyVersionId','runId','sourceId']::text[]
      OR EXISTS(SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(e)='object' THEN e ELSE '{}'::jsonb END) field WHERE jsonb_typeof(field.value) IS DISTINCT FROM 'string'
        OR (field.value#>>'{}') !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$')
      OR lower(e->>'organizationId') IS DISTINCT FROM target_org::text)
    OR (SELECT count(DISTINCT lower(e->>'runId')) FROM jsonb_array_elements(execution_plan.content->'entries') e)
      <>jsonb_array_length(execution_plan.content->'entries')
    OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(execution_plan.content->'entries') e
      WHERE lower(e->>'organizationId')=target_org::text AND lower(e->>'sourceId')=target_source::text
        AND lower(e->>'policyVersionId')=target_version::text AND lower(e->>'runId')=run_key::text)
    OR NOT EXISTS(SELECT 1 FROM public.ue_authority_approval_requests q
      WHERE q.organization_id=target_org AND q.id=execution_plan.approval_request_id AND q.status='satisfied'
        AND q.subject_type='instrument_version' AND q.subject_id=execution_plan.id
        AND q.proposed_by=execution_plan.authored_by AND q.subject_author_id=execution_plan.authored_by
        AND EXISTS(SELECT 1 FROM public.ue_authority_approval_decisions d
          WHERE d.organization_id=target_org AND d.approval_request_id=q.id AND d.decision='approved'
            AND d.authority_line_user_id=execution_plan.approved_by AND d.authority_line_user_id<>execution_plan.authored_by
            AND d.approver_user_id<>execution_plan.authored_by)) THEN
    RAISE EXCEPTION 'UE_RETENTION_EXECUTION_PLAN_SCOPE_OR_APPROVAL_INVALID' USING ERRCODE='42501';
  END IF;
  BEGIN
    plan_start := (execution_plan.content->>'notBefore')::timestamptz;
    plan_end := (execution_plan.content->>'expiresAt')::timestamptz;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'UE_RETENTION_EXECUTION_PLAN_WINDOW_INVALID' USING ERRCODE='42501';
  END;
  IF plan_start IS NULL OR plan_end IS NULL OR NOT isfinite(plan_start) OR NOT isfinite(plan_end)
    OR plan_end<=plan_start OR plan_end-plan_start>interval '24 hours' OR cutoff<plan_start OR cutoff>=plan_end THEN
    RAISE EXCEPTION 'UE_RETENTION_EXECUTION_PLAN_WINDOW_INVALID' USING ERRCODE='42501';
  END IF;

  on_hold := ${holdInForce('target_org', 'target_source')};
  PERFORM set_config('app.current_user_id','${SCHEDULED_INBOUND_ACTOR}',true);
  -- A direct delivery writer can hold a row lock while waiting for the organization fence.
  WITH due AS MATERIALIZED (
    SELECT d.id FROM public.ue_integration_inbound_deliveries d
    WHERE d.organization_id=target_org AND d.source_id=target_source AND d.status='executed' AND d.payload_expired_at IS NULL
      AND isfinite(d.executed_at) AND d.executed_at<=cutoff-make_interval(days=>period)
    ORDER BY d.executed_at,d.id LIMIT 100 FOR UPDATE OF d SKIP LOCKED
  ), expired AS (
    UPDATE public.ue_integration_inbound_deliveries d
    SET payload='{}'::jsonb,payload_expired_at=cutoff,payload_expired_by='${SCHEDULED_INBOUND_ACTOR}'
    FROM due WHERE d.id=due.id AND d.organization_id=target_org AND d.source_id=target_source AND NOT on_hold
    RETURNING d.id
  )
  SELECT (SELECT count(*) FROM due),(SELECT count(*) FROM expired) INTO eligible_count,disposed_count;
  IF NOT on_hold AND eligible_count<>disposed_count THEN
    RAISE EXCEPTION 'UE_INBOUND_EXPIRY_COUNT_MISMATCH' USING ERRCODE='23514';
  END IF;
  INSERT INTO public.ue_retention_dispositions AS d
    (id,organization_id,data_class,policy_source,retain_days,eligible,disposed,held,run_by)
    VALUES (receipt_id,target_org,'inbound_payload','adopted:v'||policy.version,period,eligible_count,disposed_count,
      CASE WHEN on_hold THEN eligible_count ELSE 0 END,'${SCHEDULED_INBOUND_ACTOR}')
    RETURNING ${fields('d')} INTO receipt;
  PERFORM set_config('app.current_user_id',coalesce(prior_actor,''),true);
  receipt := receipt || jsonb_build_object('policyContentSha256',policy.content_sha256,
    'executionPlanVersionId',execution_plan.id,'executionPlanSha256',execution_plan.content_sha256,'replayed',false);
  END run_batch;
  -- Whether anything that was due when this run was made is still there: rows another writer held, a full page, or a hold.
  -- The hold is read now, not from the receipt: one released since then no longer explains what is left.
  IF receipt IS NOT NULL THEN
    receipt := receipt || jsonb_build_object(
      'dueRemaining',${stillDue('target_org', 'target_source', "(receipt->>'runAt')::timestamptz", "(receipt->>'retainDays')::integer")},
      'onHold',${holdInForce('target_org', 'target_source')});
  END IF;
  ${restoreScope(batchScope)}
  RETURN receipt;
END;
$run$;`

export const SCHEDULED_INBOUND_DUE_FUNCTION = 'ue_due_scheduled_inbound_expiry'
/**
 * Which approved runs are due now. The plan itself stays unreadable to the system role (private governance), so this
 * returns identities only. It admits nothing: the run routine re-reads plan, approval, window, policy and holds each time.
 * A plan whose content cannot be read is returned with null identities, so the job reports it instead of skipping it.
 * A plan whose window closed is returned as lapsed, until a newer plan is adopted, for every approved run that left no
 * receipt or left due records that no legal hold is keeping: otherwise a scheduler that was down for the whole window, or
 * a hold released after the run, would come back to an empty list and report success.
 */
export const SCHEDULED_INBOUND_DUE_SQL = `CREATE FUNCTION public.${SCHEDULED_INBOUND_DUE_FUNCTION}()
RETURNS TABLE(organization_id uuid, source_id uuid, policy_version_id uuid, run_id uuid, expires_at timestamptz, lapsed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $due$
DECLARE
  ${scopeVariables(batchScope)}
  entry jsonb;
  receipt_id uuid;
  prior_scope text := coalesce(current_setting('ue.inbound_expiry_due',true),'');
  plan record;
  plan_start timestamptz;
  plan_end timestamptz;
  entries jsonb;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'union_eyes_system'
    OR nullif(current_setting('app.current_org_id',true),'') IS NOT NULL
    OR nullif(current_setting('app.current_user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'UE_INBOUND_EXPIRY_CALLER_DENIED' USING ERRCODE='42501';
  END IF;
  PERFORM set_config('ue.inbound_expiry_due','on',true);
  FOR plan IN SELECT DISTINCT ON (v.organization_id) v.organization_id AS org, v.content
    FROM public.ue_governance_instrument_versions v
    WHERE v.instrument_kind='policy' AND v.instrument_key='retention-execution-plan' AND v.approved_at IS NOT NULL
    ORDER BY v.organization_id, v.version DESC
  LOOP
    BEGIN
      plan_start := (plan.content->>'notBefore')::timestamptz;
      plan_end := (plan.content->>'expiresAt')::timestamptz;
      SELECT jsonb_agg(jsonb_build_object('s',(e->>'sourceId')::uuid,'p',(e->>'policyVersionId')::uuid,'r',(e->>'runId')::uuid)) INTO entries
        FROM jsonb_array_elements(plan.content->'entries') e;
      IF plan_start IS NULL OR plan_end IS NULL OR entries IS NULL
        OR jsonb_path_exists(entries,'$[*].* ? (@ == null)') THEN RAISE data_exception; END IF;
    EXCEPTION WHEN data_exception THEN
      RETURN QUERY SELECT plan.org,NULL::uuid,NULL::uuid,NULL::uuid,NULL::timestamptz,false;
      CONTINUE;
    END;
    IF clock_timestamp()>=plan_start AND clock_timestamp()<plan_end THEN
      RETURN QUERY SELECT plan.org,(e->>'s')::uuid,(e->>'p')::uuid,(e->>'r')::uuid,plan_end,false FROM jsonb_array_elements(entries) e;
    ELSIF clock_timestamp()>=plan_end THEN
      FOR entry IN SELECT e FROM jsonb_array_elements(entries) e LOOP
        receipt_id := public.ue_scheduled_inbound_receipt_id(plan.org,(entry->>'s')::uuid,(entry->>'p')::uuid,(entry->>'r')::uuid);
        PERFORM set_config('ue.inbound_expiry_org',plan.org::text,true);
        PERFORM set_config('ue.inbound_expiry_source',entry->>'s',true);
        PERFORM set_config('ue.inbound_expiry_receipt',receipt_id::text,true);
        IF NOT EXISTS(SELECT 1 FROM public.ue_retention_dispositions r WHERE r.id=receipt_id
          AND (${holdInForce('plan.org', "(entry->>'s')::uuid")}
            OR NOT ${stillDue('plan.org', "(entry->>'s')::uuid", 'r.run_at', 'r.retain_days')})) THEN
          RETURN QUERY SELECT plan.org,(entry->>'s')::uuid,(entry->>'p')::uuid,(entry->>'r')::uuid,plan_end,true;
        END IF;
      END LOOP;
      ${restoreScope(batchScope)}
    END IF;
  END LOOP;
  PERFORM set_config('ue.inbound_expiry_due',prior_scope,true);
END;
$due$;`

export const SCHEDULED_INBOUND_MACHINE_SQL = `CREATE FUNCTION public.ue_scheduled_inbound_machine_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $machine$
BEGIN
  IF TG_RELID=to_regclass('public.audit_logs') THEN
    RAISE EXCEPTION 'UE_INBOUND_EXPIRY_AUDIT_APPEND_ONLY' USING ERRCODE='42501';
  END IF;
  -- Only the expiry itself needs the machine; the delivery guard already governs a row that has expired.
  IF TG_RELID=to_regclass('public.ue_integration_inbound_deliveries') THEN
    IF OLD.payload_expired_at IS NOT NULL THEN RETURN NEW; END IF;
  END IF;
  IF current_user<>'${SCHEDULED_INBOUND_OWNER}' OR current_setting('role',true) IS DISTINCT FROM 'union_eyes_system' THEN
    RAISE EXCEPTION 'UE_INBOUND_EXPIRY_MACHINE_REQUIRED' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END;
$machine$;`

export const SCHEDULED_INBOUND_AUDIT_SQL = `CREATE FUNCTION public.ue_scheduled_inbound_audit_guard()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $audit$
DECLARE
  ${scopeVariables(auditScope)}
  expected_id uuid := NEW.id;
  expected_org uuid := NEW.organization_id;
  expected_details jsonb;
  target_source uuid;
  target_version uuid;
  run_key uuid;
  disposition record;
  policy record;
  execution_plan record;
BEGIN
  PERFORM set_config('ue.inbound_expiry_org',expected_org::text,true);
  PERFORM set_config('ue.inbound_expiry_receipt',expected_id::text,true);
  IF TG_RELID=to_regclass('public.ue_retention_dispositions') AND TG_OP='INSERT' AND TG_WHEN='AFTER' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.audit_logs a WHERE a.id=expected_id AND a.xmin=pg_current_xact_id()::xid
    ) THEN RAISE EXCEPTION 'UE_INBOUND_EXPIRY_AUDIT_REQUIRED' USING ERRCODE='23514'; END IF;
    ${restoreScope(auditScope)}
    RETURN NULL;
  END IF;
  IF TG_RELID IS DISTINCT FROM to_regclass('public.audit_logs') OR TG_OP<>'INSERT' OR TG_WHEN<>'BEFORE'
    OR current_setting('role',true) IS DISTINCT FROM 'union_eyes_system'
    OR expected_org IS NULL OR NEW.resource_id IS DISTINCT FROM expected_id::text
    OR NEW.resource_type IS DISTINCT FROM 'ue_retention_dispositions' OR NEW.user_id IS NOT NULL
    OR coalesce(NEW.content_hash,'') !~ '^[0-9a-f]{64}$' OR NEW.correlation_id IS NOT NULL THEN
    RAISE EXCEPTION 'UE_INBOUND_EXPIRY_AUDIT_IDENTITY_REQUIRED' USING ERRCODE='23514';
  END IF;
  IF coalesce(NEW.details->>'sourceId','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR coalesce(NEW.details->>'policyVersionId','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR coalesce(NEW.details->>'runId','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'UE_INBOUND_EXPIRY_AUDIT_IDENTITY_REQUIRED' USING ERRCODE='23514';
  END IF;
  target_source := (NEW.details->>'sourceId')::uuid;
  target_version := (NEW.details->>'policyVersionId')::uuid;
  run_key := (NEW.details->>'runId')::uuid;
  SELECT d.id,d.policy_source,d.retain_days,d.eligible,d.disposed,d.held,d.run_at INTO disposition FROM public.ue_retention_dispositions d
    WHERE d.id=expected_id AND d.xmin=pg_current_xact_id()::xid;
  IF NOT FOUND OR expected_id IS DISTINCT FROM public.ue_scheduled_inbound_receipt_id(expected_org,target_source,target_version,run_key) THEN
    RAISE EXCEPTION 'UE_INBOUND_EXPIRY_AUDIT_IDENTITY_REQUIRED' USING ERRCODE='23514';
  END IF;
  SELECT v.version,v.content,v.content_sha256 INTO policy
    FROM public.ue_governance_instrument_versions v WHERE v.id=target_version;
  IF NOT FOUND OR lower(policy.content->>'scheduledInboundSourceId') IS DISTINCT FROM target_source::text
    OR disposition.policy_source IS DISTINCT FROM 'adopted:v'||policy.version
    OR disposition.retain_days::text IS DISTINCT FROM policy.content #>> '{classes,inbound_payload,retainDays}' THEN
    RAISE EXCEPTION 'UE_INBOUND_EXPIRY_AUDIT_IDENTITY_REQUIRED' USING ERRCODE='23514';
  END IF;
  SELECT v.id,v.content_sha256 INTO execution_plan FROM public.ue_governance_instrument_versions v
    WHERE v.organization_id=expected_org AND v.instrument_kind='policy' AND v.instrument_key='retention-execution-plan'
      AND v.approved_at IS NOT NULL ORDER BY v.version DESC LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'UE_INBOUND_EXPIRY_AUDIT_IDENTITY_REQUIRED' USING ERRCODE='23514'; END IF;
  expected_details := ${fields('disposition')} || jsonb_build_object(
    'actor','${SCHEDULED_INBOUND_ACTOR}','sourceId',target_source,'policyVersionId',target_version,
    'policyContentSha256',policy.content_sha256,'runId',run_key,'executionPlanVersionId',execution_plan.id,
    'executionPlanSha256',execution_plan.content_sha256,'disposition','expire','cryptographicErasure',false);
  IF NEW.details IS DISTINCT FROM expected_details THEN
    RAISE EXCEPTION 'UE_INBOUND_EXPIRY_AUDIT_IDENTITY_REQUIRED' USING ERRCODE='23514';
  END IF;
  ${restoreScope(auditScope)}
  RETURN NEW;
END;
$audit$;`
