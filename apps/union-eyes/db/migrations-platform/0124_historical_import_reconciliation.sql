-- PLATFORM_SQL 0124_historical_import_reconciliation
--
-- Historical import accounting (MIG-04, MIG-06, MIG-11, MIG-12, INT-14). Every element of a source record has an accountable
-- disposition: canonical, a governed transformation, documentary historical evidence, or a reconciliation item under review.
--
--   ue_ingestion_historical_artefacts    documentary history an import keeps beside the case: historical deadlines, decisions,
--                                        consents, signatures, authority instruments, accepted source fields, and the governed
--                                        confidentiality transformation. Immutable. A historical deadline is never an enforceable
--                                        deadline, a historical consent never a current consent, a historical signature never a
--                                        verified signature and a historical instrument never present authority.
--   ue_ingestion_reconciliation_items    a record the import did not write (an unsupported or ambiguous element, a person who
--                                        does not resolve, a re-import conflict with platform changes), with the reason, the
--                                        element names and the source record retained for review, encrypted at the application
--                                        layer (lib/encryption: AES-256-GCM, Key Vault-wrapped data keys in deployed runtimes). Decided once by a reviewer who
--                                        did not run the import, with an operation id (replay protection) and a receipt digest;
--                                        a replay decision is resolved once by the batch that replayed it. Never deleted.
--
-- The batch manifest chain gains its kinds (import, resume, replay, reversal) naming the batch each one continues, and the
-- digest of its per-record outcomes when sealed. Record provenance keeps the case's values before an import changed them,
-- which a governed reversal restores. Tenant-scoped; RLS scoped (cache) 0087.
--> statement-breakpoint
ALTER TABLE public.ue_ingestion_batch_manifests
  ADD COLUMN kind varchar(20) NOT NULL DEFAULT 'import',
  ADD COLUMN subject_batch_id uuid,
  ADD COLUMN outcome_digest varchar(64);
--> statement-breakpoint
ALTER TABLE public.ue_ingestion_batch_manifests ADD CONSTRAINT ue_ingestion_batch_manifests_kind_check CHECK (
  kind IN ('import', 'resume', 'replay', 'reversal') AND (kind = 'import') = (subject_batch_id IS NULL)
  AND (subject_batch_id IS NULL OR subject_batch_id <> batch_id));
--> statement-breakpoint
ALTER TABLE public.ue_ingestion_batch_manifests ADD CONSTRAINT ue_ingestion_batch_manifests_outcome_digest_check CHECK (
  outcome_digest IS NULL OR (outcome_digest ~ '^[0-9a-f]{64}$' AND sealed_at IS NOT NULL));
