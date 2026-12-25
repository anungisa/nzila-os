-- Retention of held historical-import sources (UEQ-AFP-10; platform 0124). A reconciliation item keeps its source record,
-- encrypted, so a reviewer can decide it and a replay can import it. Once the item is resolved and 180 days have passed, an
-- administrator of the organization may expire that source: the ciphertext becomes a fixed marker and who expired it and when are
-- recorded; the record fingerprint, the reason, the decision and its receipt remain. An open or replay-pending item is never
-- expired and nothing is deleted.
ALTER TABLE public.ue_ingestion_reconciliation_items ADD COLUMN source_expired_at timestamptz, ADD COLUMN source_expired_by text;
--> statement-breakpoint
ALTER TABLE public.ue_ingestion_reconciliation_items ADD CONSTRAINT ue_ingestion_reconciliation_items_expiry_check CHECK (
  (source_expired_at IS NULL) = (source_expired_by IS NULL)
  AND (source_expired_at IS NULL) = (source_ciphertext <> 'expired:retention-v1')
  AND (source_expired_at IS NULL OR state = 'resolved'));
--> statement-breakpoint
-- A reconciliation item is opened with its retained source and decided once, by the acting reviewer, who did not run the
-- import that opened it. A replay decision is resolved once, naming the replay batch. A resolved item's source may later be
-- expired under the retention rule. Nothing else changes; nothing is deleted.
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
