-- Rollback of 0126 is refused once any source has expired: expired ciphertext cannot be restored.
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.ue_ingestion_reconciliation_items WHERE source_expired_at IS NOT NULL) THEN
    RAISE EXCEPTION 'UE_INGESTION_SOURCE_EXPIRY_IRREVERSIBLE';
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
  IF (to_jsonb(NEW) - ARRAY['state','decision','decision_mapping','decision_reason','decided_by','decided_at','operation_id','receipt_digest','replay_batch_id','resolved_at'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['state','decision','decision_mapping','decision_reason','decided_by','decided_at','operation_id','receipt_digest','replay_batch_id','resolved_at']) THEN
    RAISE EXCEPTION 'UE_INGESTION_RECONCILIATION_SOURCE_IMMUTABLE' USING ERRCODE = '42501';
  END IF;
  IF OLD.state = 'open' AND NEW.state IN ('decided', 'resolved') THEN
    IF actor IS NULL OR NEW.decided_by IS DISTINCT FROM actor OR NEW.decided_at > clock_timestamp()
       OR EXISTS (SELECT 1 FROM public.ingestion_batches b WHERE b.id = OLD.batch_id AND b.created_by = actor) THEN
      RAISE EXCEPTION 'UE_INGESTION_RECONCILIATION_REVIEWER_REQUIRED' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.state = 'decided' AND NEW.state = 'resolved' AND NEW.replay_batch_id IS NOT NULL
     AND (to_jsonb(NEW) - ARRAY['state','replay_batch_id','resolved_at']) = (to_jsonb(OLD) - ARRAY['state','replay_batch_id','resolved_at']) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'UE_INGESTION_RECONCILIATION_DECIDED_ONCE' USING ERRCODE = '42501';
END $$;
--> statement-breakpoint
ALTER TABLE public.ue_ingestion_reconciliation_items DROP CONSTRAINT ue_ingestion_reconciliation_items_expiry_check;
--> statement-breakpoint
ALTER TABLE public.ue_ingestion_reconciliation_items DROP COLUMN source_expired_at, DROP COLUMN source_expired_by;
