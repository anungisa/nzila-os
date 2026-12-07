-- Rollback of 0128 is refused once a hold, a disposition receipt or a privacy notice exists, or a privacy incident closed on its
-- delivered notices: they are retained evidence.
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.ue_legal_holds) OR EXISTS (SELECT FROM public.ue_retention_dispositions) OR EXISTS (SELECT FROM public.ue_privacy_incident_notices)
     OR EXISTS (SELECT FROM public.ue_operational_incidents WHERE kind = 'privacy' AND status = 'closed' AND privacy_review->>'decision' = 'notification_required') THEN
    RAISE EXCEPTION 'UE_RETENTION_EVIDENCE_RETAINED';
  END IF;
END $$;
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
  -- Retention (0126): a resolved item's source may be expired once, by the acting user, no sooner than 180 days after it was
  -- resolved. The ciphertext becomes the expiry marker; its fingerprint, detail, decision and receipt stay.
  IF OLD.state = 'resolved' AND OLD.source_expired_at IS NULL AND NEW.source_expired_at IS NOT NULL THEN
    IF actor IS NULL OR NEW.source_expired_by IS DISTINCT FROM actor OR NEW.source_expired_at > clock_timestamp()
       OR NEW.source_ciphertext <> 'expired:retention-v1' OR OLD.resolved_at > clock_timestamp() - interval '180 days'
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
       OR NEW.payload_expired_at > clock_timestamp() OR OLD.executed_at > clock_timestamp() - interval '180 days'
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
ALTER TABLE public.ue_operational_incidents DROP CONSTRAINT ue_operational_incidents_privacy_close_check;
--> statement-breakpoint
ALTER TABLE public.ue_operational_incidents ADD CONSTRAINT ue_operational_incidents_privacy_close_check CHECK (status<>'closed' OR kind<>'privacy' OR COALESCE(privacy_review->>'decision'='notification_not_required',false));
--> statement-breakpoint
DROP TRIGGER IF EXISTS ue_privacy_incident_closure_guard ON public.ue_operational_incidents;
--> statement-breakpoint
DROP FUNCTION IF EXISTS public.ue_privacy_incident_closure_guard();
--> statement-breakpoint
DROP TABLE public.ue_privacy_incident_notices;
--> statement-breakpoint
DROP TABLE public.ue_retention_dispositions;
--> statement-breakpoint
DROP TABLE public.ue_legal_holds;
--> statement-breakpoint
DROP FUNCTION IF EXISTS public.ue_privacy_notice_guard();
--> statement-breakpoint
DROP FUNCTION IF EXISTS public.ue_retention_disposition_guard();
--> statement-breakpoint
DROP FUNCTION IF EXISTS public.ue_legal_hold_guard();
