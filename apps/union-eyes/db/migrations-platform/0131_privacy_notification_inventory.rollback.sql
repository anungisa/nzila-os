-- Do not weaken adopted notification obligations.
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM public.ue_governance_instrument_versions WHERE instrument_key LIKE 'privacy-notification.%' AND approved_at IS NOT NULL)
    OR EXISTS (SELECT 1 FROM public.ue_privacy_incident_notices WHERE assessment_version_id IS NOT NULL) THEN
   RAISE EXCEPTION 'rollback 0131 refused: approved privacy notification assessments exist';
 END IF;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ue_privacy_incident_closure_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.kind = 'privacy' AND NEW.status = 'closed' AND OLD.status IS DISTINCT FROM 'closed'
     AND NEW.privacy_review->>'decision' IS DISTINCT FROM 'notification_not_required' THEN
    IF NEW.privacy_review->>'decision' IS DISTINCT FROM 'notification_required'
       OR NOT EXISTS (SELECT 1 FROM public.ue_privacy_incident_notices n WHERE n.organization_id = NEW.organization_id AND n.incident_id = NEW.id)
       OR EXISTS (SELECT 1 FROM public.ue_privacy_incident_notices n WHERE n.organization_id = NEW.organization_id AND n.incident_id = NEW.id
         AND n.delivered_at IS NULL AND n.failed_at IS NULL)
       OR EXISTS (SELECT 1 FROM public.ue_privacy_incident_notices n WHERE n.organization_id = NEW.organization_id AND n.incident_id = NEW.id
         AND NOT EXISTS (SELECT 1 FROM public.ue_privacy_incident_notices d WHERE d.organization_id = n.organization_id AND d.incident_id = n.incident_id
           AND d.recipient_kind = n.recipient_kind AND d.delivered_at IS NOT NULL)) THEN
      RAISE EXCEPTION 'UE_PRIVACY_INCIDENT_NOTICES_UNRESOLVED' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
ALTER TABLE public.ue_privacy_incident_notices DROP COLUMN assessment_version_id;
