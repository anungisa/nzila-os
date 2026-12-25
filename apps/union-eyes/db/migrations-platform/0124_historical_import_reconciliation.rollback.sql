-- Rollback of 0124. Refused once any historical artefact or reconciliation item exists, or any batch other than an import was
-- chained: dropping them would discard import accounting.
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.ue_ingestion_historical_artefacts) OR EXISTS (SELECT FROM public.ue_ingestion_reconciliation_items)
     OR EXISTS (SELECT FROM public.ue_ingestion_batch_manifests WHERE kind <> 'import' OR outcome_digest IS NOT NULL) THEN
    RAISE EXCEPTION 'UE_INGESTION_ACCOUNTING_RETAINED';
  END IF;
END $$;
DROP TABLE public.ue_ingestion_reconciliation_items;
DROP FUNCTION public.ue_ingestion_reconciliation_guard();
DROP TABLE public.ue_ingestion_historical_artefacts;
DROP FUNCTION public.ue_ingestion_historical_artefact_guard();
ALTER TABLE public.ue_ingestion_person_resolutions DROP CONSTRAINT ue_ingestion_person_resolutions_authority_check, DROP COLUMN authority_basis;
ALTER TABLE public.ue_ingestion_record_provenance DROP CONSTRAINT ue_ingestion_record_provenance_prior_check, DROP COLUMN prior_state;
DROP INDEX public.ue_ingestion_batch_manifests_reversal_idx;
ALTER TABLE public.ue_ingestion_batch_manifests DROP CONSTRAINT ue_ingestion_batch_manifests_subject_fk,
  DROP CONSTRAINT ue_ingestion_batch_manifests_outcome_digest_check, DROP CONSTRAINT ue_ingestion_batch_manifests_kind_check,
  DROP COLUMN outcome_digest, DROP COLUMN subject_batch_id, DROP COLUMN kind;
