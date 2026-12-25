-- Governed tenant exit (UEQ-OPS-07; builds on the legal holds of platform 0128 and the authority kernel of 0013).
--
--   ue_tenant_exit_programmes     one organization's exit: proposed by an administrator under a critical, two-approval kernel
--                                 request whose subject is the programme itself; authorized only once that request is satisfied;
--                                 exported (sealed parts and a manifest whose digest is bound here); delivered only on a receipt
--                                 equal to the digest of the decrypted content, which the manifest does not disclose, so only a
--                                 recipient who downloaded every part can give it; access revoked only on or after the effective
--                                 date and only while no tenant-plane access remains, recording whether disposal is authorized or
--                                 held by a live legal hold. Cancellable until access is revoked. Never deleted.
--   ue_tenant_exit_export_parts   the sealed parts of one export, written only while its programme is authorized; insert-only.
-- One live programme per organization; a retried proposal with the same operation id is the same programme.
CREATE TABLE IF NOT EXISTS public.ue_tenant_exit_programmes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  operation_id uuid NOT NULL,
  reason varchar(2000) NOT NULL,
  effective_at timestamptz NOT NULL,
  proposed_by text NOT NULL,
  approval_request_id uuid NOT NULL REFERENCES public.ue_authority_approval_requests(id),
  phase varchar(20) NOT NULL DEFAULT 'proposed',
  authorized_by text,
  authorized_at timestamptz,
  exported_by text,
  exported_at timestamptz,
  manifest jsonb,
  manifest_sha256 varchar(64),
  content_sha256 varchar(64),
  export_parts integer,
  delivered_by text,
  delivered_at timestamptz,
  recipient varchar(500),
  receipt_sha256 varchar(64),
  revoked_by text,
  revoked_at timestamptz,
  revocation jsonb,
  disposition_state varchar(20),
  held_by uuid[],
  cancelled_by text,
  cancelled_at timestamptz,
  cancel_reason varchar(2000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT ue_tenant_exit_programmes_operation_uq UNIQUE (organization_id, operation_id),
  CONSTRAINT ue_tenant_exit_programmes_phase_check CHECK (phase IN ('proposed', 'authorized', 'exported', 'delivered', 'access_revoked', 'cancelled')),
  CONSTRAINT ue_tenant_exit_programmes_reason_check CHECK (length(btrim(reason)) >= 10 AND isfinite(effective_at)),
  CONSTRAINT ue_tenant_exit_programmes_state_check CHECK (
    (authorized_at IS NULL) = (authorized_by IS NULL)
    AND (exported_at IS NULL) = (exported_by IS NULL) AND (exported_at IS NULL) = (manifest IS NULL)
    AND (exported_at IS NULL) = (manifest_sha256 IS NULL) AND (exported_at IS NULL) = (content_sha256 IS NULL) AND (exported_at IS NULL) = (export_parts IS NULL)
    AND (delivered_at IS NULL) = (delivered_by IS NULL) AND (delivered_at IS NULL) = (recipient IS NULL) AND (delivered_at IS NULL) = (receipt_sha256 IS NULL)
    AND (revoked_at IS NULL) = (revoked_by IS NULL) AND (revoked_at IS NULL) = (revocation IS NULL) AND (revoked_at IS NULL) = (disposition_state IS NULL)
    AND (cancelled_at IS NULL) = (cancelled_by IS NULL) AND (cancelled_at IS NULL) = (cancel_reason IS NULL)
    AND (phase = 'cancelled') = (cancelled_at IS NOT NULL)
    AND (phase NOT IN ('authorized', 'exported', 'delivered', 'access_revoked') OR authorized_at IS NOT NULL)
    AND (phase NOT IN ('exported', 'delivered', 'access_revoked') OR exported_at IS NOT NULL)
    AND (phase NOT IN ('delivered', 'access_revoked') OR delivered_at IS NOT NULL)
    AND (phase = 'access_revoked') = (revoked_at IS NOT NULL)
    AND (disposition_state IS NULL OR disposition_state IN ('authorized', 'held'))
    AND ((disposition_state = 'held') = (held_by IS NOT NULL AND cardinality(held_by) > 0))
    AND (manifest_sha256 IS NULL OR (manifest_sha256 ~ '^[0-9a-f]{64}$' AND content_sha256 ~ '^[0-9a-f]{64}$' AND export_parts >= 1))
    AND (receipt_sha256 IS NULL OR receipt_sha256 = content_sha256)
    AND (cancel_reason IS NULL OR length(btrim(cancel_reason)) >= 10))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS ue_tenant_exit_programmes_live_uq ON public.ue_tenant_exit_programmes (organization_id)
  WHERE phase NOT IN ('access_revoked', 'cancelled');
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.ue_tenant_exit_export_parts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  programme_id uuid NOT NULL REFERENCES public.ue_tenant_exit_programmes(id),
  sequence integer NOT NULL,
  relation varchar(200) NOT NULL,
  row_count integer NOT NULL,
  plaintext_sha256 varchar(64) NOT NULL,
  plaintext_bytes integer NOT NULL,
  nonce varchar(24) NOT NULL,
  tag varchar(32) NOT NULL,
  ciphertext bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT ue_tenant_exit_export_parts_sequence_uq UNIQUE (programme_id, sequence),
  CONSTRAINT ue_tenant_exit_export_parts_shape_check CHECK (sequence >= 1 AND row_count >= 0 AND length(btrim(relation)) >= 3
    AND plaintext_sha256 ~ '^[0-9a-f]{64}$' AND nonce ~ '^[0-9a-f]{24}$' AND tag ~ '^[0-9a-f]{32}$'
    AND plaintext_bytes BETWEEN 1 AND 1048576 AND octet_length(ciphertext) = plaintext_bytes)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ue_tenant_exit_export_parts_org_idx ON public.ue_tenant_exit_export_parts (organization_id, programme_id);
--> statement-breakpoint
-- Every step is taken by the acting user, changes only its own columns, and moves forward once. The kernel request decides
-- authorization; the parts decide the export; the undisclosed content digest decides delivery; the tenant-plane access that
-- remains, the effective date and the live legal holds decide revocation and the disposal it records.
CREATE OR REPLACE FUNCTION public.ue_tenant_exit_programme_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  actor text := NULLIF(current_setting('app.current_user_id', true), '');
  step text[];
  holds uuid[];
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'UE_TENANT_EXIT_RETAINED' USING ERRCODE = '42501'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF actor IS NULL OR NEW.proposed_by IS DISTINCT FROM actor OR NEW.phase <> 'proposed'
       OR NEW.created_at < transaction_timestamp() OR NEW.created_at > clock_timestamp()
       OR num_nonnulls(NEW.authorized_by, NEW.exported_by, NEW.delivered_by, NEW.revoked_by, NEW.cancelled_by) > 0
       OR NOT EXISTS (SELECT 1 FROM public.ue_authority_approval_requests r
         WHERE r.id = NEW.approval_request_id AND r.organization_id = NEW.organization_id AND r.subject_type = 'tenant_exit'
           AND r.subject_id = NEW.id AND r.status = 'open' AND r.risk_class = 'critical' AND r.required_approvals >= 2
           AND r.proposed_by::text = actor) THEN
      RAISE EXCEPTION 'UE_TENANT_EXIT_PROPOSAL_REFUSED' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;
  IF (NEW.id, NEW.organization_id, NEW.operation_id, NEW.reason, NEW.effective_at, NEW.proposed_by, NEW.approval_request_id, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.organization_id, OLD.operation_id, OLD.reason, OLD.effective_at, OLD.proposed_by, OLD.approval_request_id, OLD.created_at) THEN
    RAISE EXCEPTION 'UE_TENANT_EXIT_IDENTITY_IMMUTABLE' USING ERRCODE = '42501';
  END IF;
  IF actor IS NULL THEN RAISE EXCEPTION 'UE_TENANT_EXIT_ACTOR_REQUIRED' USING ERRCODE = '42501'; END IF;
  IF OLD.phase IN ('proposed', 'authorized', 'exported', 'delivered') AND NEW.phase = 'cancelled' THEN
    step := ARRAY['phase', 'cancelled_by', 'cancelled_at', 'cancel_reason'];
    IF NEW.cancelled_by IS DISTINCT FROM actor OR NEW.cancelled_at < transaction_timestamp() OR NEW.cancelled_at > clock_timestamp() THEN
      RAISE EXCEPTION 'UE_TENANT_EXIT_CANCELLATION_REFUSED' USING ERRCODE = '42501';
    END IF;
  ELSIF OLD.phase = 'proposed' AND NEW.phase = 'authorized' THEN
    step := ARRAY['phase', 'authorized_by', 'authorized_at'];
    IF NEW.authorized_by IS DISTINCT FROM actor OR NEW.authorized_at < transaction_timestamp() OR NEW.authorized_at > clock_timestamp()
       OR NOT EXISTS (SELECT 1 FROM public.ue_authority_approval_requests r
         WHERE r.id = OLD.approval_request_id AND r.organization_id = OLD.organization_id AND r.subject_type = 'tenant_exit'
           AND r.subject_id = OLD.id AND r.status = 'satisfied') THEN
      RAISE EXCEPTION 'UE_TENANT_EXIT_APPROVAL_REQUIRED' USING ERRCODE = '42501';
    END IF;
  ELSIF OLD.phase = 'authorized' AND NEW.phase = 'exported' THEN
    step := ARRAY['phase', 'exported_by', 'exported_at', 'manifest', 'manifest_sha256', 'content_sha256', 'export_parts'];
    IF NEW.exported_by IS DISTINCT FROM actor OR NEW.exported_at < transaction_timestamp() OR NEW.exported_at > clock_timestamp()
       OR jsonb_typeof(NEW.manifest) <> 'object' OR jsonb_typeof(NEW.manifest->'parts') <> 'array'
       OR NEW.manifest_sha256 <> encode(sha256(convert_to(NEW.manifest::text, 'UTF8')), 'hex')
       OR jsonb_array_length(NEW.manifest->'parts') <> NEW.export_parts
       OR NEW.export_parts <> (SELECT count(*) FROM public.ue_tenant_exit_export_parts p WHERE p.programme_id = OLD.id AND p.organization_id = OLD.organization_id)
       OR (NEW.manifest->>'programmeId') IS DISTINCT FROM OLD.id::text OR (NEW.manifest->>'organizationId') IS DISTINCT FROM OLD.organization_id::text THEN
      RAISE EXCEPTION 'UE_TENANT_EXIT_EXPORT_REFUSED' USING ERRCODE = '42501';
    END IF;
  ELSIF OLD.phase = 'exported' AND NEW.phase = 'delivered' THEN
    step := ARRAY['phase', 'delivered_by', 'delivered_at', 'recipient', 'receipt_sha256'];
    IF NEW.delivered_by IS DISTINCT FROM actor OR NEW.delivered_at < transaction_timestamp() OR NEW.delivered_at > clock_timestamp()
       OR length(btrim(NEW.recipient)) < 3 OR NEW.receipt_sha256 IS DISTINCT FROM OLD.content_sha256 THEN
      RAISE EXCEPTION 'UE_TENANT_EXIT_RECEIPT_REFUSED' USING ERRCODE = '42501';
    END IF;
  ELSIF OLD.phase = 'delivered' AND NEW.phase = 'access_revoked' THEN
    step := ARRAY['phase', 'revoked_by', 'revoked_at', 'revocation', 'disposition_state', 'held_by'];
    IF NEW.revoked_by IS DISTINCT FROM actor OR NEW.revoked_at < transaction_timestamp() OR NEW.revoked_at > clock_timestamp()
       OR OLD.effective_at > clock_timestamp() OR jsonb_typeof(NEW.revocation) <> 'object' THEN
      RAISE EXCEPTION 'UE_TENANT_EXIT_REVOCATION_REFUSED' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT 1 FROM public.ue_integration_sources s WHERE s.organization_id = OLD.organization_id AND s.status = 'active')
       OR EXISTS (SELECT 1 FROM public.ue_integration_source_credentials c WHERE c.organization_id = OLD.organization_id AND c.status = 'active')
       OR EXISTS (SELECT 1 FROM public.integration_api_keys k WHERE k.organization_id = OLD.organization_id AND k.revoked_at IS NULL AND k.is_active IS NOT FALSE)
       OR EXISTS (SELECT 1 FROM public.integration_credential_bindings b WHERE b.organization_id = OLD.organization_id AND b.revoked_at IS NULL)
       OR EXISTS (SELECT 1 FROM public.scim_configurations s WHERE s.organization_id = OLD.organization_id AND s.revoked_at IS NULL)
       OR EXISTS (SELECT 1 FROM public.ue_support_access_grants g WHERE g.organization_id = OLD.organization_id AND g.status = 'approved'
         AND g.revoked_at IS NULL AND g.expires_at > clock_timestamp()) THEN
      RAISE EXCEPTION 'UE_TENANT_EXIT_ACCESS_REMAINS' USING ERRCODE = '42501';
    END IF;
    SELECT array_agg(h.id ORDER BY h.id) INTO holds FROM public.ue_legal_holds h WHERE h.organization_id = OLD.organization_id AND h.released_at IS NULL;
    IF NEW.disposition_state IS DISTINCT FROM (CASE WHEN holds IS NULL THEN 'authorized' ELSE 'held' END) OR NEW.held_by IS DISTINCT FROM holds THEN
      RAISE EXCEPTION 'UE_TENANT_EXIT_DISPOSITION_MISSTATED' USING ERRCODE = '42501';
    END IF;
  ELSE
    RAISE EXCEPTION 'UE_TENANT_EXIT_TRANSITION_REFUSED' USING ERRCODE = '42501';
  END IF;
  IF (to_jsonb(NEW) - step) IS DISTINCT FROM (to_jsonb(OLD) - step) THEN
    RAISE EXCEPTION 'UE_TENANT_EXIT_STEP_EXCEEDED' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS ue_tenant_exit_programme_guard ON public.ue_tenant_exit_programmes;
--> statement-breakpoint
CREATE TRIGGER ue_tenant_exit_programme_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_tenant_exit_programmes
  FOR EACH ROW EXECUTE FUNCTION public.ue_tenant_exit_programme_guard();
--> statement-breakpoint
-- A part is written by the acting user only while its own organization's programme is authorized, and is never changed or deleted.
CREATE OR REPLACE FUNCTION public.ue_tenant_exit_export_part_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NULLIF(current_setting('app.current_user_id', true), '') IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.ue_tenant_exit_programmes p WHERE p.id = NEW.programme_id AND p.organization_id = NEW.organization_id AND p.phase = 'authorized') THEN
      RAISE EXCEPTION 'UE_TENANT_EXIT_PART_REFUSED' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'UE_TENANT_EXIT_PART_IMMUTABLE' USING ERRCODE = '42501';
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS ue_tenant_exit_export_part_guard ON public.ue_tenant_exit_export_parts;
--> statement-breakpoint
CREATE TRIGGER ue_tenant_exit_export_part_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_tenant_exit_export_parts
  FOR EACH ROW EXECUTE FUNCTION public.ue_tenant_exit_export_part_guard();
