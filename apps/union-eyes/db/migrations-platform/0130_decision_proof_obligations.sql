-- CR-19/22. Additive storage for a case operation's committed platform proof.
-- No automatic trust is granted to historical claim metadata.
CREATE TABLE public.ue_decision_proof_obligations (
  decision_id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  claim_id uuid NOT NULL REFERENCES public.claims(claim_id),
  operation text NOT NULL CHECK (operation IN ('intake', 'escalation')),
  actor_id text NOT NULL CHECK (btrim(actor_id) <> ''),
  envelope jsonb NOT NULL CHECK (jsonb_typeof(envelope) = 'object'),
  envelope_sha256 text NOT NULL CHECK (envelope_sha256 ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'settled', 'quarantined')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 12),
  lease_id uuid,
  lease_expires_at timestamptz,
  finished_at timestamptz,
  audit_record_id uuid,
  failure_code text CHECK (failure_code ~ '^[A-Z0-9_]{1,96}$'),
  UNIQUE (organization_id, claim_id, operation),
  CONSTRAINT ue_decision_proof_obligation_shape CHECK ((
    (status = 'pending' AND lease_id IS NULL AND lease_expires_at IS NULL AND finished_at IS NULL AND audit_record_id IS NULL
      AND ((attempts = 0 AND failure_code IS NULL) OR (attempts BETWEEN 1 AND 11 AND failure_code IS NOT NULL)))
    OR (status = 'processing' AND attempts > 0 AND lease_id IS NOT NULL AND lease_expires_at IS NOT NULL
      AND finished_at IS NULL AND audit_record_id IS NULL AND failure_code IS NULL)
    OR (status = 'settled' AND attempts > 0 AND lease_id IS NULL AND lease_expires_at IS NULL
      AND finished_at IS NOT NULL AND audit_record_id IS NOT NULL AND failure_code IS NULL)
    OR (status = 'quarantined' AND attempts > 0 AND lease_id IS NULL AND lease_expires_at IS NULL
      AND finished_at IS NOT NULL AND audit_record_id IS NULL AND failure_code IS NOT NULL)
  ) IS TRUE)
);
--> statement-breakpoint
CREATE INDEX ue_decision_proof_obligations_pending_idx
  ON public.ue_decision_proof_obligations (next_attempt_at, created_at, decision_id) WHERE status = 'pending';
--> statement-breakpoint
CREATE INDEX ue_decision_proof_obligations_processing_idx
  ON public.ue_decision_proof_obligations (lease_expires_at, decision_id) WHERE status = 'processing';
--> statement-breakpoint
ALTER TABLE public.ue_decision_proof_obligations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ue_decision_proof_obligations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- No tenant read grant: normal case sessions must not gain a new envelope or ledger reader.
CREATE POLICY ue_decision_proof_obligation_producer ON public.ue_decision_proof_obligations
  FOR INSERT TO union_eyes_runtime WITH CHECK (
    organization_id::text = nullif(current_setting('app.current_org_id', true), '')
    AND actor_id = nullif(current_setting('app.current_user_id', true), '')
    AND EXISTS (SELECT 1 FROM public.claims c WHERE c.claim_id = ue_decision_proof_obligations.claim_id
      AND c.organization_id = ue_decision_proof_obligations.organization_id
      AND public.ue_case_domain_row_current(c.xmin)
      AND CASE ue_decision_proof_obligations.operation
        WHEN 'intake' THEN c.status::text = 'submitted' AND c.metadata->'decision_proof' = ue_decision_proof_obligations.envelope
        WHEN 'escalation' THEN c.status::text = 'resolved' AND c.resolution_outcome = 'escalated_to_grievance'
          AND c.metadata->'escalationDecisionProof' = ue_decision_proof_obligations.envelope
        ELSE false END)
  );
--> statement-breakpoint
CREATE POLICY ue_decision_proof_obligation_worker_read ON public.ue_decision_proof_obligations
  FOR SELECT TO union_eyes_system USING (true);
