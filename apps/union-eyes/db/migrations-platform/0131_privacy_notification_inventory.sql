-- H03-F01: closure is reconciled against a kernel-adopted exact recipient inventory.
-- No dispatch/provider verification is inferred. Existing evidence is retained. Register and qualify before activation.
-- Historical notices remain unbound; they are never silently adopted into a later assessment.
ALTER TABLE public.ue_privacy_incident_notices ADD COLUMN assessment_version_id uuid;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ue_privacy_incident_closure_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE v record; population jsonb; recipient jsonb; decision text;
BEGIN
  IF NEW.kind <> 'privacy' OR NEW.status <> 'closed' OR OLD.status = 'closed' THEN RETURN NEW; END IF;
  SELECT * INTO v FROM public.ue_governance_instrument_versions
    WHERE organization_id = NEW.organization_id AND instrument_kind = 'policy'
      AND instrument_key = 'privacy-notification.' || NEW.id::text AND approved_at IS NOT NULL
    ORDER BY version DESC LIMIT 1;
  IF NOT FOUND OR v.approved_by IS NULL OR v.approved_by = v.authored_by
    OR v.approved_by = NEW.privacy_review->>'reviewerUserId'
    OR v.approved_at > statement_timestamp()
    OR (v.content - ARRAY['schema','incidentId','review','requiredRecipients']) <> '{}'::jsonb
    OR v.content->>'schema' IS DISTINCT FROM 'ue.privacy-notification.v1'
    OR v.content->>'incidentId' IS DISTINCT FROM NEW.id::text
    OR v.content->'review' IS DISTINCT FROM NEW.privacy_review
    OR NOT EXISTS (SELECT 1 FROM public.ue_authority_approval_requests r
      JOIN public.ue_authority_approval_decisions d ON d.organization_id = r.organization_id AND d.approval_request_id = r.id
      WHERE r.organization_id = NEW.organization_id AND r.id = v.approval_request_id
        AND r.subject_type = 'instrument_version' AND r.subject_id = v.id AND r.status = 'satisfied'
        AND d.decision = 'approved' AND d.authority_line_user_id = v.approved_by AND d.approver_user_id <> v.authored_by AND d.approver_user_id <> NEW.privacy_review->>'reviewerUserId') THEN
    RAISE EXCEPTION 'UE_PRIVACY_NOTIFICATION_ASSESSMENT_REQUIRED' USING ERRCODE = '23514';
  END IF;
  population := v.content->'requiredRecipients';
  decision := NEW.privacy_review->>'decision';
  IF jsonb_typeof(population) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'UE_PRIVACY_NOTIFICATION_INVENTORY_INVALID' USING ERRCODE = '23514';
  END IF;
  IF jsonb_array_length(population) > 1000
    OR decision NOT IN ('notification_required', 'notification_not_required') OR decision IS NULL
    OR (decision = 'notification_required') IS DISTINCT FROM (jsonb_array_length(population) > 0)
    OR (SELECT count(*) FROM jsonb_array_elements(population)) <>
       (SELECT count(DISTINCT jsonb_build_array(r->>'recipientKind', r->>'recipientScope')) FROM jsonb_array_elements(population) r) THEN
    RAISE EXCEPTION 'UE_PRIVACY_NOTIFICATION_INVENTORY_INVALID' USING ERRCODE = '23514';
  END IF;
  FOR recipient IN SELECT * FROM jsonb_array_elements(population) LOOP
    IF jsonb_typeof(recipient) IS DISTINCT FROM 'object'
      OR (recipient - ARRAY['recipientKind','recipientScope']) <> '{}'::jsonb
      OR jsonb_typeof(recipient->'recipientKind') IS DISTINCT FROM 'string'
      OR jsonb_typeof(recipient->'recipientScope') IS DISTINCT FROM 'string'
      OR recipient->>'recipientKind' NOT IN ('supervisory_authority', 'affected_individuals', 'other_organization')
      OR length(btrim(recipient->>'recipientScope')) NOT BETWEEN 3 AND 500 THEN
      RAISE EXCEPTION 'UE_PRIVACY_NOTIFICATION_INVENTORY_INVALID' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.ue_privacy_incident_notices n
      WHERE n.organization_id = NEW.organization_id AND n.incident_id = NEW.id
        AND n.assessment_version_id = v.id
        AND n.recipient_kind = recipient->>'recipientKind' AND n.recipient_scope = recipient->>'recipientScope'
        AND n.approved_at IS NOT NULL AND n.approved_by <> n.prepared_by
        AND n.delivered_at IS NOT NULL AND n.failed_at IS NULL AND n.delivered_by IS NOT NULL
        AND length(btrim(n.delivery_method)) >= 3 AND length(btrim(n.delivery_evidence)) >= 10) THEN
      RAISE EXCEPTION 'UE_PRIVACY_INCIDENT_NOTICES_UNRESOLVED' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.ue_privacy_incident_notices n
    WHERE n.organization_id = NEW.organization_id AND n.incident_id = NEW.id AND n.delivered_at IS NULL AND n.failed_at IS NULL) THEN
    RAISE EXCEPTION 'UE_PRIVACY_INCIDENT_NOTICES_UNRESOLVED' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ue_privacy_incident_closure_guard() FROM PUBLIC, union_eyes_runtime, union_eyes_system;
