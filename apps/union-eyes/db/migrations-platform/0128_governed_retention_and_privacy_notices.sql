-- Governed retention, legal holds and privacy notification (UEQ-AFP-10; platform 0123, 0124, 0126, 0109).
--
--   ue_legal_holds                 a preservation order over data classes (optionally narrowed to resources): placed by one
--                                  person with its authority and reason, released once by another person; never deleted.
--   ue_retention_dispositions      the receipt of one retention run for one data class: the policy it applied, how many records
--                                  were eligible, disposed and held. Insert-only.
--   ue_privacy_incident_notices    a notice a privacy incident requires: prepared, approved by someone other than its preparer,
--                                  then delivered with evidence or recorded as failed; acknowledged where required. Never deleted.
-- The two existing expiry guards (inbound payloads 0123, held import sources 0126) read the period in force (the organization's
-- adopted policy/retention instrument, never below the 180-day product floor) and the live holds, so neither a policy change, a
-- backdated event nor an administrator can dispose of a held or not-yet-due record. A privacy incident whose review decided that
-- notification is required may close only once every notice prepared for it is resolved and, for each recipient kind noticed, one
-- is delivered with evidence (a failed notice is kept and must be followed by a delivered one); an assertion alone never closes it.
CREATE TABLE IF NOT EXISTS public.ue_legal_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  data_classes text[] NOT NULL,
  resource_ids uuid[],
  reason varchar(2000) NOT NULL,
  legal_authority varchar(500) NOT NULL,
  placed_by text NOT NULL,
  placed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  released_by text,
  released_at timestamptz,
  release_reason varchar(2000),
  CONSTRAINT ue_legal_holds_classes_check CHECK (cardinality(data_classes) BETWEEN 1 AND 20 AND array_position(data_classes, NULL) IS NULL),
  CONSTRAINT ue_legal_holds_reason_check CHECK (length(btrim(reason)) >= 10 AND length(btrim(legal_authority)) >= 3),
  CONSTRAINT ue_legal_holds_release_check CHECK ((released_at IS NULL) = (released_by IS NULL) AND (released_at IS NULL) = (release_reason IS NULL)
    AND (release_reason IS NULL OR length(btrim(release_reason)) >= 10))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ue_legal_holds_live_idx ON public.ue_legal_holds (organization_id) WHERE released_at IS NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.ue_retention_dispositions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  data_class varchar(60) NOT NULL,
  policy_source varchar(40) NOT NULL,
  retain_days integer NOT NULL,
  eligible integer NOT NULL,
  disposed integer NOT NULL,
  held integer NOT NULL,
  run_by text NOT NULL,
  run_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT ue_retention_dispositions_counts_check CHECK (retain_days >= 1 AND eligible >= 0 AND disposed >= 0 AND held >= 0 AND disposed <= eligible)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ue_retention_dispositions_org_idx ON public.ue_retention_dispositions (organization_id, run_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.ue_privacy_incident_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  incident_id uuid NOT NULL REFERENCES public.ue_operational_incidents(id),
  recipient_kind varchar(30) NOT NULL,
  recipient_scope varchar(500) NOT NULL,
  content_digest varchar(64) NOT NULL,
  prepared_by text NOT NULL,
  prepared_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  approved_by text,
  approved_at timestamptz,
  delivered_by text,
  delivered_at timestamptz,
  delivery_method varchar(100),
  delivery_evidence varchar(2000),
  failed_at timestamptz,
  failure_reason varchar(2000),
  acknowledged_at timestamptz,
  acknowledgment_evidence varchar(2000),
  CONSTRAINT ue_privacy_incident_notices_kind_check CHECK (recipient_kind IN ('supervisory_authority', 'affected_individuals', 'other_organization')),
  CONSTRAINT ue_privacy_incident_notices_scope_check CHECK (length(btrim(recipient_scope)) >= 3 AND content_digest ~ '^[0-9a-f]{64}$'),
  CONSTRAINT ue_privacy_incident_notices_state_check CHECK (
    (approved_at IS NULL) = (approved_by IS NULL)
    AND (delivered_at IS NULL) = (delivered_by IS NULL) AND (delivered_at IS NULL) = (delivery_method IS NULL) AND (delivered_at IS NULL) = (delivery_evidence IS NULL)
    AND (failed_at IS NULL) = (failure_reason IS NULL)
    AND (delivered_at IS NULL OR approved_at IS NOT NULL) AND (delivered_at IS NULL OR failed_at IS NULL)
    AND (acknowledged_at IS NULL) = (acknowledgment_evidence IS NULL) AND (acknowledged_at IS NULL OR delivered_at IS NOT NULL)
    AND (approved_by IS NULL OR approved_by <> prepared_by)
    AND (delivery_evidence IS NULL OR length(btrim(delivery_evidence)) >= 10)
    AND (failure_reason IS NULL OR length(btrim(failure_reason)) >= 10))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ue_privacy_incident_notices_incident_idx ON public.ue_privacy_incident_notices (organization_id, incident_id);
--> statement-breakpoint
-- A hold is placed by the acting user, released once by another, and never changed otherwise or deleted.
CREATE OR REPLACE FUNCTION public.ue_legal_hold_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE actor text := NULLIF(current_setting('app.current_user_id', true), '');
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'UE_LEGAL_HOLD_RETAINED' USING ERRCODE = '42501'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF actor IS NULL OR NEW.placed_by IS DISTINCT FROM actor OR NEW.released_at IS NOT NULL
       OR NEW.placed_at < transaction_timestamp() OR NEW.placed_at > clock_timestamp() THEN
      RAISE EXCEPTION 'UE_LEGAL_HOLD_PLACEMENT_REFUSED' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;
  IF OLD.released_at IS NULL AND NEW.released_at IS NOT NULL AND actor IS NOT NULL AND NEW.released_by = actor AND actor <> OLD.placed_by
     AND NEW.released_at >= transaction_timestamp() AND NEW.released_at <= clock_timestamp()
     AND (to_jsonb(NEW) - ARRAY['released_by','released_at','release_reason']) = (to_jsonb(OLD) - ARRAY['released_by','released_at','release_reason']) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'UE_LEGAL_HOLD_IMMUTABLE' USING ERRCODE = '42501';
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS ue_legal_hold_guard ON public.ue_legal_holds;
--> statement-breakpoint
CREATE TRIGGER ue_legal_hold_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_legal_holds
  FOR EACH ROW EXECUTE FUNCTION public.ue_legal_hold_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ue_retention_disposition_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.run_by IS DISTINCT FROM NULLIF(current_setting('app.current_user_id', true), '') THEN
      RAISE EXCEPTION 'UE_RETENTION_DISPOSITION_ACTOR_REQUIRED' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'UE_RETENTION_DISPOSITION_IMMUTABLE' USING ERRCODE = '42501';
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS ue_retention_disposition_guard ON public.ue_retention_dispositions;
--> statement-breakpoint
CREATE TRIGGER ue_retention_disposition_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_retention_dispositions
  FOR EACH ROW EXECUTE FUNCTION public.ue_retention_disposition_guard();
--> statement-breakpoint
-- A notice is prepared for an open privacy incident whose review requires notification, by the acting user; approved once by
-- someone else; then delivered with evidence or recorded as failed, once; acknowledged once after delivery. Never deleted.
CREATE OR REPLACE FUNCTION public.ue_privacy_notice_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE actor text := NULLIF(current_setting('app.current_user_id', true), '');
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'UE_PRIVACY_NOTICE_RETAINED' USING ERRCODE = '42501'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF actor IS NULL OR NEW.prepared_by IS DISTINCT FROM actor OR NEW.approved_at IS NOT NULL OR NEW.delivered_at IS NOT NULL
       OR NEW.failed_at IS NOT NULL OR NEW.acknowledged_at IS NOT NULL
       OR NOT EXISTS (SELECT 1 FROM public.ue_operational_incidents i WHERE i.id = NEW.incident_id AND i.organization_id = NEW.organization_id
         AND i.kind = 'privacy' AND i.status <> 'closed' AND i.privacy_review->>'decision' = 'notification_required') THEN
      RAISE EXCEPTION 'UE_PRIVACY_NOTICE_PREPARATION_REFUSED' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;
  IF actor IS NOT NULL AND OLD.approved_at IS NULL AND OLD.failed_at IS NULL AND NEW.approved_at IS NOT NULL AND NEW.approved_by = actor
     AND actor <> OLD.prepared_by AND NEW.approved_at <= clock_timestamp()
     AND (to_jsonb(NEW) - ARRAY['approved_by','approved_at']) = (to_jsonb(OLD) - ARRAY['approved_by','approved_at']) THEN
    RETURN NEW;
  END IF;
  IF actor IS NOT NULL AND OLD.approved_at IS NOT NULL AND OLD.delivered_at IS NULL AND OLD.failed_at IS NULL AND NEW.delivered_at IS NOT NULL
     AND NEW.delivered_by = actor AND NEW.delivered_at <= clock_timestamp()
     AND (to_jsonb(NEW) - ARRAY['delivered_by','delivered_at','delivery_method','delivery_evidence']) = (to_jsonb(OLD) - ARRAY['delivered_by','delivered_at','delivery_method','delivery_evidence']) THEN
    RETURN NEW;
  END IF;
  IF actor IS NOT NULL AND OLD.delivered_at IS NULL AND OLD.failed_at IS NULL AND NEW.failed_at IS NOT NULL AND NEW.failed_at <= clock_timestamp()
     AND (to_jsonb(NEW) - ARRAY['failed_at','failure_reason']) = (to_jsonb(OLD) - ARRAY['failed_at','failure_reason']) THEN
    RETURN NEW;
  END IF;
  IF actor IS NOT NULL AND OLD.delivered_at IS NOT NULL AND OLD.acknowledged_at IS NULL AND NEW.acknowledged_at IS NOT NULL
     AND NEW.acknowledged_at <= clock_timestamp()
     AND (to_jsonb(NEW) - ARRAY['acknowledged_at','acknowledgment_evidence']) = (to_jsonb(OLD) - ARRAY['acknowledged_at','acknowledgment_evidence']) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'UE_PRIVACY_NOTICE_TRANSITION_REFUSED' USING ERRCODE = '42501';
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS ue_privacy_notice_guard ON public.ue_privacy_incident_notices;
--> statement-breakpoint
CREATE TRIGGER ue_privacy_notice_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_privacy_incident_notices
  FOR EACH ROW EXECUTE FUNCTION public.ue_privacy_notice_guard();
--> statement-breakpoint
-- Closure of a privacy incident that requires notification: at least one notice, none still pending, and for every recipient kind
-- noticed a delivered notice. The incident's own guard (0109) is unchanged; this only decides the one closure it used to refuse.
CREATE OR REPLACE FUNCTION public.ue_privacy_incident_closure_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.kind = 'privacy' AND NEW.status = 'closed' AND OLD.status IS DISTINCT FROM 'closed'
     AND NEW.privacy_review->>'decision' IS DISTINCT FROM 'notification_not_required' THEN
    IF NEW.privacy_review->>'decision' IS DISTINCT FROM 'notification_required'
       OR NOT EXISTS (SELECT 1 FROM public.ue_privacy_incident_notices n WHERE n.organization_id = NEW.organization_id AND n.incident_id = NEW.id)
       OR EXISTS (SELECT 1 FROM public.ue_privacy_incident_notices n WHERE n.organization_id = NEW.organization_id AND n.incident_id = NEW.id
         AND n.delivered_at IS NULL AND n.failed_at IS NULL)
       OR EXISTS (SELECT 1 FROM public.ue_privacy_incident_notices n WHERE n.organization_id = NEW.organization_id AND n.incident_id = NEW.id
         AND NOT EXISTS (SELECT 1 FROM public.ue_privacy_incident_notices d WHERE d.organization_id = n.organization_id AND d.incident_id = n.incident_id
           AND d.recipient_kind = n.recipient_kind AND d.delivered_at IS NOT NULL)) THEN
      RAISE EXCEPTION 'UE_PRIVACY_INCIDENT_NOTICES_UNRESOLVED' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS ue_privacy_incident_closure_guard ON public.ue_operational_incidents;
--> statement-breakpoint
CREATE TRIGGER ue_privacy_incident_closure_guard BEFORE UPDATE ON public.ue_operational_incidents
  FOR EACH ROW EXECUTE FUNCTION public.ue_privacy_incident_closure_guard();
--> statement-breakpoint
ALTER TABLE public.ue_operational_incidents DROP CONSTRAINT ue_operational_incidents_privacy_close_check;
--> statement-breakpoint
ALTER TABLE public.ue_operational_incidents ADD CONSTRAINT ue_operational_incidents_privacy_close_check CHECK (status<>'closed' OR kind<>'privacy'
  OR COALESCE(privacy_review->>'decision' IN ('notification_not_required','notification_required'),false));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ue_ingestion_reconciliation_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE actor text := NULLIF(current_setting('app.current_user_id', true), '');
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'UE_INGESTION_RECONCILIATION_RETAINED' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'open' THEN
      RAISE EXCEPTION 'UE_INGESTION_RECONCILIATION_OPENS_UNDECIDED' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;
  -- Retention (0126, 0128): a resolved item's source may be expired once, by the acting user, no sooner than the organization's
  -- adopted retention period (never under 180 days) after it was resolved, and never while a legal hold covers it. The ciphertext becomes the expiry marker; its fingerprint, detail, decision and receipt stay.
  IF OLD.state = 'resolved' AND OLD.source_expired_at IS NULL AND NEW.source_expired_at IS NOT NULL THEN
    IF actor IS NULL OR NEW.source_expired_by IS DISTINCT FROM actor OR NEW.source_expired_at > clock_timestamp()
       OR NEW.source_ciphertext <> 'expired:retention-v1'
       OR OLD.resolved_at > clock_timestamp() - make_interval(days => greatest(180, coalesce((SELECT CASE WHEN jsonb_typeof(v.content->'classes'->'import_held_source'->'retainDays') = 'number'
         THEN (v.content->'classes'->'import_held_source'->>'retainDays')::integer END FROM public.ue_governance_instrument_versions v
         WHERE v.organization_id = OLD.organization_id AND v.instrument_kind = 'policy' AND v.instrument_key = 'retention'
           AND v.approved_at IS NOT NULL AND v.content->>'schema' = 'ue.retention.v1' ORDER BY v.version DESC LIMIT 1), 180)))
       OR EXISTS (SELECT 1 FROM public.ue_legal_holds h WHERE h.organization_id = OLD.organization_id AND h.released_at IS NULL
         AND 'import_held_source' = ANY (h.data_classes) AND (h.resource_ids IS NULL OR OLD.batch_id = ANY (h.resource_ids)))
       OR (to_jsonb(NEW) - ARRAY['source_ciphertext','source_expired_at','source_expired_by'])
          IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['source_ciphertext','source_expired_at','source_expired_by']) THEN
      RAISE EXCEPTION 'UE_INGESTION_RECONCILIATION_RETENTION_REFUSED' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['state','decision','decision_mapping','decision_reason','decided_by','decided_at','operation_id','receipt_digest','replay_batch_id','resolved_at'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['state','decision','decision_mapping','decision_reason','decided_by','decided_at','operation_id','receipt_digest','replay_batch_id','resolved_at']) THEN
    RAISE EXCEPTION 'UE_INGESTION_RECONCILIATION_SOURCE_IMMUTABLE' USING ERRCODE = '42501';
  END IF;
  IF OLD.state = 'open' AND NEW.state IN ('decided', 'resolved') THEN
    -- The decision and resolution instants are this transaction's (0126): a backdated resolution would shorten retention.
    IF actor IS NULL OR NEW.decided_by IS DISTINCT FROM actor OR NEW.decided_at > clock_timestamp()
       OR NEW.decided_at < transaction_timestamp()
       OR (NEW.resolved_at IS NOT NULL AND (NEW.resolved_at < transaction_timestamp() OR NEW.resolved_at > clock_timestamp()))
       OR EXISTS (SELECT 1 FROM public.ingestion_batches b WHERE b.id = OLD.batch_id AND b.created_by = actor) THEN
      RAISE EXCEPTION 'UE_INGESTION_RECONCILIATION_REVIEWER_REQUIRED' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.state = 'decided' AND NEW.state = 'resolved' AND NEW.replay_batch_id IS NOT NULL
     AND NEW.resolved_at >= transaction_timestamp() AND NEW.resolved_at <= clock_timestamp()
     AND (to_jsonb(NEW) - ARRAY['state','replay_batch_id','resolved_at']) = (to_jsonb(OLD) - ARRAY['state','replay_batch_id','resolved_at']) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'UE_INGESTION_RECONCILIATION_DECIDED_ONCE' USING ERRCODE = '42501';
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ue_integration_delivery_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'UE_INTEGRATION_DELIVERY_RETAINED' USING ERRCODE = '42501';
  END IF;
  IF OLD.status = 'executed' AND OLD.payload_expired_at IS NULL AND NEW.payload_expired_at IS NOT NULL THEN
    IF NEW.payload <> '{}'::jsonb OR NEW.payload_expired_by IS DISTINCT FROM NULLIF(current_setting('app.current_user_id', true), '')
       OR NEW.payload_expired_at > clock_timestamp()
       OR OLD.executed_at > clock_timestamp() - make_interval(days => greatest(180, coalesce((SELECT CASE WHEN jsonb_typeof(v.content->'classes'->'inbound_payload'->'retainDays') = 'number'
         THEN (v.content->'classes'->'inbound_payload'->>'retainDays')::integer END FROM public.ue_governance_instrument_versions v
         WHERE v.organization_id = OLD.organization_id AND v.instrument_kind = 'policy' AND v.instrument_key = 'retention'
           AND v.approved_at IS NOT NULL AND v.content->>'schema' = 'ue.retention.v1' ORDER BY v.version DESC LIMIT 1), 180)))
       OR EXISTS (SELECT 1 FROM public.ue_legal_holds h WHERE h.organization_id = OLD.organization_id AND h.released_at IS NULL
         AND 'inbound_payload' = ANY (h.data_classes) AND (h.resource_ids IS NULL OR OLD.source_id = ANY (h.resource_ids)))
       OR (to_jsonb(NEW) - ARRAY['payload','payload_expired_at','payload_expired_by'])
          IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['payload','payload_expired_at','payload_expired_by']) THEN
      RAISE EXCEPTION 'UE_INTEGRATION_DELIVERY_RETENTION_REFUSED' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'pending' OR NEW.status <> 'executed'
     OR (to_jsonb(NEW) - ARRAY['status','receipt_id','executed_by','executed_at'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','receipt_id','executed_by','executed_at']) THEN
    RAISE EXCEPTION 'UE_INTEGRATION_DELIVERY_IMMUTABLE' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ue_legal_hold_guard() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ue_retention_disposition_guard() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ue_privacy_notice_guard() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ue_privacy_incident_closure_guard() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
