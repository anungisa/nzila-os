-- OCI C01.2 DISPOSABLE QUALIFICATION ONLY.
-- Not in a migration root or journal. No production application or role grants.
-- The fixture owner is not an institutional decision-maker. These constraints
-- inspect structural bindings; the real kernel, live consent, applicable mandate,
-- canonical audit, retention and command authorization are separate requirements.
CREATE SCHEMA oci_ce_candidate;
REVOKE ALL ON SCHEMA oci_ce_candidate FROM PUBLIC;

CREATE FUNCTION oci_ce_candidate.digest(parts jsonb) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog
AS $fn$
  -- All tuple strings are constrained ASCII refs, hashes, or canonical times;
  -- none can contain comma-space. Match the existing JS fixed-tuple encoding.
  SELECT encode(sha256(convert_to(replace(parts::text, ', ', ','), 'UTF8')), 'hex')
$fn$;

CREATE FUNCTION oci_ce_candidate.utc_text(value timestamptz) RETURNS text
LANGUAGE sql STABLE STRICT SET search_path = pg_catalog
AS $fn$
  SELECT to_char(value AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$fn$;

CREATE TABLE oci_ce_candidate.subjects (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  workbook_id uuid NOT NULL REFERENCES public.workbooks(id),
  assessment_id uuid NOT NULL REFERENCES public.icra_assessments(id),
  candidate_hash text NOT NULL CHECK (candidate_hash ~ '^[0-9a-f]{64}$'),
  evidence_hash text NOT NULL CHECK (evidence_hash ~ '^[0-9a-f]{64}$'),
  subject_hash text NOT NULL UNIQUE CHECK (subject_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL,
  event_count integer NOT NULL DEFAULT 0 CHECK (event_count >= 0),
  head_hash text CHECK (head_hash ~ '^[0-9a-f]{64}$'),
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','adopted','declined','deferred','disputed','withdrawn','superseded')),
  UNIQUE (organization_id, id),
  CHECK ((event_count = 0 AND head_hash IS NULL AND state = 'draft')
      OR (event_count > 0 AND head_hash IS NOT NULL AND state <> 'draft'))
);

CREATE TABLE oci_ce_candidate.ceremonies (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  subject_id uuid NOT NULL,
  approval_request_id uuid NOT NULL UNIQUE REFERENCES public.ue_authority_approval_requests(id) DEFERRABLE INITIALLY DEFERRED,
  expected_count integer NOT NULL CHECK (expected_count >= 0),
  expected_head text CHECK (expected_head ~ '^[0-9a-f]{64}$'),
  decision text NOT NULL CHECK (decision IN ('adopted','declined','deferred','disputed','withdrawn','superseded')),
  consent_hash text NOT NULL CHECK (consent_hash ~ '^[0-9a-f]{64}$'),
  instrument_hash text NOT NULL CHECK (instrument_hash ~ '^[0-9a-f]{64}$'),
  rationale_hash text NOT NULL CHECK (rationale_hash ~ '^[0-9a-f]{64}$'),
  replacement_candidate_hash text CHECK (replacement_candidate_hash ~ '^[0-9a-f]{64}$'),
  proposed_at timestamptz NOT NULL,
  proposal_hash text NOT NULL UNIQUE CHECK (proposal_hash ~ '^[0-9a-f]{64}$'),
  FOREIGN KEY (organization_id, subject_id) REFERENCES oci_ce_candidate.subjects(organization_id,id),
  UNIQUE (organization_id, subject_id, id),
  CHECK (id <> approval_request_id),
  CHECK ((expected_count = 0) = (expected_head IS NULL)),
  CHECK ((decision = 'superseded') = (replacement_candidate_hash IS NOT NULL))
);

CREATE TABLE oci_ce_candidate.events (
  ceremony_id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  subject_id uuid NOT NULL,
  sequence integer NOT NULL CHECK (sequence > 0),
  previous_hash text CHECK (previous_hash ~ '^[0-9a-f]{64}$'),
  decision text NOT NULL CHECK (decision IN ('adopted','declined','deferred','disputed','withdrawn','superseded')),
  recorded_at text NOT NULL CHECK (recorded_at ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'),
  approval_request_id uuid NOT NULL UNIQUE REFERENCES public.ue_authority_approval_requests(id),
  consent_hash text NOT NULL CHECK (consent_hash ~ '^[0-9a-f]{64}$'),
  instrument_hash text NOT NULL CHECK (instrument_hash ~ '^[0-9a-f]{64}$'),
  rationale_hash text NOT NULL CHECK (rationale_hash ~ '^[0-9a-f]{64}$'),
  replacement_candidate_hash text CHECK (replacement_candidate_hash ~ '^[0-9a-f]{64}$'),
  event_hash text NOT NULL UNIQUE CHECK (event_hash ~ '^[0-9a-f]{64}$'),
  FOREIGN KEY (organization_id, subject_id, ceremony_id)
    REFERENCES oci_ce_candidate.ceremonies(organization_id,subject_id,id),
  UNIQUE (organization_id, subject_id, sequence),
  CHECK ((sequence = 1) = (previous_hash IS NULL)),
  CHECK ((decision = 'superseded') = (replacement_candidate_hash IS NOT NULL))
);

CREATE FUNCTION oci_ce_candidate.assert_scope(org uuid, wb uuid, assessment uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
BEGIN
  PERFORM 1 FROM public.workbooks WHERE id = wb AND claimed_org_id = org FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'OCI workbook scope not established'; END IF;
  PERFORM 1 FROM public.icra_assessments WHERE id = assessment AND claimed_org_id = org FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'OCI assessment scope not established'; END IF;
END
$fn$;

-- The current workbook grant is a necessary processing condition, not an
-- institutional adoption mandate. Strict candidate input shape; no legacy
-- consent backfill or assumption that a missing grant is active.
CREATE FUNCTION oci_ce_candidate.current_consent_hash(org uuid, wb uuid) RETURNS text
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
DECLARE
  c jsonb;
  stamp text;
  granted_at timestamptz;
  ordered_purposes jsonb;
BEGIN
  SELECT consent INTO c FROM public.workbooks
    WHERE id = wb AND claimed_org_id = org FOR SHARE;
  IF NOT FOUND OR jsonb_typeof(c) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
  IF c->>'noticeVersion' IS DISTINCT FROM 'ue-workbook-persistence-2026-11-09'
    OR c->'granted' IS DISTINCT FROM 'true'::jsonb
    OR c->'withdrawnAt' IS DISTINCT FROM 'null'::jsonb
    OR jsonb_typeof(c->'purposes') IS DISTINCT FROM 'array'
    OR jsonb_typeof(c->'grantedAt') IS DISTINCT FROM 'string'
  THEN RETURN NULL; END IF;
  IF jsonb_array_length(c->'purposes') <> 4
    OR NOT (c->'purposes' @> '["persist","process","share","checkout"]'::jsonb)
  THEN RETURN NULL; END IF;
  stamp := c->>'grantedAt';
  IF stamp !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
BEGIN
  PERFORM oci_ce_candidate.assert_scope(NEW.organization_id, NEW.workbook_id, NEW.assessment_id);
  IF NEW.event_count <> 0 OR NEW.head_hash IS NOT NULL OR NEW.state <> 'draft' THEN
    RAISE EXCEPTION 'OCI initial checkpoint must be empty';
  END IF;
  NEW.created_at := clock_timestamp();
  NEW.subject_hash := oci_ce_candidate.digest(jsonb_build_array('1.0.0','subject',
    NEW.organization_id::text, NEW.assessment_id::text, NEW.candidate_hash, NEW.evidence_hash));
  RETURN NEW;
END
$fn$;
CREATE TRIGGER oci_subject_insert BEFORE INSERT ON oci_ce_candidate.subjects
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.subject_insert();

CREATE FUNCTION oci_ce_candidate.transition_allowed(previous text, next_state text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog
AS $fn$
  SELECT CASE previous
    WHEN 'draft' THEN next_state IN ('adopted','declined','deferred','withdrawn')
    WHEN 'deferred' THEN next_state IN ('adopted','declined','withdrawn')
    WHEN 'adopted' THEN next_state IN ('disputed','withdrawn','superseded')
    WHEN 'disputed' THEN next_state IN ('adopted','declined','withdrawn','superseded')
    ELSE false END
$fn$;

CREATE FUNCTION oci_ce_candidate.ceremony_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
DECLARE root oci_ce_candidate.subjects%ROWTYPE;
BEGIN
  SELECT * INTO STRICT root FROM oci_ce_candidate.subjects
    WHERE organization_id = NEW.organization_id AND id = NEW.subject_id FOR UPDATE;
  PERFORM oci_ce_candidate.assert_scope(root.organization_id, root.workbook_id, root.assessment_id);
  IF oci_ce_candidate.current_consent_hash(root.organization_id, root.workbook_id) IS DISTINCT FROM NEW.consent_hash
  THEN RAISE EXCEPTION 'OCI proposal consent not current'; END IF;
  IF NEW.expected_count <> root.event_count OR NEW.expected_head IS DISTINCT FROM root.head_hash
      OR NOT oci_ce_candidate.transition_allowed(root.state, NEW.decision) THEN
    RAISE EXCEPTION 'OCI stale or invalid proposed transition';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ue_authority_approval_requests WHERE id = NEW.approval_request_id) THEN
    RAISE EXCEPTION 'OCI proposal must precede its approval request';
  END IF;
  IF NEW.decision = 'superseded' AND (
    NEW.replacement_candidate_hash = root.candidate_hash OR NOT EXISTS (
      SELECT 1 FROM oci_ce_candidate.subjects s WHERE s.organization_id = root.organization_id
        AND s.workbook_id = root.workbook_id AND s.assessment_id = root.assessment_id
        AND s.candidate_hash = NEW.replacement_candidate_hash
    )
  ) THEN RAISE EXCEPTION 'OCI replacement not registered in the same scope'; END IF;
  -- The real kernel's request created_at defaults to now(), i.e. transaction_timestamp().
  -- This pin is the transaction clock; the prior-absence and deferred open-request
  -- checks enforce the creation order inside that transaction.
  NEW.proposed_at := date_trunc('milliseconds', transaction_timestamp());
  IF root.event_count > 0 AND NOT EXISTS (
    SELECT 1 FROM oci_ce_candidate.events e WHERE e.organization_id = root.organization_id
      AND e.subject_id = root.id AND e.sequence = root.event_count
      AND e.event_hash = root.head_hash AND e.recorded_at <= oci_ce_candidate.utc_text(NEW.proposed_at)
  ) THEN RAISE EXCEPTION 'OCI proposal clock or historical checkpoint invalid'; END IF;
  NEW.proposal_hash := oci_ce_candidate.digest(jsonb_build_array(
    '1.0.0','oci.institutional-decision-ceremony','1.0.0', NEW.id::text, root.workbook_id::text,
    root.subject_hash, NEW.approval_request_id::text, NEW.instrument_hash, NEW.consent_hash,
    NEW.expected_count, NEW.expected_head, oci_ce_candidate.utc_text(NEW.proposed_at),
    jsonb_build_array(root.subject_hash, NEW.expected_count + 1, NEW.expected_head, NEW.decision,
      NEW.approval_request_id::text, NEW.consent_hash, NEW.id::text, NEW.rationale_hash,
      NEW.instrument_hash, NEW.replacement_candidate_hash)
  ));
  RETURN NEW;
END
$fn$;
CREATE TRIGGER oci_ceremony_insert BEFORE INSERT ON oci_ce_candidate.ceremonies
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.ceremony_insert();

CREATE FUNCTION oci_ce_candidate.ceremony_request_at_commit() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
BEGIN
  -- A same-transaction FK allows pinning the immutable proposal before the
  -- existing kernel creates the approval request. It must still be open.
  PERFORM 1 FROM public.ue_authority_approval_requests r
    WHERE r.id = NEW.approval_request_id AND r.organization_id = NEW.organization_id
      AND r.subject_type = 'oci_decision_subject' AND r.subject_id = NEW.id
      AND r.created_at = transaction_timestamp()
      AND date_trunc('milliseconds', r.created_at) = NEW.proposed_at
      AND r.status = 'open' AND r.decided_at IS NULL
      AND r.risk_class IN ('high','critical') AND r.required_approvals >= 2;
  IF NOT FOUND THEN RAISE EXCEPTION 'OCI approval request not bound to proposal'; END IF;
  RETURN NULL;
END
$fn$;
CREATE CONSTRAINT TRIGGER oci_ceremony_request_at_commit
AFTER INSERT ON oci_ce_candidate.ceremonies DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.ceremony_request_at_commit();

CREATE FUNCTION oci_ce_candidate.event_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
DECLARE
  proposal oci_ce_candidate.ceremonies%ROWTYPE;
  root oci_ce_candidate.subjects%ROWTYPE;
  recorded timestamptz;
BEGIN
  SELECT * INTO STRICT proposal FROM oci_ce_candidate.ceremonies WHERE id = NEW.ceremony_id;
  SELECT * INTO STRICT root FROM oci_ce_candidate.subjects
    WHERE organization_id = proposal.organization_id AND id = proposal.subject_id FOR UPDATE;
  PERFORM oci_ce_candidate.assert_scope(root.organization_id, root.workbook_id, root.assessment_id);
  IF oci_ce_candidate.current_consent_hash(root.organization_id, root.workbook_id) IS DISTINCT FROM proposal.consent_hash
  THEN RAISE EXCEPTION 'OCI recording consent not current'; END IF;
  IF root.event_count <> proposal.expected_count OR root.head_hash IS DISTINCT FROM proposal.expected_head
      OR NOT oci_ce_candidate.transition_allowed(root.state, proposal.decision) THEN
    RAISE EXCEPTION 'OCI checkpoint changed or transition forbidden';
  END IF;
  recorded := clock_timestamp();
  -- Structural historical satisfaction ONLY. Does not replace actual kernel
  -- vote/mandate inspection, live consent, or institutional command authority.
  PERFORM 1 FROM public.ue_authority_approval_requests r
    WHERE r.id = proposal.approval_request_id AND r.organization_id = root.organization_id
      AND r.subject_type = 'oci_decision_subject' AND r.subject_id = proposal.id
      AND r.status = 'satisfied' AND r.risk_class IN ('high','critical') AND r.required_approvals >= 2
      AND date_trunc('milliseconds', r.created_at) = proposal.proposed_at
      AND r.decided_at >= r.created_at AND r.decided_at <= recorded;
  IF NOT FOUND THEN RAISE EXCEPTION 'OCI recorded approval not established'; END IF;
  -- Check actual ordering at full database precision above, then encode the
  -- existing TypeScript protocol's millisecond precision. Never invent a future instant.
  IF root.event_count > 0 AND NOT EXISTS (
    SELECT 1 FROM oci_ce_candidate.events e
    WHERE e.organization_id = root.organization_id AND e.subject_id = root.id
      AND e.sequence = root.event_count AND e.event_hash = root.head_hash
      AND e.recorded_at <= oci_ce_candidate.utc_text(recorded)
  ) THEN RAISE EXCEPTION 'OCI recording clock or historical checkpoint invalid'; END IF;

  NEW.organization_id := root.organization_id;
  NEW.subject_id := root.id;
  NEW.sequence := root.event_count + 1;
  NEW.previous_hash := root.head_hash;
  NEW.decision := proposal.decision;
  NEW.recorded_at := oci_ce_candidate.utc_text(recorded);
  NEW.approval_request_id := proposal.approval_request_id;
  NEW.consent_hash := proposal.consent_hash;
  NEW.instrument_hash := proposal.instrument_hash;
  NEW.rationale_hash := proposal.rationale_hash;
  NEW.replacement_candidate_hash := proposal.replacement_candidate_hash;
  NEW.event_hash := oci_ce_candidate.digest(jsonb_build_array('1.0.0','event',root.subject_hash,
    NEW.sequence, NEW.previous_hash, NEW.decision, NEW.recorded_at, NEW.approval_request_id::text,
    NEW.consent_hash, NEW.ceremony_id::text, NEW.rationale_hash, NEW.instrument_hash, NEW.replacement_candidate_hash));
  RETURN NEW;
END
$fn$;
CREATE TRIGGER oci_event_insert BEFORE INSERT ON oci_ce_candidate.events
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.event_insert();

CREATE FUNCTION oci_ce_candidate.subject_checkpoint_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
BEGIN
  IF pg_trigger_depth() < 2 OR NEW.event_count <> OLD.event_count + 1
    OR (to_jsonb(NEW) - ARRAY['event_count','head_hash','state']) IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['event_count','head_hash','state'])
    OR NOT EXISTS (SELECT 1 FROM oci_ce_candidate.events e
      WHERE e.organization_id = OLD.organization_id AND e.subject_id = OLD.id
        AND e.sequence = NEW.event_count AND e.event_hash = NEW.head_hash
        AND e.previous_hash IS NOT DISTINCT FROM OLD.head_hash AND e.decision = NEW.state)
  THEN RAISE EXCEPTION 'OCI checkpoint updates require the appended event'; END IF;
  RETURN NEW;
END
$fn$;
CREATE TRIGGER oci_subject_checkpoint_guard BEFORE UPDATE ON oci_ce_candidate.subjects
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.subject_checkpoint_guard();

CREATE FUNCTION oci_ce_candidate.advance_checkpoint() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
BEGIN
  UPDATE oci_ce_candidate.subjects SET event_count = NEW.sequence, head_hash = NEW.event_hash, state = NEW.decision
    WHERE organization_id = NEW.organization_id AND id = NEW.subject_id
      AND event_count = NEW.sequence - 1 AND head_hash IS NOT DISTINCT FROM NEW.previous_hash;
  IF NOT FOUND THEN RAISE EXCEPTION 'OCI checkpoint compare-and-swap failed'; END IF;
  RETURN NULL;
END
$fn$;
CREATE TRIGGER oci_advance_checkpoint AFTER INSERT ON oci_ce_candidate.events
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.advance_checkpoint();

CREATE FUNCTION oci_ce_candidate.reject_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $fn$
BEGIN
  RAISE EXCEPTION 'OCI immutable history: % forbidden on %', TG_OP, TG_TABLE_NAME USING ERRCODE = '42501';
END
$fn$;

CREATE TRIGGER oci_subject_no_delete BEFORE DELETE ON oci_ce_candidate.subjects
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_subject_no_truncate BEFORE TRUNCATE ON oci_ce_candidate.subjects
FOR EACH STATEMENT EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_ceremony_immutable BEFORE UPDATE OR DELETE ON oci_ce_candidate.ceremonies
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_ceremony_no_truncate BEFORE TRUNCATE ON oci_ce_candidate.ceremonies
FOR EACH STATEMENT EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_event_immutable BEFORE UPDATE OR DELETE ON oci_ce_candidate.events
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_event_no_truncate BEFORE TRUNCATE ON oci_ce_candidate.events
FOR EACH STATEMENT EXECUTE FUNCTION oci_ce_candidate.reject_mutation();

ALTER TABLE oci_ce_candidate.subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.subjects FORCE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.ceremonies ENABLE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.ceremonies FORCE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.events FORCE ROW LEVEL SECURITY;

-- A review is distinct from an institutional adoption event. A valid intake
-- command must bind the exact subject to the review in its own transaction.
-- This disposable schema does not establish intake authority or grant DML.
CREATE TABLE oci_ce_candidate.recourse_holds (
  review_id uuid PRIMARY KEY REFERENCES public.ue_authority_reviews(id),
  organization_id uuid NOT NULL,
  subject_id uuid NOT NULL,
  contested_head text NOT NULL CHECK (contested_head ~ '^[0-9a-f]{64}
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA oci_ce_candidate FROM PUBLIC;
-- No policy or grants. Only disposable owner/superuser fixture execution.

  THEN RETURN NULL; END IF;
  BEGIN
    granted_at := stamp::timestamptz;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN NULL;
  END;
  IF oci_ce_candidate.utc_text(granted_at) <> stamp OR granted_at > clock_timestamp() THEN RETURN NULL; END IF;
  SELECT jsonb_agg(p ORDER BY p COLLATE "C") INTO ordered_purposes
    FROM jsonb_array_elements_text(c->'purposes') AS items(p);
  RETURN oci_ce_candidate.digest(jsonb_build_array('oci.workbook-consent.v1',
    org::text, wb::text, c->>'noticeVersion', ordered_purposes, true, stamp, NULL));
END
$fn$;

CREATE FUNCTION oci_ce_candidate.subject_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
BEGIN
  PERFORM oci_ce_candidate.assert_scope(NEW.organization_id, NEW.workbook_id, NEW.assessment_id);
  IF NEW.event_count <> 0 OR NEW.head_hash IS NOT NULL OR NEW.state <> 'draft' THEN
    RAISE EXCEPTION 'OCI initial checkpoint must be empty';
  END IF;
  NEW.created_at := clock_timestamp();
  NEW.subject_hash := oci_ce_candidate.digest(jsonb_build_array('1.0.0','subject',
    NEW.organization_id::text, NEW.assessment_id::text, NEW.candidate_hash, NEW.evidence_hash));
  RETURN NEW;
END
$fn$;
CREATE TRIGGER oci_subject_insert BEFORE INSERT ON oci_ce_candidate.subjects
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.subject_insert();

CREATE FUNCTION oci_ce_candidate.transition_allowed(previous text, next_state text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog
AS $fn$
  SELECT CASE previous
    WHEN 'draft' THEN next_state IN ('adopted','declined','deferred','withdrawn')
    WHEN 'deferred' THEN next_state IN ('adopted','declined','withdrawn')
    WHEN 'adopted' THEN next_state IN ('disputed','withdrawn','superseded')
    WHEN 'disputed' THEN next_state IN ('adopted','declined','withdrawn','superseded')
    ELSE false END
$fn$;

CREATE FUNCTION oci_ce_candidate.ceremony_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
DECLARE root oci_ce_candidate.subjects%ROWTYPE;
BEGIN
  SELECT * INTO STRICT root FROM oci_ce_candidate.subjects
    WHERE organization_id = NEW.organization_id AND id = NEW.subject_id FOR UPDATE;
  PERFORM oci_ce_candidate.assert_scope(root.organization_id, root.workbook_id, root.assessment_id);
  IF NEW.expected_count <> root.event_count OR NEW.expected_head IS DISTINCT FROM root.head_hash
      OR NOT oci_ce_candidate.transition_allowed(root.state, NEW.decision) THEN
    RAISE EXCEPTION 'OCI stale or invalid proposed transition';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ue_authority_approval_requests WHERE id = NEW.approval_request_id) THEN
    RAISE EXCEPTION 'OCI proposal must precede its approval request';
  END IF;
  IF NEW.decision = 'superseded' AND (
    NEW.replacement_candidate_hash = root.candidate_hash OR NOT EXISTS (
      SELECT 1 FROM oci_ce_candidate.subjects s WHERE s.organization_id = root.organization_id
        AND s.workbook_id = root.workbook_id AND s.assessment_id = root.assessment_id
        AND s.candidate_hash = NEW.replacement_candidate_hash
    )
  ) THEN RAISE EXCEPTION 'OCI replacement not registered in the same scope'; END IF;
  -- The real kernel's request created_at defaults to now(), i.e. transaction_timestamp().
  -- This pin is the transaction clock; the prior-absence and deferred open-request
  -- checks enforce the creation order inside that transaction.
  NEW.proposed_at := date_trunc('milliseconds', transaction_timestamp());
  IF root.event_count > 0 AND NOT EXISTS (
    SELECT 1 FROM oci_ce_candidate.events e WHERE e.organization_id = root.organization_id
      AND e.subject_id = root.id AND e.sequence = root.event_count
      AND e.event_hash = root.head_hash AND e.recorded_at <= oci_ce_candidate.utc_text(NEW.proposed_at)
  ) THEN RAISE EXCEPTION 'OCI proposal clock or historical checkpoint invalid'; END IF;
  NEW.proposal_hash := oci_ce_candidate.digest(jsonb_build_array(
    '1.0.0','oci.institutional-decision-ceremony','1.0.0', NEW.id::text, root.workbook_id::text,
    root.subject_hash, NEW.approval_request_id::text, NEW.instrument_hash, NEW.consent_hash,
    NEW.expected_count, NEW.expected_head, oci_ce_candidate.utc_text(NEW.proposed_at),
    jsonb_build_array(root.subject_hash, NEW.expected_count + 1, NEW.expected_head, NEW.decision,
      NEW.approval_request_id::text, NEW.consent_hash, NEW.id::text, NEW.rationale_hash,
      NEW.instrument_hash, NEW.replacement_candidate_hash)
  ));
  RETURN NEW;
END
$fn$;
CREATE TRIGGER oci_ceremony_insert BEFORE INSERT ON oci_ce_candidate.ceremonies
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.ceremony_insert();

CREATE FUNCTION oci_ce_candidate.ceremony_request_at_commit() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
BEGIN
  -- A same-transaction FK allows pinning the immutable proposal before the
  -- existing kernel creates the approval request. It must still be open.
  PERFORM 1 FROM public.ue_authority_approval_requests r
    WHERE r.id = NEW.approval_request_id AND r.organization_id = NEW.organization_id
      AND r.subject_type = 'oci_decision_subject' AND r.subject_id = NEW.id
      AND r.created_at = transaction_timestamp()
      AND date_trunc('milliseconds', r.created_at) = NEW.proposed_at
      AND r.status = 'open' AND r.decided_at IS NULL
      AND r.risk_class IN ('high','critical') AND r.required_approvals >= 2;
  IF NOT FOUND THEN RAISE EXCEPTION 'OCI approval request not bound to proposal'; END IF;
  RETURN NULL;
END
$fn$;
CREATE CONSTRAINT TRIGGER oci_ceremony_request_at_commit
AFTER INSERT ON oci_ce_candidate.ceremonies DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.ceremony_request_at_commit();

CREATE FUNCTION oci_ce_candidate.event_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
DECLARE
  proposal oci_ce_candidate.ceremonies%ROWTYPE;
  root oci_ce_candidate.subjects%ROWTYPE;
  recorded timestamptz;
BEGIN
  SELECT * INTO STRICT proposal FROM oci_ce_candidate.ceremonies WHERE id = NEW.ceremony_id;
  SELECT * INTO STRICT root FROM oci_ce_candidate.subjects
    WHERE organization_id = proposal.organization_id AND id = proposal.subject_id FOR UPDATE;
  PERFORM oci_ce_candidate.assert_scope(root.organization_id, root.workbook_id, root.assessment_id);
  IF root.event_count <> proposal.expected_count OR root.head_hash IS DISTINCT FROM proposal.expected_head
      OR NOT oci_ce_candidate.transition_allowed(root.state, proposal.decision) THEN
    RAISE EXCEPTION 'OCI checkpoint changed or transition forbidden';
  END IF;
  recorded := clock_timestamp();
  -- Structural historical satisfaction ONLY. Does not replace actual kernel
  -- vote/mandate inspection, live consent, or institutional command authority.
  PERFORM 1 FROM public.ue_authority_approval_requests r
    WHERE r.id = proposal.approval_request_id AND r.organization_id = root.organization_id
      AND r.subject_type = 'oci_decision_subject' AND r.subject_id = proposal.id
      AND r.status = 'satisfied' AND r.risk_class IN ('high','critical') AND r.required_approvals >= 2
      AND date_trunc('milliseconds', r.created_at) = proposal.proposed_at
      AND r.decided_at >= r.created_at AND r.decided_at <= recorded;
  IF NOT FOUND THEN RAISE EXCEPTION 'OCI recorded approval not established'; END IF;
  -- Check actual ordering at full database precision above, then encode the
  -- existing TypeScript protocol's millisecond precision. Never invent a future instant.
  IF root.event_count > 0 AND NOT EXISTS (
    SELECT 1 FROM oci_ce_candidate.events e
    WHERE e.organization_id = root.organization_id AND e.subject_id = root.id
      AND e.sequence = root.event_count AND e.event_hash = root.head_hash
      AND e.recorded_at <= oci_ce_candidate.utc_text(recorded)
  ) THEN RAISE EXCEPTION 'OCI recording clock or historical checkpoint invalid'; END IF;

  NEW.organization_id := root.organization_id;
  NEW.subject_id := root.id;
  NEW.sequence := root.event_count + 1;
  NEW.previous_hash := root.head_hash;
  NEW.decision := proposal.decision;
  NEW.recorded_at := oci_ce_candidate.utc_text(recorded);
  NEW.approval_request_id := proposal.approval_request_id;
  NEW.consent_hash := proposal.consent_hash;
  NEW.instrument_hash := proposal.instrument_hash;
  NEW.rationale_hash := proposal.rationale_hash;
  NEW.replacement_candidate_hash := proposal.replacement_candidate_hash;
  NEW.event_hash := oci_ce_candidate.digest(jsonb_build_array('1.0.0','event',root.subject_hash,
    NEW.sequence, NEW.previous_hash, NEW.decision, NEW.recorded_at, NEW.approval_request_id::text,
    NEW.consent_hash, NEW.ceremony_id::text, NEW.rationale_hash, NEW.instrument_hash, NEW.replacement_candidate_hash));
  RETURN NEW;
END
$fn$;
CREATE TRIGGER oci_event_insert BEFORE INSERT ON oci_ce_candidate.events
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.event_insert();

CREATE FUNCTION oci_ce_candidate.subject_checkpoint_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
BEGIN
  IF pg_trigger_depth() < 2 OR NEW.event_count <> OLD.event_count + 1
    OR (to_jsonb(NEW) - ARRAY['event_count','head_hash','state']) IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['event_count','head_hash','state'])
    OR NOT EXISTS (SELECT 1 FROM oci_ce_candidate.events e
      WHERE e.organization_id = OLD.organization_id AND e.subject_id = OLD.id
        AND e.sequence = NEW.event_count AND e.event_hash = NEW.head_hash
        AND e.previous_hash IS NOT DISTINCT FROM OLD.head_hash AND e.decision = NEW.state)
  THEN RAISE EXCEPTION 'OCI checkpoint updates require the appended event'; END IF;
  RETURN NEW;
END
$fn$;
CREATE TRIGGER oci_subject_checkpoint_guard BEFORE UPDATE ON oci_ce_candidate.subjects
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.subject_checkpoint_guard();

CREATE FUNCTION oci_ce_candidate.advance_checkpoint() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
BEGIN
  UPDATE oci_ce_candidate.subjects SET event_count = NEW.sequence, head_hash = NEW.event_hash, state = NEW.decision
    WHERE organization_id = NEW.organization_id AND id = NEW.subject_id
      AND event_count = NEW.sequence - 1 AND head_hash IS NOT DISTINCT FROM NEW.previous_hash;
  IF NOT FOUND THEN RAISE EXCEPTION 'OCI checkpoint compare-and-swap failed'; END IF;
  RETURN NULL;
END
$fn$;
CREATE TRIGGER oci_advance_checkpoint AFTER INSERT ON oci_ce_candidate.events
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.advance_checkpoint();

CREATE FUNCTION oci_ce_candidate.reject_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $fn$
BEGIN
  RAISE EXCEPTION 'OCI immutable history: % forbidden on %', TG_OP, TG_TABLE_NAME USING ERRCODE = '42501';
END
$fn$;

CREATE TRIGGER oci_subject_no_delete BEFORE DELETE ON oci_ce_candidate.subjects
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_subject_no_truncate BEFORE TRUNCATE ON oci_ce_candidate.subjects
FOR EACH STATEMENT EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_ceremony_immutable BEFORE UPDATE OR DELETE ON oci_ce_candidate.ceremonies
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_ceremony_no_truncate BEFORE TRUNCATE ON oci_ce_candidate.ceremonies
FOR EACH STATEMENT EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_event_immutable BEFORE UPDATE OR DELETE ON oci_ce_candidate.events
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_event_no_truncate BEFORE TRUNCATE ON oci_ce_candidate.events
FOR EACH STATEMENT EXECUTE FUNCTION oci_ce_candidate.reject_mutation();

ALTER TABLE oci_ce_candidate.subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.subjects FORCE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.ceremonies ENABLE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.ceremonies FORCE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA oci_ce_candidate FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA oci_ce_candidate FROM PUBLIC;
-- No policy or grants. Only disposable owner/superuser fixture execution.
),
  recorded_at timestamptz NOT NULL,
  FOREIGN KEY (organization_id, subject_id) REFERENCES oci_ce_candidate.subjects(organization_id,id)
);
CREATE INDEX oci_recourse_subject_idx ON oci_ce_candidate.recourse_holds(organization_id, subject_id);

CREATE FUNCTION oci_ce_candidate.recourse_hold_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
DECLARE root oci_ce_candidate.subjects%ROWTYPE;
BEGIN
  SELECT * INTO STRICT root FROM oci_ce_candidate.subjects
    WHERE organization_id = NEW.organization_id AND id = NEW.subject_id FOR UPDATE;
  -- A hold is protective, not processing permission: consent withdrawal must
  -- not prevent intake of a legitimate dispute. No evidence text is copied.
  PERFORM oci_ce_candidate.assert_scope(root.organization_id, root.workbook_id, root.assessment_id);
  IF root.event_count = 0 OR root.head_hash IS DISTINCT FROM NEW.contested_head
    OR root.state NOT IN ('adopted','disputed') THEN
    RAISE EXCEPTION 'OCI recourse target not current';
  END IF;
  PERFORM 1 FROM public.ue_authority_reviews r WHERE r.id = NEW.review_id
    AND r.organization_id = root.organization_id
    AND r.review_type IN ('complaint','appeal','reconsideration') AND r.status = 'open'
    AND r.created_at <= clock_timestamp() FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'OCI review not established'; END IF;
  NEW.recorded_at := clock_timestamp();
  RETURN NEW;
END
$fn$;
CREATE TRIGGER oci_recourse_hold_insert BEFORE INSERT ON oci_ce_candidate.recourse_holds
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.recourse_hold_insert();
CREATE TRIGGER oci_recourse_hold_immutable BEFORE UPDATE OR DELETE ON oci_ce_candidate.recourse_holds
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_recourse_hold_no_truncate BEFORE TRUNCATE ON oci_ce_candidate.recourse_holds
FOR EACH STATEMENT EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
ALTER TABLE oci_ce_candidate.recourse_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.recourse_holds FORCE ROW LEVEL SECURITY;

-- Inert, non-authorizing posture. Same subject lock as journal append and
-- recourse intake. No path returns an allow. A closed review is not a release;
-- a separate exact, governed resolution contract is required before release.
CREATE FUNCTION oci_ce_candidate.disclosure_posture(org uuid, subject uuid) RETURNS text
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
DECLARE
  root oci_ce_candidate.subjects%ROWTYPE;
  current_grant text;
  event_grant text;
BEGIN
  SELECT * INTO root FROM oci_ce_candidate.subjects s
    WHERE s.organization_id = org AND s.id = subject FOR SHARE;
  IF NOT FOUND THEN RETURN 'authority_unestablished'; END IF;
  IF EXISTS (SELECT 1 FROM oci_ce_candidate.recourse_holds h
    WHERE h.organization_id = org AND h.subject_id = subject)
  THEN RETURN 'recourse_held'; END IF;
  current_grant := oci_ce_candidate.current_consent_hash(root.organization_id, root.workbook_id);
  IF current_grant IS NULL THEN RETURN 'consent_unestablished'; END IF;
  IF root.state <> 'adopted' THEN RETURN 'not_adopted'; END IF;
  SELECT e.consent_hash INTO event_grant FROM oci_ce_candidate.events e
    WHERE e.organization_id = root.organization_id AND e.subject_id = root.id
      AND e.sequence = root.event_count AND e.event_hash = root.head_hash;
  IF current_grant IS DISTINCT FROM event_grant THEN RETURN 'consent_unestablished'; END IF;
  -- The exact assessment association, applicable mandate, evidence custody,
  -- audience permission and canonical audit are not established in this fixture.
  RETURN 'authority_unestablished';
END
$fn$;

REVOKE ALL ON ALL TABLES IN SCHEMA oci_ce_candidate FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA oci_ce_candidate FROM PUBLIC;
-- No policy or grants. Only disposable owner/superuser fixture execution.

  THEN RETURN NULL; END IF;
  BEGIN
    granted_at := stamp::timestamptz;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN NULL;
  END;
  IF oci_ce_candidate.utc_text(granted_at) <> stamp OR granted_at > clock_timestamp() THEN RETURN NULL; END IF;
  SELECT jsonb_agg(p ORDER BY p COLLATE "C") INTO ordered_purposes
    FROM jsonb_array_elements_text(c->'purposes') AS items(p);
  RETURN oci_ce_candidate.digest(jsonb_build_array('oci.workbook-consent.v1',
    org::text, wb::text, c->>'noticeVersion', ordered_purposes, true, stamp, NULL));
END
$fn$;

CREATE FUNCTION oci_ce_candidate.subject_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
BEGIN
  PERFORM oci_ce_candidate.assert_scope(NEW.organization_id, NEW.workbook_id, NEW.assessment_id);
  IF NEW.event_count <> 0 OR NEW.head_hash IS NOT NULL OR NEW.state <> 'draft' THEN
    RAISE EXCEPTION 'OCI initial checkpoint must be empty';
  END IF;
  NEW.created_at := clock_timestamp();
  NEW.subject_hash := oci_ce_candidate.digest(jsonb_build_array('1.0.0','subject',
    NEW.organization_id::text, NEW.assessment_id::text, NEW.candidate_hash, NEW.evidence_hash));
  RETURN NEW;
END
$fn$;
CREATE TRIGGER oci_subject_insert BEFORE INSERT ON oci_ce_candidate.subjects
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.subject_insert();

CREATE FUNCTION oci_ce_candidate.transition_allowed(previous text, next_state text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog
AS $fn$
  SELECT CASE previous
    WHEN 'draft' THEN next_state IN ('adopted','declined','deferred','withdrawn')
    WHEN 'deferred' THEN next_state IN ('adopted','declined','withdrawn')
    WHEN 'adopted' THEN next_state IN ('disputed','withdrawn','superseded')
    WHEN 'disputed' THEN next_state IN ('adopted','declined','withdrawn','superseded')
    ELSE false END
$fn$;

CREATE FUNCTION oci_ce_candidate.ceremony_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
DECLARE root oci_ce_candidate.subjects%ROWTYPE;
BEGIN
  SELECT * INTO STRICT root FROM oci_ce_candidate.subjects
    WHERE organization_id = NEW.organization_id AND id = NEW.subject_id FOR UPDATE;
  PERFORM oci_ce_candidate.assert_scope(root.organization_id, root.workbook_id, root.assessment_id);
  IF NEW.expected_count <> root.event_count OR NEW.expected_head IS DISTINCT FROM root.head_hash
      OR NOT oci_ce_candidate.transition_allowed(root.state, NEW.decision) THEN
    RAISE EXCEPTION 'OCI stale or invalid proposed transition';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ue_authority_approval_requests WHERE id = NEW.approval_request_id) THEN
    RAISE EXCEPTION 'OCI proposal must precede its approval request';
  END IF;
  IF NEW.decision = 'superseded' AND (
    NEW.replacement_candidate_hash = root.candidate_hash OR NOT EXISTS (
      SELECT 1 FROM oci_ce_candidate.subjects s WHERE s.organization_id = root.organization_id
        AND s.workbook_id = root.workbook_id AND s.assessment_id = root.assessment_id
        AND s.candidate_hash = NEW.replacement_candidate_hash
    )
  ) THEN RAISE EXCEPTION 'OCI replacement not registered in the same scope'; END IF;
  -- The real kernel's request created_at defaults to now(), i.e. transaction_timestamp().
  -- This pin is the transaction clock; the prior-absence and deferred open-request
  -- checks enforce the creation order inside that transaction.
  NEW.proposed_at := date_trunc('milliseconds', transaction_timestamp());
  IF root.event_count > 0 AND NOT EXISTS (
    SELECT 1 FROM oci_ce_candidate.events e WHERE e.organization_id = root.organization_id
      AND e.subject_id = root.id AND e.sequence = root.event_count
      AND e.event_hash = root.head_hash AND e.recorded_at <= oci_ce_candidate.utc_text(NEW.proposed_at)
  ) THEN RAISE EXCEPTION 'OCI proposal clock or historical checkpoint invalid'; END IF;
  NEW.proposal_hash := oci_ce_candidate.digest(jsonb_build_array(
    '1.0.0','oci.institutional-decision-ceremony','1.0.0', NEW.id::text, root.workbook_id::text,
    root.subject_hash, NEW.approval_request_id::text, NEW.instrument_hash, NEW.consent_hash,
    NEW.expected_count, NEW.expected_head, oci_ce_candidate.utc_text(NEW.proposed_at),
    jsonb_build_array(root.subject_hash, NEW.expected_count + 1, NEW.expected_head, NEW.decision,
      NEW.approval_request_id::text, NEW.consent_hash, NEW.id::text, NEW.rationale_hash,
      NEW.instrument_hash, NEW.replacement_candidate_hash)
  ));
  RETURN NEW;
END
$fn$;
CREATE TRIGGER oci_ceremony_insert BEFORE INSERT ON oci_ce_candidate.ceremonies
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.ceremony_insert();

CREATE FUNCTION oci_ce_candidate.ceremony_request_at_commit() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
BEGIN
  -- A same-transaction FK allows pinning the immutable proposal before the
  -- existing kernel creates the approval request. It must still be open.
  PERFORM 1 FROM public.ue_authority_approval_requests r
    WHERE r.id = NEW.approval_request_id AND r.organization_id = NEW.organization_id
      AND r.subject_type = 'oci_decision_subject' AND r.subject_id = NEW.id
      AND r.created_at = transaction_timestamp()
      AND date_trunc('milliseconds', r.created_at) = NEW.proposed_at
      AND r.status = 'open' AND r.decided_at IS NULL
      AND r.risk_class IN ('high','critical') AND r.required_approvals >= 2;
  IF NOT FOUND THEN RAISE EXCEPTION 'OCI approval request not bound to proposal'; END IF;
  RETURN NULL;
END
$fn$;
CREATE CONSTRAINT TRIGGER oci_ceremony_request_at_commit
AFTER INSERT ON oci_ce_candidate.ceremonies DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.ceremony_request_at_commit();

CREATE FUNCTION oci_ce_candidate.event_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
DECLARE
  proposal oci_ce_candidate.ceremonies%ROWTYPE;
  root oci_ce_candidate.subjects%ROWTYPE;
  recorded timestamptz;
BEGIN
  SELECT * INTO STRICT proposal FROM oci_ce_candidate.ceremonies WHERE id = NEW.ceremony_id;
  SELECT * INTO STRICT root FROM oci_ce_candidate.subjects
    WHERE organization_id = proposal.organization_id AND id = proposal.subject_id FOR UPDATE;
  PERFORM oci_ce_candidate.assert_scope(root.organization_id, root.workbook_id, root.assessment_id);
  IF root.event_count <> proposal.expected_count OR root.head_hash IS DISTINCT FROM proposal.expected_head
      OR NOT oci_ce_candidate.transition_allowed(root.state, proposal.decision) THEN
    RAISE EXCEPTION 'OCI checkpoint changed or transition forbidden';
  END IF;
  recorded := clock_timestamp();
  -- Structural historical satisfaction ONLY. Does not replace actual kernel
  -- vote/mandate inspection, live consent, or institutional command authority.
  PERFORM 1 FROM public.ue_authority_approval_requests r
    WHERE r.id = proposal.approval_request_id AND r.organization_id = root.organization_id
      AND r.subject_type = 'oci_decision_subject' AND r.subject_id = proposal.id
      AND r.status = 'satisfied' AND r.risk_class IN ('high','critical') AND r.required_approvals >= 2
      AND date_trunc('milliseconds', r.created_at) = proposal.proposed_at
      AND r.decided_at >= r.created_at AND r.decided_at <= recorded;
  IF NOT FOUND THEN RAISE EXCEPTION 'OCI recorded approval not established'; END IF;
  -- Check actual ordering at full database precision above, then encode the
  -- existing TypeScript protocol's millisecond precision. Never invent a future instant.
  IF root.event_count > 0 AND NOT EXISTS (
    SELECT 1 FROM oci_ce_candidate.events e
    WHERE e.organization_id = root.organization_id AND e.subject_id = root.id
      AND e.sequence = root.event_count AND e.event_hash = root.head_hash
      AND e.recorded_at <= oci_ce_candidate.utc_text(recorded)
  ) THEN RAISE EXCEPTION 'OCI recording clock or historical checkpoint invalid'; END IF;

  NEW.organization_id := root.organization_id;
  NEW.subject_id := root.id;
  NEW.sequence := root.event_count + 1;
  NEW.previous_hash := root.head_hash;
  NEW.decision := proposal.decision;
  NEW.recorded_at := oci_ce_candidate.utc_text(recorded);
  NEW.approval_request_id := proposal.approval_request_id;
  NEW.consent_hash := proposal.consent_hash;
  NEW.instrument_hash := proposal.instrument_hash;
  NEW.rationale_hash := proposal.rationale_hash;
  NEW.replacement_candidate_hash := proposal.replacement_candidate_hash;
  NEW.event_hash := oci_ce_candidate.digest(jsonb_build_array('1.0.0','event',root.subject_hash,
    NEW.sequence, NEW.previous_hash, NEW.decision, NEW.recorded_at, NEW.approval_request_id::text,
    NEW.consent_hash, NEW.ceremony_id::text, NEW.rationale_hash, NEW.instrument_hash, NEW.replacement_candidate_hash));
  RETURN NEW;
END
$fn$;
CREATE TRIGGER oci_event_insert BEFORE INSERT ON oci_ce_candidate.events
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.event_insert();

CREATE FUNCTION oci_ce_candidate.subject_checkpoint_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
BEGIN
  IF pg_trigger_depth() < 2 OR NEW.event_count <> OLD.event_count + 1
    OR (to_jsonb(NEW) - ARRAY['event_count','head_hash','state']) IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['event_count','head_hash','state'])
    OR NOT EXISTS (SELECT 1 FROM oci_ce_candidate.events e
      WHERE e.organization_id = OLD.organization_id AND e.subject_id = OLD.id
        AND e.sequence = NEW.event_count AND e.event_hash = NEW.head_hash
        AND e.previous_hash IS NOT DISTINCT FROM OLD.head_hash AND e.decision = NEW.state)
  THEN RAISE EXCEPTION 'OCI checkpoint updates require the appended event'; END IF;
  RETURN NEW;
END
$fn$;
CREATE TRIGGER oci_subject_checkpoint_guard BEFORE UPDATE ON oci_ce_candidate.subjects
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.subject_checkpoint_guard();

CREATE FUNCTION oci_ce_candidate.advance_checkpoint() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
BEGIN
  UPDATE oci_ce_candidate.subjects SET event_count = NEW.sequence, head_hash = NEW.event_hash, state = NEW.decision
    WHERE organization_id = NEW.organization_id AND id = NEW.subject_id
      AND event_count = NEW.sequence - 1 AND head_hash IS NOT DISTINCT FROM NEW.previous_hash;
  IF NOT FOUND THEN RAISE EXCEPTION 'OCI checkpoint compare-and-swap failed'; END IF;
  RETURN NULL;
END
$fn$;
CREATE TRIGGER oci_advance_checkpoint AFTER INSERT ON oci_ce_candidate.events
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.advance_checkpoint();

CREATE FUNCTION oci_ce_candidate.reject_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $fn$
BEGIN
  RAISE EXCEPTION 'OCI immutable history: % forbidden on %', TG_OP, TG_TABLE_NAME USING ERRCODE = '42501';
END
$fn$;

CREATE TRIGGER oci_subject_no_delete BEFORE DELETE ON oci_ce_candidate.subjects
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_subject_no_truncate BEFORE TRUNCATE ON oci_ce_candidate.subjects
FOR EACH STATEMENT EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_ceremony_immutable BEFORE UPDATE OR DELETE ON oci_ce_candidate.ceremonies
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_ceremony_no_truncate BEFORE TRUNCATE ON oci_ce_candidate.ceremonies
FOR EACH STATEMENT EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_event_immutable BEFORE UPDATE OR DELETE ON oci_ce_candidate.events
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_event_no_truncate BEFORE TRUNCATE ON oci_ce_candidate.events
FOR EACH STATEMENT EXECUTE FUNCTION oci_ce_candidate.reject_mutation();

ALTER TABLE oci_ce_candidate.subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.subjects FORCE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.ceremonies ENABLE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.ceremonies FORCE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA oci_ce_candidate FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA oci_ce_candidate FROM PUBLIC;
-- No policy or grants. Only disposable owner/superuser fixture execution.
