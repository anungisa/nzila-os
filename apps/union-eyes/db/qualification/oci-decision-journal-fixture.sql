-- Disposable fixture schema only; no production execution.
CREATE TABLE public.workbooks (id uuid PRIMARY KEY, claimed_org_id uuid, consent jsonb);
CREATE TABLE public.documents (
  id uuid PRIMARY KEY, organization_id uuid NOT NULL, status text NOT NULL DEFAULT 'active',
  privacy_label text NOT NULL DEFAULT 'public_internal', deleted_at timestamptz,
  contains_pii boolean NOT NULL DEFAULT false, contains_medical_sensitive boolean NOT NULL DEFAULT false,
  contains_legal_privilege boolean NOT NULL DEFAULT false,
  member_pii boolean DEFAULT false, medical_sensitive boolean DEFAULT false,
  disciplinary_sensitive boolean DEFAULT false, is_confidential boolean DEFAULT false
);
CREATE TABLE public.document_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  document_id uuid NOT NULL REFERENCES public.documents(id), version_no int NOT NULL,
  content_hash text NOT NULL, UNIQUE(document_id,version_no)
);
CREATE TABLE public.document_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  document_id uuid NOT NULL REFERENCES public.documents(id)
);
CREATE TABLE public.case_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  document_id uuid NOT NULL REFERENCES public.documents(id)
);
CREATE SCHEMA audit_security;
CREATE TABLE audit_security.audit_logs(
  audit_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, user_id varchar(255),
  action varchar(100) NOT NULL CHECK(action <> ''), resource_type varchar(50) NOT NULL,
  resource_id uuid, old_values jsonb, new_values jsonb, ip_address varchar(45), user_agent text,
  session_id uuid, correlation_id uuid, severity varchar(20) DEFAULT 'info', outcome varchar(20) DEFAULT 'success',
  error_message text, metadata jsonb DEFAULT '{}'::jsonb, archived boolean NOT NULL DEFAULT false,
  archived_at timestamptz, archived_path text, created_at timestamptz DEFAULT now()
);
CREATE TABLE public.audit_logs(
  id uuid PRIMARY KEY, audit_id uuid NOT NULL, created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL, organization_id uuid NOT NULL,
  action varchar(100) NOT NULL CHECK(action <> ''), resource_type varchar(255) NOT NULL,
  resource_id text, user_id text, ip_address inet, user_agent text, details jsonb,
  changes jsonb, content_hash text NOT NULL, previous_hash text
);
CREATE TABLE public.ue_authority_reviews (id uuid PRIMARY KEY, organization_id uuid NOT NULL,
  review_type text NOT NULL, status text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.icra_assessments (id uuid PRIMARY KEY, claimed_org_id uuid);
CREATE TABLE public.ue_authority_approval_requests (
  id uuid PRIMARY KEY, organization_id uuid NOT NULL, subject_type text NOT NULL,
  subject_id uuid NOT NULL, status text NOT NULL, risk_class text NOT NULL,
  required_approvals int NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz
);

-- Canonical issuance-rule columns needed for source provenance. Fixture rows
-- are synthetic, not real rule adoption or authority issuance.
CREATE TABLE public.ue_authority_issuance_rules (
  id uuid PRIMARY KEY, organization_id uuid NOT NULL, domain text NOT NULL,
  operation text NOT NULL, version integer NOT NULL, status text NOT NULL,
  source_instrument text NOT NULL, drafted_by text NOT NULL, approved_by text[] NOT NULL,
  activated_at timestamptz, retired_at timestamptz, allowed_powers text[] NOT NULL,
  required_independent_approvals integer NOT NULL, requires_acceptance boolean NOT NULL,
  max_term_days integer, issuer_mandate_kind text, issuer_mandate_power text
);

-- Disposable projection of existing canonical mandate, vote and acceptance rows.
ALTER TABLE public.ue_authority_approval_requests ADD COLUMN proposed_by text, ADD COLUMN subject_author_id text;
CREATE TABLE public.ue_authority_approval_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  approval_request_id uuid NOT NULL REFERENCES public.ue_authority_approval_requests(id),
  approver_user_id text NOT NULL, authority_line_user_id text NOT NULL,
  delegation_id uuid, decision text NOT NULL, decided_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE public.ue_authority_mandates (
  id uuid PRIMARY KEY, organization_id uuid NOT NULL, principal_user_id text NOT NULL,
  kind text NOT NULL, powers text[] NOT NULL, scope jsonb NOT NULL, source_instrument text NOT NULL,
  granted_by text NOT NULL, status text NOT NULL DEFAULT 'active', effective_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL, revoked_at timestamptz, issuance_rule_id uuid,
  approval_request_id uuid, requires_acceptance boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE public.ue_authority_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  instrument_type text NOT NULL, instrument_id uuid NOT NULL, accepted_by text NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
