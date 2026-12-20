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

-- An immutable metadata manifest, not a copy of evidence content or a claim
-- of authorization. No retention FK to source documents: an authorized source
-- deletion makes the evidence unavailable without rewriting the historical pin.
CREATE TABLE oci_ce_candidate.evidence_bundles (
  organization_id uuid NOT NULL,
  workbook_id uuid NOT NULL REFERENCES public.workbooks(id),
  assessment_id uuid NOT NULL REFERENCES public.icra_assessments(id),
  candidate_hash text NOT NULL CHECK (candidate_hash ~ '^[0-9a-f]{64}$'),
  manifest jsonb NOT NULL,
  bundle_hash text NOT NULL CHECK (bundle_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL,
  PRIMARY KEY (organization_id,workbook_id,assessment_id,candidate_hash,bundle_hash)
);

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
  FOREIGN KEY (organization_id,workbook_id,assessment_id,candidate_hash,evidence_hash)
    REFERENCES oci_ce_candidate.evidence_bundles(organization_id,workbook_id,assessment_id,candidate_hash,bundle_hash),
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

-- Current workbook grant: a necessary processing condition, not adoption authority.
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
  IF stamp !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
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

-- Strict, deliberately narrow fixture policy: current versioned, unlinked,
-- non-sensitive public_internal documents only. A document metadata row is
-- not proof of actual content, independent review, evidence-use authority or
-- absence of sensitive information. Production must resolve those separately.
-- Parent FOR UPDATE also conflicts with FK KEY SHARE on new version/link rows
-- in this fixture; native lock ordering/visibility needs separate proof.
CREATE FUNCTION oci_ce_candidate.manifest_current(org uuid, manifest jsonb) RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
DECLARE
  item jsonb;
  doc uuid;
  last_doc text := '';
  doc_text text;
  version_number integer;
  current_number integer;
  current_hash text;
BEGIN
  IF jsonb_typeof(manifest) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(manifest) NOT BETWEEN 1 AND 100 THEN RETURN false; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(manifest) LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
    IF jsonb_array_length(item) <> 3 OR jsonb_typeof(item->0) IS DISTINCT FROM 'string'
      OR jsonb_typeof(item->1) IS DISTINCT FROM 'number'
      OR jsonb_typeof(item->2) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
    doc_text := item->>0;
    IF doc_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      OR doc_text COLLATE "C" <= last_doc COLLATE "C"
      OR (item->>1) !~ '^[1-9][0-9]{0,8}$'
      OR (item->>2) !~ '^[0-9a-f]{64}$'
    THEN RETURN false; END IF;
    last_doc := doc_text;
    doc := doc_text::uuid;
    version_number := (item->>1)::integer;
    PERFORM 1 FROM public.documents d WHERE d.id = doc AND d.organization_id = org
      AND d.status = 'active' AND d.deleted_at IS NULL AND d.privacy_label = 'public_internal'
      AND d.contains_pii IS FALSE AND d.contains_medical_sensitive IS FALSE
      AND d.contains_legal_privilege IS FALSE AND d.member_pii IS FALSE
      AND d.medical_sensitive IS FALSE AND d.disciplinary_sensitive IS FALSE
      AND d.is_confidential IS FALSE FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF EXISTS (SELECT 1 FROM public.document_links l WHERE l.document_id = doc)
       OR EXISTS (SELECT 1 FROM public.case_documents l WHERE l.document_id = doc)
    THEN RETURN false; END IF;
    -- Do not filter out a contradictory foreign version before deciding what
    -- is latest. A visible cross-organization version is itself a refusal.
    IF EXISTS (SELECT 1 FROM public.document_versions v WHERE v.document_id = doc AND v.organization_id <> org)
    THEN RETURN false; END IF;
    SELECT v.version_no,v.content_hash INTO current_number,current_hash
      FROM public.document_versions v WHERE v.document_id = doc AND v.organization_id = org
      ORDER BY v.version_no DESC LIMIT 1 FOR SHARE;
    IF NOT FOUND OR current_number IS DISTINCT FROM version_number
       OR current_hash IS DISTINCT FROM (item->>2)
    THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END
$fn$;

CREATE FUNCTION oci_ce_candidate.evidence_bundle_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
BEGIN
  PERFORM oci_ce_candidate.assert_scope(NEW.organization_id,NEW.workbook_id,NEW.assessment_id);
  IF NOT oci_ce_candidate.manifest_current(NEW.organization_id,NEW.manifest) THEN
    RAISE EXCEPTION 'OCI evidence manifest unavailable or inadmissible';
  END IF;
  NEW.bundle_hash := oci_ce_candidate.digest(jsonb_build_array('1.0.0','oci.evidence-bundle',
    NEW.organization_id::text,NEW.workbook_id::text,NEW.assessment_id::text,NEW.candidate_hash,NEW.manifest));
  NEW.created_at := clock_timestamp();
  RETURN NEW;
END
$fn$;
CREATE TRIGGER oci_evidence_bundle_insert BEFORE INSERT ON oci_ce_candidate.evidence_bundles
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.evidence_bundle_insert();

CREATE FUNCTION oci_ce_candidate.evidence_current(root oci_ce_candidate.subjects) RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
DECLARE pinned oci_ce_candidate.evidence_bundles%ROWTYPE;
BEGIN
  SELECT * INTO pinned FROM oci_ce_candidate.evidence_bundles b
    WHERE b.organization_id = root.organization_id AND b.workbook_id = root.workbook_id
      AND b.assessment_id = root.assessment_id AND b.candidate_hash = root.candidate_hash
      AND b.bundle_hash = root.evidence_hash FOR SHARE;
  IF NOT FOUND OR pinned.bundle_hash IS DISTINCT FROM oci_ce_candidate.digest(jsonb_build_array(
      '1.0.0','oci.evidence-bundle',root.organization_id::text,root.workbook_id::text,
      root.assessment_id::text,root.candidate_hash,pinned.manifest))
  THEN RETURN false; END IF;
  RETURN oci_ce_candidate.manifest_current(root.organization_id,pinned.manifest);
END
$fn$;

-- A governing instrument is a source pin to existing document/version and
-- canonical issuance-rule records. The fixture does not create or activate
-- institutional authority or establish legal competence of its source.
CREATE TABLE oci_ce_candidate.governing_instruments (
  organization_id uuid NOT NULL,
  workbook_id uuid NOT NULL REFERENCES public.workbooks(id),
  assessment_id uuid NOT NULL REFERENCES public.icra_assessments(id),
  document_id uuid NOT NULL,
  document_version integer NOT NULL CHECK(document_version BETWEEN 1 AND 999999999),
  content_hash text NOT NULL CHECK(content_hash ~ '^[0-9a-f]{64}$'),
  rule_id uuid NOT NULL,
  rule_version integer NOT NULL CHECK(rule_version > 0),
  rule_snapshot_hash text NOT NULL CHECK(rule_snapshot_hash ~ '^[0-9a-f]{64}$'),
  instrument_hash text NOT NULL CHECK(instrument_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL,
  PRIMARY KEY (organization_id,workbook_id,assessment_id,instrument_hash)
);

CREATE FUNCTION oci_ce_candidate.issuance_rule_snapshot(org uuid, rule uuid, version_number integer, content_digest text)
RETURNS text LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
DECLARE r public.ue_authority_issuance_rules%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.ue_authority_issuance_rules
    WHERE id=rule AND organization_id=org AND version=version_number FOR SHARE;
  IF NOT FOUND OR r.status <> 'active' OR r.retired_at IS NOT NULL
    OR r.domain <> 'executive_office' OR r.operation <> 'issue'
    OR r.activated_at IS NULL OR r.activated_at > clock_timestamp()
    OR r.source_instrument IS DISTINCT FROM ('sha256:'||content_digest)
    OR r.required_independent_approvals < 2 OR r.requires_acceptance IS NOT TRUE
    OR r.max_term_days IS NULL OR r.max_term_days <= 0
    OR r.issuer_mandate_kind IS DISTINCT FROM 'executive_office'
    OR r.issuer_mandate_power IS DISTINCT FROM 'oci:issue'
    OR cardinality(r.allowed_powers) <> 4
    OR NOT (r.allowed_powers @> ARRAY['oci:open','oci:vote','oci:record','oci:resolve_recourse']::text[])
    OR r.drafted_by IS NULL OR length(r.drafted_by) NOT BETWEEN 1 AND 255
    OR r.drafted_by <> btrim(r.drafted_by) OR r.drafted_by ~ '[[:cntrl:]]'
    OR cardinality(r.approved_by) < 2
    OR r.drafted_by = ANY(r.approved_by)
    OR EXISTS (SELECT 1 FROM unnest(r.approved_by) p WHERE p IS NULL OR length(p) NOT BETWEEN 1 AND 255
        OR p <> btrim(p) OR p ~ '[[:cntrl:]]')
    OR cardinality(r.approved_by) <> (SELECT count(DISTINCT p) FROM unnest(r.approved_by) p)
  THEN RETURN NULL; END IF;
  -- Store a digest of the complete selected rule row, not merely the
  -- identifier. JSONB canonical key order is sufficient for this SQL-only
  -- internal snapshot; no cross-language hash claim is made here.
  RETURN encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex');
END
$fn$;

CREATE FUNCTION oci_ce_candidate.governing_instrument_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
BEGIN
  PERFORM oci_ce_candidate.assert_scope(NEW.organization_id,NEW.workbook_id,NEW.assessment_id);
  IF NOT oci_ce_candidate.manifest_current(NEW.organization_id,
    jsonb_build_array(jsonb_build_array(NEW.document_id::text,NEW.document_version,NEW.content_hash)))
  THEN RAISE EXCEPTION 'OCI governing instrument document not current'; END IF;
  NEW.rule_snapshot_hash := oci_ce_candidate.issuance_rule_snapshot(
    NEW.organization_id,NEW.rule_id,NEW.rule_version,NEW.content_hash);
  IF NEW.rule_snapshot_hash IS NULL THEN RAISE EXCEPTION 'OCI issuance rule not established'; END IF;
  NEW.instrument_hash := oci_ce_candidate.digest(jsonb_build_array(
    '1.0.0','oci.governing-instrument',NEW.organization_id::text,NEW.workbook_id::text,
    NEW.assessment_id::text,NEW.document_id::text,NEW.document_version,NEW.content_hash,
    NEW.rule_id::text,NEW.rule_version));
  NEW.created_at := clock_timestamp();
  RETURN NEW;
END
$fn$;
CREATE TRIGGER oci_governing_instrument_insert BEFORE INSERT ON oci_ce_candidate.governing_instruments
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.governing_instrument_insert();

CREATE FUNCTION oci_ce_candidate.instrument_current(org uuid, wb uuid, assessment uuid, digest text)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
DECLARE pin oci_ce_candidate.governing_instruments%ROWTYPE;
BEGIN
  SELECT * INTO pin FROM oci_ce_candidate.governing_instruments p
    WHERE p.organization_id=org AND p.workbook_id=wb AND p.assessment_id=assessment
      AND p.instrument_hash=digest FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT oci_ce_candidate.manifest_current(org,
    jsonb_build_array(jsonb_build_array(pin.document_id::text,pin.document_version,pin.content_hash)))
  THEN RETURN false; END IF;
  RETURN oci_ce_candidate.issuance_rule_snapshot(org,pin.rule_id,pin.rule_version,pin.content_hash)
    IS NOT DISTINCT FROM pin.rule_snapshot_hash;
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
  IF oci_ce_candidate.current_consent_hash(root.organization_id, root.workbook_id) IS DISTINCT FROM NEW.consent_hash
  THEN RAISE EXCEPTION 'OCI proposal consent not current'; END IF;
  -- Stale evidence must not prevent a protective dispute or withdrawal.
  IF NEW.decision = 'adopted' AND NOT oci_ce_candidate.evidence_current(root) THEN
    RAISE EXCEPTION 'OCI proposal evidence not current';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM oci_ce_candidate.governing_instruments p
    WHERE p.organization_id=root.organization_id AND p.workbook_id=root.workbook_id
      AND p.assessment_id=root.assessment_id AND p.instrument_hash=NEW.instrument_hash)
  THEN RAISE EXCEPTION 'OCI governing instrument pin missing'; END IF;
  -- A stale governing source cannot support adoption. Do not use that
  -- condition to remove the protective dispute or withdrawal pathway.
  IF NEW.decision='adopted' AND NOT oci_ce_candidate.instrument_current(
    root.organization_id,root.workbook_id,root.assessment_id,NEW.instrument_hash)
  THEN RAISE EXCEPTION 'OCI proposal instrument not current'; END IF;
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
  IF proposal.decision = 'adopted' AND NOT oci_ce_candidate.evidence_current(root) THEN
    RAISE EXCEPTION 'OCI recording evidence not current';
  END IF;
  IF proposal.decision='adopted' AND NOT oci_ce_candidate.instrument_current(
    root.organization_id,root.workbook_id,root.assessment_id,proposal.instrument_hash)
  THEN RAISE EXCEPTION 'OCI recording instrument not current'; END IF;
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
-- Protective holds are immutable; closing a review does not release them.
CREATE TABLE oci_ce_candidate.recourse_holds (
  review_id uuid PRIMARY KEY REFERENCES public.ue_authority_reviews(id),
  organization_id uuid NOT NULL,
  subject_id uuid NOT NULL,
  contested_head text NOT NULL CHECK (contested_head ~ '^[0-9a-f]{64}$'),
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

-- A resolution is a separate immutable proposal. The journal records the
-- reconsideration itself; this ceremony authorizes the proposed removal of
-- exactly one protective hold. Neither fixture artifact is publication authority.
CREATE TABLE oci_ce_candidate.recourse_resolutions (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  subject_id uuid NOT NULL,
  review_id uuid NOT NULL REFERENCES oci_ce_candidate.recourse_holds(review_id),
  contested_head text NOT NULL CHECK (contested_head ~ '^[0-9a-f]{64}$'),
  resolution_head text NOT NULL CHECK (resolution_head ~ '^[0-9a-f]{64}$'),
  approval_request_id uuid NOT NULL UNIQUE REFERENCES public.ue_authority_approval_requests(id) DEFERRABLE INITIALLY DEFERRED,
  rationale_hash text NOT NULL CHECK (rationale_hash ~ '^[0-9a-f]{64}$'),
  consent_hash text NOT NULL CHECK (consent_hash ~ '^[0-9a-f]{64}$'),
  proposed_at timestamptz NOT NULL,
  proposal_hash text NOT NULL UNIQUE CHECK (proposal_hash ~ '^[0-9a-f]{64}$'),
  CHECK (id <> approval_request_id AND contested_head <> resolution_head),
  FOREIGN KEY (organization_id, subject_id) REFERENCES oci_ce_candidate.subjects(organization_id,id),
  UNIQUE (organization_id, subject_id, review_id, id)
);

CREATE TABLE oci_ce_candidate.recourse_releases (
  resolution_id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  subject_id uuid NOT NULL,
  review_id uuid NOT NULL UNIQUE REFERENCES oci_ce_candidate.recourse_holds(review_id),
  recorded_at text NOT NULL,
  release_hash text NOT NULL UNIQUE CHECK (release_hash ~ '^[0-9a-f]{64}$'),
  FOREIGN KEY (organization_id, subject_id, review_id, resolution_id)
    REFERENCES oci_ce_candidate.recourse_resolutions(organization_id,subject_id,review_id,id)
);

-- Caller holds the subject row lock. A hold can only be released against a
-- current adopted head after a later dispute and reconsideration. Terminal
-- subjects need no reopening; retain their protective holds.
CREATE FUNCTION oci_ce_candidate.assert_resolution_scope(
  root oci_ce_candidate.subjects, target_review uuid, contested text, resolved text, grant_hash text
) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
DECLARE
  original_hold oci_ce_candidate.recourse_holds%ROWTYPE;
  contested_sequence integer;
BEGIN
  PERFORM oci_ce_candidate.assert_scope(root.organization_id, root.workbook_id, root.assessment_id);
  IF root.state <> 'adopted' OR root.head_hash IS DISTINCT FROM resolved OR contested = resolved THEN
    RAISE EXCEPTION 'OCI resolution requires current reconsidered adoption';
  END IF;
  SELECT * INTO STRICT original_hold FROM oci_ce_candidate.recourse_holds h
    WHERE h.organization_id = root.organization_id AND h.subject_id = root.id
      AND h.review_id = target_review AND h.contested_head = contested;
  IF EXISTS (SELECT 1 FROM oci_ce_candidate.recourse_releases x WHERE x.review_id = target_review) THEN
    RAISE EXCEPTION 'OCI hold already resolved';
  END IF;
  SELECT e.sequence INTO STRICT contested_sequence FROM oci_ce_candidate.events e
    WHERE e.organization_id = root.organization_id AND e.subject_id = root.id AND e.event_hash = contested;
  IF NOT EXISTS (
    SELECT 1 FROM oci_ce_candidate.events e
      WHERE e.organization_id = root.organization_id AND e.subject_id = root.id
        AND e.sequence > contested_sequence AND e.sequence < root.event_count
        AND e.decision = 'disputed'
        AND e.recorded_at >= oci_ce_candidate.utc_text(original_hold.recorded_at)
  ) OR NOT EXISTS (
    SELECT 1 FROM oci_ce_candidate.events e
      WHERE e.organization_id = root.organization_id AND e.subject_id = root.id
        AND e.sequence = root.event_count AND e.event_hash = resolved
        AND e.decision = 'adopted' AND e.consent_hash = grant_hash
  ) THEN RAISE EXCEPTION 'OCI no exact subsequent reconsideration'; END IF;
  IF NOT oci_ce_candidate.evidence_current(root) THEN
    RAISE EXCEPTION 'OCI resolution evidence not current';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM oci_ce_candidate.events e
    WHERE e.organization_id=root.organization_id AND e.subject_id=root.id
      AND e.sequence=root.event_count AND e.event_hash=resolved
      AND oci_ce_candidate.instrument_current(root.organization_id,root.workbook_id,
        root.assessment_id,e.instrument_hash))
  THEN RAISE EXCEPTION 'OCI resolution instrument not current'; END IF;
  IF oci_ce_candidate.current_consent_hash(root.organization_id,root.workbook_id) IS DISTINCT FROM grant_hash THEN
    RAISE EXCEPTION 'OCI resolution consent not current';
  END IF;
END
$fn$;

CREATE FUNCTION oci_ce_candidate.recourse_resolution_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
DECLARE root oci_ce_candidate.subjects%ROWTYPE;
BEGIN
  SELECT * INTO STRICT root FROM oci_ce_candidate.subjects s
    WHERE s.organization_id = NEW.organization_id AND s.id = NEW.subject_id FOR UPDATE;
  PERFORM oci_ce_candidate.assert_resolution_scope(root, NEW.review_id, NEW.contested_head,
    NEW.resolution_head, NEW.consent_hash);
  IF EXISTS (SELECT 1 FROM public.ue_authority_approval_requests WHERE id = NEW.approval_request_id) THEN
    RAISE EXCEPTION 'OCI resolution must precede its approval request';
  END IF;
  PERFORM 1 FROM public.ue_authority_reviews r WHERE r.id = NEW.review_id
    AND r.organization_id = NEW.organization_id
    AND r.review_type IN ('complaint','appeal','reconsideration') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'OCI scoped review missing'; END IF;
  NEW.proposed_at := date_trunc('milliseconds', transaction_timestamp());
  IF EXISTS (SELECT 1 FROM oci_ce_candidate.events e
    WHERE e.organization_id = root.organization_id AND e.subject_id = root.id
      AND e.sequence = root.event_count AND e.recorded_at > oci_ce_candidate.utc_text(NEW.proposed_at))
  THEN RAISE EXCEPTION 'OCI resolution clock precedes reconsideration'; END IF;
  NEW.proposal_hash := oci_ce_candidate.digest(jsonb_build_array(
    '1.0.0','oci.recourse-resolution',NEW.id::text,NEW.organization_id::text,root.subject_hash,
    NEW.review_id::text,NEW.contested_head,NEW.resolution_head,NEW.approval_request_id::text,
    NEW.rationale_hash,NEW.consent_hash,oci_ce_candidate.utc_text(NEW.proposed_at)));
  RETURN NEW;
END
$fn$;
CREATE TRIGGER oci_recourse_resolution_insert BEFORE INSERT ON oci_ce_candidate.recourse_resolutions
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.recourse_resolution_insert();

CREATE FUNCTION oci_ce_candidate.resolution_request_at_commit() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
BEGIN
  PERFORM 1 FROM public.ue_authority_approval_requests r
    WHERE r.id = NEW.approval_request_id AND r.organization_id = NEW.organization_id
      AND r.subject_type = 'oci_recourse_resolution' AND r.subject_id = NEW.id
      AND r.created_at = transaction_timestamp()
      AND date_trunc('milliseconds',r.created_at) = NEW.proposed_at
      AND r.status = 'open' AND r.decided_at IS NULL
      AND r.risk_class IN ('high','critical') AND r.required_approvals >= 2;
  IF NOT FOUND THEN RAISE EXCEPTION 'OCI resolution approval not bound'; END IF;
  RETURN NULL;
END
$fn$;
CREATE CONSTRAINT TRIGGER oci_resolution_request_at_commit
AFTER INSERT ON oci_ce_candidate.recourse_resolutions DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.resolution_request_at_commit();

CREATE FUNCTION oci_ce_candidate.recourse_release_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
DECLARE
  proposal oci_ce_candidate.recourse_resolutions%ROWTYPE;
  root oci_ce_candidate.subjects%ROWTYPE;
  recorded timestamptz;
BEGIN
  SELECT * INTO STRICT proposal FROM oci_ce_candidate.recourse_resolutions WHERE id = NEW.resolution_id;
  SELECT * INTO STRICT root FROM oci_ce_candidate.subjects s
    WHERE s.organization_id = proposal.organization_id AND s.id = proposal.subject_id FOR UPDATE;
  PERFORM oci_ce_candidate.assert_resolution_scope(root,proposal.review_id,proposal.contested_head,
    proposal.resolution_head,proposal.consent_hash);
  PERFORM 1 FROM public.ue_authority_reviews r WHERE r.id = proposal.review_id
    AND r.organization_id = proposal.organization_id AND r.status = 'closed'
    AND r.review_type IN ('complaint','appeal','reconsideration') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'OCI review remains open or unavailable'; END IF;
  recorded := clock_timestamp();
  -- Fixture historical approval state only. Actual voter authority, custody,
  -- institutional instrument and canonical audit remain separate gates.
  PERFORM 1 FROM public.ue_authority_approval_requests r
    WHERE r.id = proposal.approval_request_id AND r.organization_id = proposal.organization_id
      AND r.subject_type = 'oci_recourse_resolution' AND r.subject_id = proposal.id
      AND r.status = 'satisfied' AND r.risk_class IN ('high','critical') AND r.required_approvals >= 2
      AND date_trunc('milliseconds',r.created_at) = proposal.proposed_at
      AND r.decided_at >= r.created_at AND r.decided_at <= recorded FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'OCI resolution approval not established'; END IF;
  NEW.organization_id := proposal.organization_id;
  NEW.subject_id := proposal.subject_id;
  NEW.review_id := proposal.review_id;
  NEW.recorded_at := oci_ce_candidate.utc_text(recorded);
  NEW.release_hash := oci_ce_candidate.digest(jsonb_build_array(
    '1.0.0','oci.recourse-release',proposal.proposal_hash,NEW.recorded_at));
  RETURN NEW;
END
$fn$;
CREATE TRIGGER oci_recourse_release_insert BEFORE INSERT ON oci_ce_candidate.recourse_releases
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.recourse_release_insert();

CREATE TRIGGER oci_recourse_resolution_immutable BEFORE UPDATE OR DELETE ON oci_ce_candidate.recourse_resolutions
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_recourse_resolution_no_truncate BEFORE TRUNCATE ON oci_ce_candidate.recourse_resolutions
FOR EACH STATEMENT EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_recourse_release_immutable BEFORE UPDATE OR DELETE ON oci_ce_candidate.recourse_releases
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_recourse_release_no_truncate BEFORE TRUNCATE ON oci_ce_candidate.recourse_releases
FOR EACH STATEMENT EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
ALTER TABLE oci_ce_candidate.recourse_resolutions ENABLE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.recourse_resolutions FORCE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.recourse_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.recourse_releases FORCE ROW LEVEL SECURITY;

-- Non-authorizing inspection only; no posture returns allow.
CREATE FUNCTION oci_ce_candidate.disclosure_posture(org uuid, subject uuid) RETURNS text
LANGUAGE plpgsql SET search_path = pg_catalog, oci_ce_candidate
AS $fn$
DECLARE
  root oci_ce_candidate.subjects%ROWTYPE;
  current_grant text;
  event_grant text;
  event_instrument text;
BEGIN
  SELECT * INTO root FROM oci_ce_candidate.subjects s
    WHERE s.organization_id = org AND s.id = subject FOR SHARE;
  IF NOT FOUND THEN RETURN 'authority_unestablished'; END IF;
  IF EXISTS (SELECT 1 FROM oci_ce_candidate.recourse_holds h
    WHERE h.organization_id = org AND h.subject_id = subject
      AND NOT EXISTS (SELECT 1 FROM oci_ce_candidate.recourse_releases x
        WHERE x.organization_id = h.organization_id AND x.subject_id = h.subject_id AND x.review_id = h.review_id))
  THEN RETURN 'recourse_held'; END IF;
  current_grant := oci_ce_candidate.current_consent_hash(root.organization_id, root.workbook_id);
  IF current_grant IS NULL THEN RETURN 'consent_unestablished'; END IF;
  IF root.state <> 'adopted' THEN RETURN 'not_adopted'; END IF;
  SELECT e.consent_hash,e.instrument_hash INTO event_grant,event_instrument FROM oci_ce_candidate.events e
    WHERE e.organization_id = root.organization_id AND e.subject_id = root.id
      AND e.sequence = root.event_count AND e.event_hash = root.head_hash;
  IF current_grant IS DISTINCT FROM event_grant THEN RETURN 'consent_unestablished'; END IF;
  IF NOT oci_ce_candidate.evidence_current(root) THEN RETURN 'evidence_unestablished'; END IF;
  IF NOT oci_ce_candidate.instrument_current(root.organization_id,root.workbook_id,root.assessment_id,event_instrument)
  THEN RETURN 'instrument_unestablished'; END IF;
  RETURN 'authority_unestablished';
END
$fn$;

CREATE TRIGGER oci_evidence_bundle_immutable BEFORE UPDATE OR DELETE ON oci_ce_candidate.evidence_bundles
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_evidence_bundle_no_truncate BEFORE TRUNCATE ON oci_ce_candidate.evidence_bundles
FOR EACH STATEMENT EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
ALTER TABLE oci_ce_candidate.evidence_bundles ENABLE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.evidence_bundles FORCE ROW LEVEL SECURITY;

CREATE TRIGGER oci_governing_instrument_immutable BEFORE UPDATE OR DELETE ON oci_ce_candidate.governing_instruments
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_governing_instrument_no_truncate BEFORE TRUNCATE ON oci_ce_candidate.governing_instruments
FOR EACH STATEMENT EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
ALTER TABLE oci_ce_candidate.governing_instruments ENABLE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.governing_instruments FORCE ROW LEVEL SECURITY;

-- Isolated issuance provenance: pin the entire proposed grant before its
-- independent approval; inspect the canonical mandate/acceptance afterward.
-- This is a receipt, not a writer of authority or a production command.
CREATE TABLE oci_ce_candidate.mandate_issuance_proposals (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  workbook_id uuid NOT NULL,
  assessment_id uuid NOT NULL,
  instrument_hash text NOT NULL,
  mandate_id uuid NOT NULL UNIQUE,
  approval_request_id uuid NOT NULL UNIQUE REFERENCES public.ue_authority_approval_requests(id) DEFERRABLE INITIALLY DEFERRED,
  issuer_user_id text NOT NULL CHECK(length(issuer_user_id) BETWEEN 1 AND 255 AND issuer_user_id=btrim(issuer_user_id) AND issuer_user_id !~ '[[:cntrl:]]'),
  holder_user_id text NOT NULL CHECK(length(holder_user_id) BETWEEN 1 AND 255 AND holder_user_id=btrim(holder_user_id) AND holder_user_id !~ '[[:cntrl:]]'),
  ceremony_id uuid NOT NULL,
  powers text[] NOT NULL,
  effective_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  proposed_at timestamptz NOT NULL,
  required_approvals integer NOT NULL CHECK(required_approvals >= 2),
  proposal_hash text NOT NULL UNIQUE CHECK(proposal_hash ~ '^[0-9a-f]{64}$'),
  CHECK(issuer_user_id <> holder_user_id AND expires_at > effective_at),
  CHECK(id <> mandate_id AND id <> approval_request_id AND mandate_id <> approval_request_id
    AND ceremony_id <> id AND ceremony_id <> mandate_id AND ceremony_id <> approval_request_id),
  FOREIGN KEY(organization_id,workbook_id,assessment_id,instrument_hash)
    REFERENCES oci_ce_candidate.governing_instruments(organization_id,workbook_id,assessment_id,instrument_hash)
);

CREATE TABLE oci_ce_candidate.mandate_issuance_receipts (
  proposal_id uuid PRIMARY KEY REFERENCES oci_ce_candidate.mandate_issuance_proposals(id),
  mandate_id uuid NOT NULL UNIQUE,
  recorded_at timestamptz NOT NULL,
  receipt_hash text NOT NULL UNIQUE CHECK(receipt_hash ~ '^[0-9a-f]{64}$')
);

CREATE FUNCTION oci_ce_candidate.mandate_issuance_proposal_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,oci_ce_candidate
AS $fn$
DECLARE
  pin oci_ce_candidate.governing_instruments%ROWTYPE;
  rule public.ue_authority_issuance_rules%ROWTYPE;
BEGIN
  PERFORM oci_ce_candidate.assert_scope(NEW.organization_id,NEW.workbook_id,NEW.assessment_id);
  IF NOT oci_ce_candidate.instrument_current(NEW.organization_id,NEW.workbook_id,NEW.assessment_id,NEW.instrument_hash)
  THEN RAISE EXCEPTION 'OCI issuance instrument not current'; END IF;
  SELECT * INTO STRICT pin FROM oci_ce_candidate.governing_instruments p
    WHERE p.organization_id=NEW.organization_id AND p.workbook_id=NEW.workbook_id
      AND p.assessment_id=NEW.assessment_id AND p.instrument_hash=NEW.instrument_hash;
  SELECT * INTO STRICT rule FROM public.ue_authority_issuance_rules r
    WHERE r.id=pin.rule_id AND r.organization_id=NEW.organization_id AND r.version=pin.rule_version FOR SHARE;
  NEW.proposed_at := date_trunc('milliseconds',transaction_timestamp());
  IF NOT isfinite(NEW.effective_at) OR NOT isfinite(NEW.expires_at)
    OR NEW.effective_at < NEW.proposed_at OR NEW.expires_at <= NEW.effective_at
    OR NEW.expires_at > NEW.effective_at + rule.max_term_days * interval '1 day'
    OR date_trunc('milliseconds',NEW.effective_at) <> NEW.effective_at
    OR date_trunc('milliseconds',NEW.expires_at) <> NEW.expires_at
    OR NEW.issuer_user_id=NEW.holder_user_id
    OR cardinality(NEW.powers) NOT BETWEEN 1 AND 4
    OR array_ndims(NEW.powers) <> 1
    OR array_lower(NEW.powers,1) <> 1
    OR EXISTS(SELECT 1 FROM unnest(NEW.powers) p WHERE p IS NULL)
    OR NOT (NEW.powers <@ rule.allowed_powers)
    OR cardinality(NEW.powers) <> (SELECT count(DISTINCT p) FROM unnest(NEW.powers) p)
  THEN RAISE EXCEPTION 'OCI invalid exact issuance intent'; END IF;
  IF EXISTS(SELECT 1 FROM public.ue_authority_approval_requests WHERE id=NEW.approval_request_id)
    OR EXISTS(SELECT 1 FROM public.ue_authority_mandates WHERE id=NEW.mandate_id)
  THEN RAISE EXCEPTION 'OCI issuance proposal must precede approval and grant'; END IF;
  -- Normalize powers for exact set binding, not caller array order.
  SELECT array_agg(p ORDER BY p COLLATE "C") INTO NEW.powers FROM unnest(NEW.powers) p;
  NEW.required_approvals := rule.required_independent_approvals;
  -- JSONB encoding avoids the compact-tuple helper's ASCII/comma-space
  -- assumption for arbitrary canonical principal identifiers.
  NEW.proposal_hash := encode(sha256(convert_to(jsonb_build_array(
    '1.0.0','oci.mandate-issuance',NEW.id::text,NEW.organization_id::text,
    NEW.workbook_id::text,NEW.assessment_id::text,NEW.instrument_hash,pin.rule_snapshot_hash,
    NEW.mandate_id::text,NEW.approval_request_id::text,NEW.issuer_user_id,NEW.holder_user_id,
    NEW.ceremony_id::text,NEW.powers,oci_ce_candidate.utc_text(NEW.effective_at),
    oci_ce_candidate.utc_text(NEW.expires_at),oci_ce_candidate.utc_text(NEW.proposed_at),NEW.required_approvals
  )::text,'UTF8')),'hex');
  RETURN NEW;
END
$fn$;
CREATE TRIGGER oci_mandate_issuance_proposal_insert BEFORE INSERT ON oci_ce_candidate.mandate_issuance_proposals
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.mandate_issuance_proposal_insert();

CREATE FUNCTION oci_ce_candidate.mandate_issuance_request_at_commit() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,oci_ce_candidate
AS $fn$
BEGIN
  PERFORM 1 FROM public.ue_authority_approval_requests r
    WHERE r.id=NEW.approval_request_id AND r.organization_id=NEW.organization_id
      AND r.subject_type='oci_mandate_issuance' AND r.subject_id=NEW.id
      AND r.proposed_by=NEW.issuer_user_id AND r.subject_author_id=NEW.holder_user_id
      AND r.status='open' AND r.decided_at IS NULL AND r.risk_class IN ('high','critical')
      AND r.required_approvals=NEW.required_approvals
      AND r.created_at=transaction_timestamp()
      AND date_trunc('milliseconds',r.created_at)=NEW.proposed_at;
  IF NOT FOUND THEN RAISE EXCEPTION 'OCI issuance approval not bound to exact proposal'; END IF;
  RETURN NULL;
END
$fn$;
CREATE CONSTRAINT TRIGGER oci_mandate_issuance_request_at_commit
AFTER INSERT ON oci_ce_candidate.mandate_issuance_proposals DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.mandate_issuance_request_at_commit();

-- Shared receipt digest verification. At recording, future grants can be
-- documented; at current inspection the exact grant must also be effective now.
-- Keep full timestamp precision and the actual vote/acceptance row identities.
CREATE FUNCTION oci_ce_candidate.verified_mandate_receipt_digest(
  proposal uuid, recorded timestamptz, require_live boolean
) RETURNS text
LANGUAGE plpgsql SET search_path=pg_catalog,oci_ce_candidate
AS $fn$
DECLARE
  p oci_ce_candidate.mandate_issuance_proposals%ROWTYPE;
  pin oci_ce_candidate.governing_instruments%ROWTYPE;
  req public.ue_authority_approval_requests%ROWTYPE;
  m public.ue_authority_mandates%ROWTYPE;
  accepted timestamptz;
  acceptance_id uuid;
  vote_snapshot jsonb;
  evaluation_time timestamptz;
  n integer;
BEGIN
  evaluation_time := clock_timestamp();
  IF recorded IS NULL OR NOT isfinite(recorded) OR recorded > evaluation_time
  THEN RAISE EXCEPTION 'OCI receipt clock invalid'; END IF;
  SELECT * INTO STRICT p FROM oci_ce_candidate.mandate_issuance_proposals WHERE id=proposal FOR SHARE;
  PERFORM oci_ce_candidate.assert_scope(p.organization_id,p.workbook_id,p.assessment_id);
  IF NOT oci_ce_candidate.instrument_current(p.organization_id,p.workbook_id,p.assessment_id,p.instrument_hash)
  THEN RAISE EXCEPTION 'OCI issuance instrument not current'; END IF;
  SELECT * INTO STRICT pin FROM oci_ce_candidate.governing_instruments g
    WHERE g.organization_id=p.organization_id AND g.workbook_id=p.workbook_id
      AND g.assessment_id=p.assessment_id AND g.instrument_hash=p.instrument_hash;
  SELECT * INTO req FROM public.ue_authority_approval_requests r
    WHERE r.id=p.approval_request_id AND r.organization_id=p.organization_id
      AND r.subject_type='oci_mandate_issuance' AND r.subject_id=p.id
      AND r.proposed_by=p.issuer_user_id AND r.subject_author_id=p.holder_user_id
      AND r.status='satisfied' AND r.risk_class IN ('high','critical')
      AND r.required_approvals=p.required_approvals
      AND date_trunc('milliseconds',r.created_at)=p.proposed_at
      AND r.decided_at>=r.created_at AND r.decided_at<=recorded FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'OCI issuance approval not established'; END IF;
  -- Fixture vote rows prove recorded shape/ordering only, not actual
  -- live voter mandates or competent grantor authority.
  SELECT count(*) INTO n FROM public.ue_authority_approval_decisions v
    WHERE v.approval_request_id=req.id;
  IF n <> p.required_approvals OR EXISTS(
    SELECT 1 FROM public.ue_authority_approval_decisions v
      WHERE v.approval_request_id=req.id AND (
        v.organization_id IS DISTINCT FROM p.organization_id OR v.decision IS DISTINCT FROM 'approved'
        OR v.delegation_id IS NOT NULL OR v.approver_user_id IS DISTINCT FROM v.authority_line_user_id
        OR v.approver_user_id IN (p.issuer_user_id,p.holder_user_id)
        OR length(v.approver_user_id) NOT BETWEEN 1 AND 255 OR v.approver_user_id<>btrim(v.approver_user_id)
        OR v.approver_user_id ~ '[[:cntrl:]]'
        OR v.decided_at<req.created_at OR v.decided_at>req.decided_at))
    OR n <> (SELECT count(DISTINCT v.approver_user_id) FROM public.ue_authority_approval_decisions v
      WHERE v.approval_request_id=req.id)
  THEN RAISE EXCEPTION 'OCI issuance votes not established'; END IF;
  SELECT * INTO m FROM public.ue_authority_mandates x
    WHERE x.id=p.mandate_id AND x.organization_id=p.organization_id
      AND x.principal_user_id=p.holder_user_id AND x.granted_by=p.issuer_user_id
      AND x.kind='executive_office' AND x.status='active' AND x.revoked_at IS NULL
      AND x.powers=p.powers AND x.scope=jsonb_build_object('resourceIds',jsonb_build_array(p.ceremony_id::text))
      AND x.source_instrument='sha256:'||p.instrument_hash AND x.issuance_rule_id=pin.rule_id
      AND x.approval_request_id=p.approval_request_id AND x.requires_acceptance IS TRUE
      AND x.effective_at=p.effective_at AND x.expires_at=p.expires_at AND x.expires_at>recorded
      AND (NOT require_live OR (x.effective_at<=evaluation_time AND x.expires_at>evaluation_time))
      AND x.created_at>=req.decided_at AND x.created_at<=recorded FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'OCI exact mandate not established'; END IF;
  SELECT count(*),min(x.accepted_at) INTO n,accepted FROM public.ue_authority_acceptances x
    WHERE x.organization_id=p.organization_id AND x.instrument_type='mandate' AND x.instrument_id=m.id
      AND x.accepted_by=p.holder_user_id AND x.accepted_at>=m.created_at AND x.accepted_at<=recorded;
  IF n<>1 OR (SELECT count(*) FROM public.ue_authority_acceptances x
    WHERE x.instrument_type='mandate' AND x.instrument_id=m.id)<>1
  THEN RAISE EXCEPTION 'OCI holder acceptance not established'; END IF;
  SELECT x.id INTO STRICT acceptance_id FROM public.ue_authority_acceptances x
    WHERE x.organization_id=p.organization_id AND x.instrument_type='mandate'
      AND x.instrument_id=m.id AND x.accepted_by=p.holder_user_id AND x.accepted_at=accepted FOR SHARE;
  -- The actual production approval and acceptance guards must serialize
  -- concurrent source mutation. Fixture rows are not proof of those guards.
  SELECT jsonb_agg(jsonb_build_array(v.id::text,v.organization_id::text,
    v.approval_request_id::text,v.approver_user_id,v.authority_line_user_id,
    v.delegation_id::text,v.decision,extract(epoch from v.decided_at)) ORDER BY v.id)
    INTO vote_snapshot FROM public.ue_authority_approval_decisions v WHERE v.approval_request_id=req.id;
  RETURN encode(sha256(convert_to(jsonb_build_array('1.1.0','oci.mandate-issuance-receipt',
    p.proposal_hash,m.id::text,extract(epoch from req.created_at),extract(epoch from req.decided_at),
    extract(epoch from m.created_at),acceptance_id::text,extract(epoch from accepted),
    extract(epoch from recorded),vote_snapshot)::text,'UTF8')),'hex');
END
$fn$;
CREATE FUNCTION oci_ce_candidate.mandate_issuance_receipt_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,oci_ce_candidate
AS $fn$
BEGIN
  SELECT p.mandate_id INTO STRICT NEW.mandate_id FROM oci_ce_candidate.mandate_issuance_proposals p
    WHERE p.id=NEW.proposal_id FOR SHARE;
  NEW.recorded_at := clock_timestamp();
  NEW.receipt_hash := oci_ce_candidate.verified_mandate_receipt_digest(NEW.proposal_id,NEW.recorded_at,false);
  RETURN NEW;
END
$fn$;

-- Read-only structural inspection, never an institutional authorization.
-- Requires the entire previously approved scope and current source state.
CREATE FUNCTION oci_ce_candidate.current_mandate_receipt(
  org uuid, wb uuid, assessment uuid, ceremony uuid, actor text,
  instrument text, operation text, mandate uuid
) RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog,oci_ce_candidate
AS $fn$
DECLARE
  p oci_ce_candidate.mandate_issuance_proposals%ROWTYPE;
  r oci_ce_candidate.mandate_issuance_receipts%ROWTYPE;
BEGIN
  IF operation IS NULL OR operation NOT IN ('open','vote','record','resolve_recourse') THEN RETURN NULL; END IF;
  SELECT * INTO p FROM oci_ce_candidate.mandate_issuance_proposals x
    WHERE x.organization_id=org AND x.workbook_id=wb AND x.assessment_id=assessment
      AND x.ceremony_id=ceremony AND x.holder_user_id=actor AND x.instrument_hash=instrument
      AND x.mandate_id=mandate AND ('oci:'||operation)=ANY(x.powers) FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO r FROM oci_ce_candidate.mandate_issuance_receipts x
    WHERE x.proposal_id=p.id AND x.mandate_id=p.mandate_id FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF oci_ce_candidate.verified_mandate_receipt_digest(p.id,r.recorded_at,true)
      IS DISTINCT FROM r.receipt_hash THEN RETURN NULL; END IF;
  RETURN r.receipt_hash;
EXCEPTION
  WHEN raise_exception OR no_data_found THEN RETURN NULL;
END
$fn$;

CREATE TRIGGER oci_mandate_issuance_receipt_insert BEFORE INSERT ON oci_ce_candidate.mandate_issuance_receipts
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.mandate_issuance_receipt_insert();
CREATE TRIGGER oci_mandate_issuance_proposal_immutable BEFORE UPDATE OR DELETE ON oci_ce_candidate.mandate_issuance_proposals
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_mandate_issuance_proposal_no_truncate BEFORE TRUNCATE ON oci_ce_candidate.mandate_issuance_proposals
FOR EACH STATEMENT EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_mandate_issuance_receipt_immutable BEFORE UPDATE OR DELETE ON oci_ce_candidate.mandate_issuance_receipts
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_mandate_issuance_receipt_no_truncate BEFORE TRUNCATE ON oci_ce_candidate.mandate_issuance_receipts
FOR EACH STATEMENT EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
ALTER TABLE oci_ce_candidate.mandate_issuance_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.mandate_issuance_proposals FORCE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.mandate_issuance_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.mandate_issuance_receipts FORCE ROW LEVEL SECURITY;

-- An isolated composition boundary, not a production SECURITY DEFINER
-- or a new authority grant. The owner-only fixture can still exercise the
-- raw journal separately. A bound recording is provenance, not an audit ledger.
CREATE TABLE oci_ce_candidate.bound_recordings (
  ceremony_id uuid PRIMARY KEY REFERENCES oci_ce_candidate.ceremonies(id),
  organization_id uuid NOT NULL,
  subject_id uuid NOT NULL,
  actor_user_id text NOT NULL,
  recorder_mandate_id uuid NOT NULL,
  recorder_receipt_hash text NOT NULL CHECK(recorder_receipt_hash ~ '^[0-9a-f]{64}$'),
  opener_receipt_hash text NOT NULL CHECK(opener_receipt_hash ~ '^[0-9a-f]{64}$'),
  vote_receipts jsonb NOT NULL,
  recorded_at timestamptz NOT NULL,
  event_hash text NOT NULL UNIQUE REFERENCES oci_ce_candidate.events(event_hash),
  FOREIGN KEY(organization_id,subject_id,ceremony_id)
    REFERENCES oci_ce_candidate.ceremonies(organization_id,subject_id,id)
);

-- An exact and unambiguous receipt must have existed before the original
-- act and must still pass current inspection. This deliberately stricter
-- candidate policy requires current receipts even for historical voters.
CREATE FUNCTION oci_ce_candidate.actor_receipt_at(
  org uuid, wb uuid, assessment uuid, ceremony uuid, actor text,
  instrument text, operation text, acted_at timestamptz
) RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog,oci_ce_candidate
AS $fn$
DECLARE
  candidate oci_ce_candidate.mandate_issuance_proposals%ROWTYPE;
  matched text;
  n integer := 0;
BEGIN
  IF actor IS NULL OR acted_at IS NULL OR acted_at > clock_timestamp() THEN RETURN NULL; END IF;
  FOR candidate IN SELECT p.* FROM oci_ce_candidate.mandate_issuance_proposals p
    WHERE p.organization_id=org AND p.workbook_id=wb AND p.assessment_id=assessment
      AND p.ceremony_id=ceremony AND p.holder_user_id=actor AND p.instrument_hash=instrument
      AND ('oci:'||operation)=ANY(p.powers)
    ORDER BY p.id FOR SHARE
  LOOP
    n := n+1;
    IF n>1 THEN RETURN NULL; END IF;
    IF candidate.effective_at>acted_at OR candidate.expires_at<=acted_at OR NOT EXISTS(
      SELECT 1 FROM oci_ce_candidate.mandate_issuance_receipts x
      WHERE x.proposal_id=candidate.id AND x.mandate_id=candidate.mandate_id
        AND x.recorded_at<=acted_at)
    THEN RETURN NULL; END IF;
    matched := oci_ce_candidate.current_mandate_receipt(org,wb,assessment,ceremony,actor,
      instrument,operation,candidate.mandate_id);
  END LOOP;
  RETURN matched;
END
$fn$;

CREATE FUNCTION oci_ce_candidate.record_bound_decision(org uuid, ceremony uuid, recorder_mandate uuid)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog,oci_ce_candidate
AS $fn$
DECLARE
  actor text;
  p oci_ce_candidate.ceremonies%ROWTYPE;
  root oci_ce_candidate.subjects%ROWTYPE;
  req public.ue_authority_approval_requests%ROWTYPE;
  v public.ue_authority_approval_decisions%ROWTYPE;
  recorder_receipt text;
  opener_receipt text;
  vote_receipt text;
  vote_pins jsonb := '[]'::jsonb;
  voters text[] := ARRAY[]::text[];
  hash text;
BEGIN
  actor := nullif(current_setting('app.current_user_id',true),'');
  IF actor IS NULL OR nullif(current_setting('app.current_org_id',true),'') IS DISTINCT FROM org::text
  THEN RAISE EXCEPTION 'OCI recording session not established'; END IF;
  SELECT * INTO STRICT p FROM oci_ce_candidate.ceremonies c
    WHERE c.organization_id=org AND c.id=ceremony FOR SHARE;
  SELECT * INTO STRICT root FROM oci_ce_candidate.subjects x
    WHERE x.organization_id=org AND x.id=p.subject_id FOR UPDATE;
  PERFORM oci_ce_candidate.assert_scope(org,root.workbook_id,root.assessment_id);
  IF EXISTS(SELECT 1 FROM oci_ce_candidate.bound_recordings b WHERE b.ceremony_id=p.id)
  THEN RAISE EXCEPTION 'OCI recording already bound'; END IF;
  recorder_receipt := oci_ce_candidate.current_mandate_receipt(org,root.workbook_id,root.assessment_id,
    p.id,actor,p.instrument_hash,'record',recorder_mandate);
  IF recorder_receipt IS NULL OR recorder_receipt IS DISTINCT FROM
    oci_ce_candidate.actor_receipt_at(org,root.workbook_id,root.assessment_id,p.id,actor,
      p.instrument_hash,'record',clock_timestamp())
  THEN RAISE EXCEPTION 'OCI current recorder receipt not established'; END IF;
  SELECT * INTO req FROM public.ue_authority_approval_requests a
    WHERE a.id=p.approval_request_id AND a.organization_id=org
      AND a.subject_type='oci_decision_subject' AND a.subject_id=p.id
      AND a.status='satisfied' AND a.risk_class IN ('high','critical')
      AND a.required_approvals>=2 AND a.required_approvals<=100
      AND a.proposed_by IS NOT NULL AND a.subject_author_id IS NOT NULL
      AND a.proposed_by<>a.subject_author_id
      AND date_trunc('milliseconds',a.created_at)=p.proposed_at
      AND a.decided_at>=a.created_at AND a.decided_at<=clock_timestamp() FOR SHARE;
  IF NOT FOUND OR actor IN (req.proposed_by,req.subject_author_id)
  THEN RAISE EXCEPTION 'OCI distinct recording actor and approval not established'; END IF;
  opener_receipt := oci_ce_candidate.actor_receipt_at(org,root.workbook_id,root.assessment_id,p.id,
    req.proposed_by,p.instrument_hash,'open',req.created_at);
  IF opener_receipt IS NULL THEN RAISE EXCEPTION 'OCI opening receipt not established'; END IF;
  FOR v IN SELECT a.* FROM public.ue_authority_approval_decisions a
    WHERE a.approval_request_id=req.id ORDER BY a.id FOR SHARE
  LOOP
    IF cardinality(voters)>=req.required_approvals
      OR v.organization_id IS DISTINCT FROM org OR v.decision IS DISTINCT FROM 'approved'
      OR v.approver_user_id IS NULL OR v.approver_user_id IS DISTINCT FROM v.authority_line_user_id
      OR v.delegation_id IS NOT NULL OR v.approver_user_id=ANY(voters)
      OR v.approver_user_id IN (actor,req.proposed_by,req.subject_author_id)
      OR v.decided_at IS NULL OR v.decided_at<req.created_at OR v.decided_at>req.decided_at
    THEN RAISE EXCEPTION 'OCI exact independent votes not established'; END IF;
    vote_receipt := oci_ce_candidate.actor_receipt_at(org,root.workbook_id,root.assessment_id,p.id,
      v.approver_user_id,p.instrument_hash,'vote',v.decided_at);
    IF vote_receipt IS NULL THEN RAISE EXCEPTION 'OCI current voter receipt not established'; END IF;
    voters := array_append(voters,v.approver_user_id);
    vote_pins := vote_pins || jsonb_build_array(jsonb_build_array(v.id::text,v.approver_user_id,
      extract(epoch from v.decided_at),vote_receipt));
  END LOOP;
  IF cardinality(voters)<>req.required_approvals THEN RAISE EXCEPTION 'OCI exact vote count not established'; END IF;
  INSERT INTO oci_ce_candidate.events(ceremony_id) VALUES(p.id)
    RETURNING events.event_hash INTO hash;
  INSERT INTO oci_ce_candidate.bound_recordings(ceremony_id,organization_id,subject_id,actor_user_id,
    recorder_mandate_id,recorder_receipt_hash,opener_receipt_hash,vote_receipts,recorded_at,event_hash)
    VALUES(p.id,org,root.id,actor,recorder_mandate,recorder_receipt,opener_receipt,vote_pins,clock_timestamp(),hash);
  RETURN hash;
END
$fn$;
-- A bound recording must commit with exactly one matching canonical audit
-- entry written after it in the same top-level fixture transaction. The
-- actual canonical audit writer supplies the hash; this does not duplicate
-- its hash-chain algorithm or claim to verify production audit authorship.
-- Subtransaction/savepoint handling is not qualified by this fixture.
CREATE FUNCTION oci_ce_candidate.bound_recording_audit_at_commit() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,oci_ce_candidate
AS $fn$
DECLARE
  total integer;
  matching integer;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE
    a.user_id=NEW.actor_user_id AND a.details->>'eventHash'=NEW.event_hash
      AND a.created_at>=NEW.recorded_at AND a.created_at<=clock_timestamp()
      AND a.content_hash ~ '^[0-9a-f]{64}$')
    INTO total,matching
  FROM public.audit_logs a
  WHERE a.organization_id=NEW.organization_id
    AND a.action='oci.decision.record' AND a.resource_type='oci_decision_event'
    AND a.resource_id=NEW.ceremony_id::text
    AND a.xmin=pg_current_xact_id()::xid;
  IF total<>1 OR matching<>1
  THEN RAISE EXCEPTION 'OCI mandatory canonical audit not established'; END IF;
  RETURN NULL;
END
$fn$;
CREATE CONSTRAINT TRIGGER oci_bound_recording_audit_at_commit
AFTER INSERT ON oci_ce_candidate.bound_recordings DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.bound_recording_audit_at_commit();

CREATE TRIGGER oci_bound_recording_immutable BEFORE UPDATE OR DELETE ON oci_ce_candidate.bound_recordings
FOR EACH ROW EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
CREATE TRIGGER oci_bound_recording_no_truncate BEFORE TRUNCATE ON oci_ce_candidate.bound_recordings
FOR EACH STATEMENT EXECUTE FUNCTION oci_ce_candidate.reject_mutation();
ALTER TABLE oci_ce_candidate.bound_recordings ENABLE ROW LEVEL SECURITY;
ALTER TABLE oci_ce_candidate.bound_recordings FORCE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA oci_ce_candidate FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA oci_ce_candidate FROM PUBLIC;
-- No policy or grants. Only disposable owner/superuser fixture execution.
