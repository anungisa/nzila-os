-- CR-24 prospective, unregistered source. Install only through a reconciled canonical
-- constructor/forward-upgrade candidate after 0130. Presence does not enable a scheduler.
-- These records are observations, never producer authorization or signing admission.
CREATE TABLE public.ue_historical_proof_census_state (
  id text PRIMARY KEY CHECK (id = 'historical-v1'),
  cycle integer NOT NULL DEFAULT 0 CHECK (cycle >= 0),
  after_claim_id uuid,
  after_operation text CHECK (after_operation IN ('intake', 'escalation')),
  lease_id uuid,
  lease_expires_at timestamptz,
  completed_pages bigint NOT NULL DEFAULT 0 CHECK (completed_pages >= 0),
  last_page_count integer NOT NULL DEFAULT 0 CHECK (last_page_count BETWEEN 0 AND 200),
  unresolved_observations bigint NOT NULL DEFAULT 0 CHECK (unresolved_observations >= 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((after_claim_id IS NULL) = (after_operation IS NULL)),
  CHECK ((lease_id IS NULL) = (lease_expires_at IS NULL))
);
--> statement-breakpoint
CREATE TABLE public.ue_historical_proof_observations (
  id uuid PRIMARY KEY,
  lease_id uuid NOT NULL,
  cycle integer NOT NULL CHECK (cycle >= 0),
  claim_id uuid NOT NULL,
  operation text NOT NULL CHECK (operation IN ('intake', 'escalation')),
  organization_id uuid,
  input_sha256 text NOT NULL CHECK (input_sha256 ~ '^[a-f0-9]{64}$'),
  outcome text NOT NULL CHECK (outcome IN ('verified_existing_settlement', 'missing_original_authorization',
    'ledger_record_conflict', 'invalid_envelope', 'verification_material_unavailable',
    'provider_verification_unresolved', 'ledger_verification_unresolved', 'verification_execution_unavailable', 'source_changed')),
  reason text NOT NULL CHECK (reason ~ '^[A-Z0-9_]{1,96}$'),
  decision_id uuid,
  audit_record_id uuid,
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT ue_hist_observation_lease_source_key UNIQUE (lease_id, claim_id, operation),
  CHECK ((outcome = 'verified_existing_settlement') = (audit_record_id IS NOT NULL)),
  CHECK (outcome <> 'verified_existing_settlement' OR decision_id IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE public.ue_historical_proof_census_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ue_historical_proof_census_state FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ue_historical_proof_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ue_historical_proof_observations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ue_historical_proof_census_state, public.ue_historical_proof_observations FROM PUBLIC, union_eyes_runtime, union_eyes_system;
GRANT SELECT, INSERT, UPDATE ON public.ue_historical_proof_census_state TO union_eyes_system;
GRANT SELECT, INSERT ON public.ue_historical_proof_observations TO union_eyes_system;
CREATE POLICY ue_v2_system_select ON public.ue_historical_proof_census_state FOR SELECT TO union_eyes_system USING (true);
CREATE POLICY ue_v2_system_insert ON public.ue_historical_proof_census_state FOR INSERT TO union_eyes_system WITH CHECK (true);
CREATE POLICY ue_v2_system_update ON public.ue_historical_proof_census_state FOR UPDATE TO union_eyes_system USING (true) WITH CHECK (true);
CREATE POLICY ue_v2_system_select ON public.ue_historical_proof_observations FOR SELECT TO union_eyes_system USING (true);
CREATE POLICY ue_v2_system_insert ON public.ue_historical_proof_observations FOR INSERT TO union_eyes_system WITH CHECK (true);
--> statement-breakpoint
CREATE FUNCTION public.ue_historical_proof_census_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'UE_HISTORICAL_CENSUS_RETAINED' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.cycle = 0 AND NEW.after_claim_id IS NULL AND NEW.after_operation IS NULL AND NEW.lease_id IS NULL
        AND NEW.lease_expires_at IS NULL AND NEW.completed_pages = 0 AND NEW.last_page_count = 0 AND NEW.unresolved_observations = 0 THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'UE_HISTORICAL_CENSUS_INITIAL_STATE_INVALID' USING ERRCODE = '23514';
  END IF;
  IF (NEW.id, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.created_at) THEN
    RAISE EXCEPTION 'UE_HISTORICAL_CENSUS_IDENTITY_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  IF (OLD.lease_id IS NULL OR OLD.lease_expires_at <= clock_timestamp())
      AND NEW.lease_id IS NOT NULL AND NEW.lease_id IS DISTINCT FROM OLD.lease_id
      AND NEW.lease_expires_at > clock_timestamp() AND NEW.lease_expires_at <= clock_timestamp() + interval '10 minutes'
      AND (NEW.cycle, NEW.after_claim_id, NEW.after_operation, NEW.completed_pages, NEW.last_page_count, NEW.unresolved_observations)
        IS NOT DISTINCT FROM (OLD.cycle, OLD.after_claim_id, OLD.after_operation, OLD.completed_pages, OLD.last_page_count, OLD.unresolved_observations) THEN
    RETURN NEW;
  END IF;
  IF OLD.lease_id IS NOT NULL AND OLD.lease_expires_at > clock_timestamp() AND NEW.lease_id IS NULL AND NEW.lease_expires_at IS NULL
      AND NEW.completed_pages = OLD.completed_pages + 1
      AND NEW.last_page_count = (SELECT count(*) FROM public.ue_historical_proof_observations o WHERE o.lease_id = OLD.lease_id)
      AND NEW.unresolved_observations = OLD.unresolved_observations + (SELECT count(*) FROM public.ue_historical_proof_observations o
        WHERE o.lease_id = OLD.lease_id AND o.outcome <> 'verified_existing_settlement')
      AND ((NEW.cycle = OLD.cycle + 1 AND NEW.after_claim_id IS NULL AND NEW.after_operation IS NULL)
        OR (NEW.cycle = OLD.cycle AND NEW.after_claim_id IS NOT NULL AND NEW.last_page_count > 0
          AND (OLD.after_claim_id IS NULL OR (NEW.after_claim_id, NEW.after_operation) > (OLD.after_claim_id, OLD.after_operation))
          AND (NEW.after_claim_id, NEW.after_operation) = (SELECT o.claim_id, o.operation
            FROM public.ue_historical_proof_observations o WHERE o.lease_id = OLD.lease_id ORDER BY o.claim_id DESC, o.operation DESC LIMIT 1))) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'UE_HISTORICAL_CENSUS_TRANSITION_REFUSED' USING ERRCODE = '23514';
END $$;
--> statement-breakpoint
CREATE FUNCTION public.ue_historical_proof_observation_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'UE_HISTORICAL_OBSERVATION_RETAINED' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ue_historical_proof_census_state s
      WHERE s.id = 'historical-v1' AND s.lease_id = NEW.lease_id AND s.cycle = NEW.cycle AND s.lease_expires_at > clock_timestamp()
        AND (s.after_claim_id IS NULL OR (NEW.claim_id, NEW.operation) > (s.after_claim_id, s.after_operation)))
      OR (SELECT count(*) FROM public.ue_historical_proof_observations o WHERE o.lease_id = NEW.lease_id) >= 200 THEN
    RAISE EXCEPTION 'UE_HISTORICAL_OBSERVATION_LEASE_INVALID' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ue_historical_proof_census_guard(), public.ue_historical_proof_observation_guard() FROM PUBLIC, union_eyes_runtime, union_eyes_system;
CREATE TRIGGER ue_historical_proof_census_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_historical_proof_census_state
  FOR EACH ROW EXECUTE FUNCTION public.ue_historical_proof_census_guard();
CREATE TRIGGER ue_historical_proof_census_no_truncate BEFORE TRUNCATE ON public.ue_historical_proof_census_state
  FOR EACH STATEMENT EXECUTE FUNCTION public.ue_historical_proof_census_guard();
CREATE TRIGGER ue_historical_proof_observation_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_historical_proof_observations
  FOR EACH ROW EXECUTE FUNCTION public.ue_historical_proof_observation_guard();
CREATE TRIGGER ue_historical_proof_observation_no_truncate BEFORE TRUNCATE ON public.ue_historical_proof_observations
  FOR EACH STATEMENT EXECUTE FUNCTION public.ue_historical_proof_observation_guard();