--> statement-breakpoint
ALTER TABLE public.ue_ingestion_batch_manifests ADD CONSTRAINT ue_ingestion_batch_manifests_subject_fk
  FOREIGN KEY (subject_batch_id) REFERENCES public.ue_ingestion_batch_manifests (batch_id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS ue_ingestion_batch_manifests_reversal_idx
  ON public.ue_ingestion_batch_manifests (subject_batch_id) WHERE kind = 'reversal';
--> statement-breakpoint
-- A batch manifest names a predecessor and a subject of its own organization and source, and is sealed once: only the outcome
-- columns move, from unsealed to sealed. A reversal names a sealed import, resume or replay. It is never deleted.
CREATE OR REPLACE FUNCTION public.ue_ingestion_batch_manifest_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'UE_INGESTION_BATCH_MANIFEST_RETAINED' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.predecessor_batch_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.ue_ingestion_batch_manifests p
      WHERE p.batch_id = NEW.predecessor_batch_id AND p.organization_id = NEW.organization_id AND p.source_system = NEW.source_system
    ) THEN
      RAISE EXCEPTION 'UE_INGESTION_PREDECESSOR_MISMATCH' USING ERRCODE = '23503';
    END IF;
    IF NEW.subject_batch_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.ue_ingestion_batch_manifests s
      WHERE s.batch_id = NEW.subject_batch_id AND s.organization_id = NEW.organization_id AND s.source_system = NEW.source_system
        AND (NEW.kind <> 'reversal' OR (s.sealed_at IS NOT NULL AND s.kind <> 'reversal'))
    ) THEN
      RAISE EXCEPTION 'UE_INGESTION_SUBJECT_MISMATCH' USING ERRCODE = '23503';
    END IF;
    IF NEW.source_manifest_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.ue_ingestion_source_manifests s
      WHERE s.id = NEW.source_manifest_id AND s.organization_id = NEW.organization_id AND s.source_system = NEW.source_system
    ) THEN
      RAISE EXCEPTION 'UE_INGESTION_SOURCE_MANIFEST_MISMATCH' USING ERRCODE = '23503';
    END IF;
    IF NEW.sealed_at IS NOT NULL THEN
      RAISE EXCEPTION 'UE_INGESTION_BATCH_MANIFEST_SEALED_ON_INSERT' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;
  IF OLD.sealed_at IS NOT NULL OR NEW.sealed_at IS NULL
     OR (to_jsonb(NEW) - ARRAY['succeeded','failed','skipped','outcome','sealed_at','outcome_digest'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['succeeded','failed','skipped','outcome','sealed_at','outcome_digest']) THEN
    RAISE EXCEPTION 'UE_INGESTION_BATCH_MANIFEST_IMMUTABLE' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
ALTER TABLE public.ue_ingestion_record_provenance ADD COLUMN prior_state jsonb;
--> statement-breakpoint
ALTER TABLE public.ue_ingestion_record_provenance ADD CONSTRAINT ue_ingestion_record_provenance_prior_check CHECK (
  prior_state IS NULL OR jsonb_typeof(prior_state) = 'object');
--> statement-breakpoint
ALTER TABLE public.ue_ingestion_person_resolutions ADD COLUMN authority_basis varchar(20);
--> statement-breakpoint
ALTER TABLE public.ue_ingestion_person_resolutions ADD CONSTRAINT ue_ingestion_person_resolutions_authority_check CHECK (
  (person_role = 'member' AND authority_basis IS NULL)
  OR (person_role = 'representative' AND (authority_basis IS NULL OR authority_basis IN ('current_mandate', 'historical_only'))));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.ue_ingestion_historical_artefacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  grievance_id uuid NOT NULL,
  external_case_id varchar(255) NOT NULL,
  family varchar(30) NOT NULL,
  classification varchar(30) NOT NULL,
  source_value jsonb NOT NULL,
  source_digest varchar(64) NOT NULL,
  source_occurred_at timestamptz,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ue_ingestion_historical_artefacts_family_check CHECK (family IN (
    'deadline', 'decision', 'consent', 'signature', 'authority_instrument', 'confidentiality_label', 'source_field')),
  CONSTRAINT ue_ingestion_historical_artefacts_classification_check CHECK (
    classification IN ('documentary', 'governed_transformation')
    AND (classification = 'governed_transformation') = (family = 'confidentiality_label')),
  CONSTRAINT ue_ingestion_historical_artefacts_dated_check CHECK (
    family IN ('confidentiality_label', 'source_field') OR source_occurred_at IS NOT NULL),
  CONSTRAINT ue_ingestion_historical_artefacts_value_check CHECK (
    jsonb_typeof(source_value) = 'object' AND octet_length(source_value::text) <= 16384),
  CONSTRAINT ue_ingestion_historical_artefacts_digest_check CHECK (source_digest ~ '^[0-9a-f]{64}$'),
  CONSTRAINT ue_ingestion_historical_artefacts_batch_fk FOREIGN KEY (organization_id, batch_id)
    REFERENCES public.ue_ingestion_batch_manifests (organization_id, batch_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS ue_ingestion_historical_artefacts_element_idx
  ON public.ue_ingestion_historical_artefacts (organization_id, grievance_id, family, source_digest);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ue_ingestion_historical_artefacts_case_idx
  ON public.ue_ingestion_historical_artefacts (organization_id, grievance_id);
--> statement-breakpoint
-- The family's own guard: a historical artefact is never changed or removed once recorded.
CREATE OR REPLACE FUNCTION public.ue_ingestion_historical_artefact_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'UE_INGESTION_HISTORICAL_ARTEFACT_IMMUTABLE' USING ERRCODE = '42501';
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS ue_ingestion_historical_artefacts_immutable ON public.ue_ingestion_historical_artefacts;
--> statement-breakpoint
CREATE TRIGGER ue_ingestion_historical_artefacts_immutable BEFORE UPDATE OR DELETE ON public.ue_ingestion_historical_artefacts
  FOR EACH ROW EXECUTE FUNCTION public.ue_ingestion_historical_artefact_guard();
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.ue_ingestion_reconciliation_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  record_index integer NOT NULL,
  external_case_id varchar(255) NOT NULL,
  reason_code varchar(40) NOT NULL,
  detail jsonb NOT NULL,
  source_ciphertext text NOT NULL,
  record_fingerprint varchar(64) NOT NULL,
  state varchar(20) NOT NULL DEFAULT 'open',
  decision varchar(20),
  decision_mapping jsonb,
  decision_reason text,
  decided_by text,
  decided_at timestamptz,
  operation_id uuid,
  receipt_digest varchar(64),
  replay_batch_id uuid,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ue_ingestion_reconciliation_items_reason_check CHECK (reason_code IN (
    'PERSON_UNRESOLVED', 'PERSON_AMBIGUOUS', 'PERSON_CONFLICT', 'NOT_A_REPRESENTATIVE', 'REPRESENTATIVE_UNGOVERNED',
    'UNSUPPORTED_FIELD', 'UNSUPPORTED_ARTEFACT', 'ARTEFACT_UNDATED', 'CONFIDENTIALITY_UNMAPPED', 'REIMPORT_CONFLICT')),
  CONSTRAINT ue_ingestion_reconciliation_items_payload_check CHECK (
    jsonb_typeof(detail) = 'object' AND octet_length(source_ciphertext) BETWEEN 16 AND 2097152),
  CONSTRAINT ue_ingestion_reconciliation_items_fingerprint_check CHECK (record_fingerprint ~ '^[0-9a-f]{64}$'),
  CONSTRAINT ue_ingestion_reconciliation_items_state_check CHECK (
    (state = 'open' AND decision IS NULL AND decision_mapping IS NULL AND decision_reason IS NULL AND decided_by IS NULL
      AND decided_at IS NULL AND operation_id IS NULL AND receipt_digest IS NULL AND replay_batch_id IS NULL AND resolved_at IS NULL)
    OR (state IN ('decided', 'resolved') AND decision IN ('replay', 'keep_platform', 'reject')
      AND length(btrim(decision_reason)) >= 3 AND length(btrim(decision_reason)) <= 2000 AND decided_by IS NOT NULL AND decided_at IS NOT NULL
      AND operation_id IS NOT NULL AND receipt_digest ~ '^[0-9a-f]{64}$'
      AND (decision <> 'keep_platform' OR reason_code = 'REIMPORT_CONFLICT')
      AND (decision_mapping IS NULL OR jsonb_typeof(decision_mapping) = 'object')
      AND (state = 'resolved') = (resolved_at IS NOT NULL)
      AND (state = 'decided') = (decision = 'replay' AND replay_batch_id IS NULL)
      AND (replay_batch_id IS NULL OR decision = 'replay'))),
  CONSTRAINT ue_ingestion_reconciliation_items_batch_fk FOREIGN KEY (organization_id, batch_id)
    REFERENCES public.ue_ingestion_batch_manifests (organization_id, batch_id),
  CONSTRAINT ue_ingestion_reconciliation_items_replay_fk FOREIGN KEY (organization_id, replay_batch_id)
    REFERENCES public.ue_ingestion_batch_manifests (organization_id, batch_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS ue_ingestion_reconciliation_items_record_idx
  ON public.ue_ingestion_reconciliation_items (batch_id, record_index);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS ue_ingestion_reconciliation_items_operation_idx
  ON public.ue_ingestion_reconciliation_items (organization_id, operation_id) WHERE operation_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ue_ingestion_reconciliation_items_open_idx
  ON public.ue_ingestion_reconciliation_items (organization_id, state, created_at);
--> statement-breakpoint
-- A reconciliation item is opened with its retained source and decided once, by the acting reviewer, who did not run the
-- import that opened it. A replay decision is resolved once, naming the replay batch. Nothing else changes; nothing is deleted.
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
DROP TRIGGER IF EXISTS ue_ingestion_reconciliation_guard ON public.ue_ingestion_reconciliation_items;
--> statement-breakpoint
CREATE TRIGGER ue_ingestion_reconciliation_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_ingestion_reconciliation_items
  FOR EACH ROW EXECUTE FUNCTION public.ue_ingestion_reconciliation_guard();