--> statement-breakpoint
CREATE POLICY ue_decision_proof_obligation_worker_transition ON public.ue_decision_proof_obligations
  FOR UPDATE TO union_eyes_system USING (true) WITH CHECK (true);
--> statement-breakpoint
REVOKE ALL ON public.ue_decision_proof_obligations FROM PUBLIC, union_eyes_runtime, union_eyes_system;
--> statement-breakpoint
GRANT INSERT (decision_id, organization_id, claim_id, operation, actor_id, envelope, envelope_sha256)
  ON public.ue_decision_proof_obligations TO union_eyes_runtime;
--> statement-breakpoint
GRANT SELECT, UPDATE (status, attempts, lease_id, lease_expires_at, next_attempt_at, finished_at, audit_record_id, failure_code)
  ON public.ue_decision_proof_obligations TO union_eyes_system;
--> statement-breakpoint
CREATE FUNCTION public.ue_decision_proof_obligation_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE expected_type text;
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'UE_DECISION_PROOF_OBLIGATION_RETAINED' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    expected_type := CASE NEW.operation
      WHEN 'intake' THEN 'union.grievance.intake.submitted'
      WHEN 'escalation' THEN 'union.case.escalated' END;
    IF NEW.status <> 'pending' OR NEW.attempts <> 0 OR NOT (NEW.envelope @> jsonb_build_object(
      'system', 'platform-nar', 'version', 'ue.platform-decision-envelope.v1', 'decisionId', NEW.decision_id::text,
      'decisionType', expected_type, 'envelopeDigest', NEW.envelope_sha256,
      'decision', jsonb_build_object('id', NEW.decision_id::text, 'organizationId', NEW.organization_id::text,
        'resourceId', NEW.claim_id::text, 'actor', jsonb_build_object('id', NEW.actor_id, 'type', 'user'),
        'outcome', jsonb_build_object('status', 'approved'))
    )) THEN
      RAISE EXCEPTION 'UE_DECISION_PROOF_OBLIGATION_INVALID' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.decision_id, NEW.organization_id, NEW.claim_id, NEW.operation, NEW.actor_id, NEW.envelope, NEW.envelope_sha256, NEW.created_at)
    IS DISTINCT FROM (OLD.decision_id, OLD.organization_id, OLD.claim_id, OLD.operation, OLD.actor_id, OLD.envelope, OLD.envelope_sha256, OLD.created_at) THEN
    RAISE EXCEPTION 'UE_DECISION_PROOF_OBLIGATION_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  IF (OLD.status IN ('pending', 'processing')) AND NEW.status = 'processing' AND NEW.attempts = OLD.attempts + 1
      AND (CASE WHEN OLD.status = 'pending' THEN OLD.next_attempt_at ELSE OLD.lease_expires_at END) <= statement_timestamp()
      AND NEW.lease_id IS DISTINCT FROM OLD.lease_id
      AND NEW.lease_expires_at > statement_timestamp() AND NEW.lease_expires_at <= statement_timestamp() + interval '10 minutes' THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'processing' AND NEW.status IN ('pending', 'settled', 'quarantined') AND NEW.attempts = OLD.attempts
      AND (OLD.lease_expires_at > statement_timestamp() OR (OLD.attempts = 12 AND NEW.status = 'quarantined' AND NEW.failure_code = 'LEASE_RETRY_EXHAUSTED'))
      AND (NEW.status <> 'pending' OR (NEW.next_attempt_at > statement_timestamp() AND NEW.next_attempt_at <= statement_timestamp() + interval '1 hour')) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'UE_DECISION_PROOF_OBLIGATION_TRANSITION_REFUSED' USING ERRCODE = '23514';
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ue_decision_proof_obligation_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER ue_decision_proof_obligation_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_decision_proof_obligations
  FOR EACH ROW EXECUTE FUNCTION public.ue_decision_proof_obligation_guard();
--> statement-breakpoint
CREATE TRIGGER ue_decision_proof_obligation_no_truncate BEFORE TRUNCATE ON public.ue_decision_proof_obligations
  FOR EACH STATEMENT EXECUTE FUNCTION public.ue_decision_proof_obligation_guard();
