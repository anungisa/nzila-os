-- Imported representatives stand on governed authority (UEQ-MIG-06 C3; platform 0098, 0124). A representative recorded as
-- holding a current mandate must name the instrument that gives it: an active steward appointment approved through the
-- authority kernel (its satisfied approval request) and in term today, or a live executive-office mandate, held by that same
-- person in that same organization. Membership capacity alone, a historical position, the import data or an administrator's
-- role is never enough. Checked again here, at insert, whoever writes; earlier rows keep their recorded basis.
ALTER TABLE public.ue_ingestion_person_resolutions ADD COLUMN authority_kind varchar(20), ADD COLUMN authority_ref uuid;
--> statement-breakpoint
ALTER TABLE public.ue_ingestion_person_resolutions ADD CONSTRAINT ue_ingestion_person_resolutions_authority_ref_check CHECK (
  (authority_kind IS NULL) = (authority_ref IS NULL)
  AND (authority_kind IS NULL OR (person_role = 'representative' AND authority_basis = 'current_mandate'
    AND authority_kind IN ('steward_appointment', 'office_mandate'))));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ue_ingestion_representative_authority_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.authority_basis IS DISTINCT FROM 'current_mandate' THEN RETURN NEW; END IF;
  IF NEW.authority_kind = 'steward_appointment' AND EXISTS (
    SELECT 1 FROM public.steward_assignments s
      JOIN public.ue_authority_approval_requests r
        ON r.organization_id = s.organization_id AND r.subject_type = 'steward_appointment' AND r.subject_id = s.id
       AND r.status = 'satisfied' AND s.appointed_by = 'approval_request:' || r.id::text
     WHERE s.id = NEW.authority_ref AND s.organization_id = NEW.organization_id AND s.steward_id = NEW.user_id
       AND s.status = 'active' AND s.start_date <= current_date AND (s.end_date IS NULL OR s.end_date >= current_date)) THEN
    RETURN NEW;
  END IF;
  IF NEW.authority_kind = 'office_mandate' AND EXISTS (
    SELECT 1 FROM public.ue_authority_mandates m
     WHERE m.id = NEW.authority_ref AND m.organization_id = NEW.organization_id AND m.principal_user_id = NEW.user_id
       AND m.kind = 'executive_office' AND m.status = 'active' AND m.revoked_at IS NULL
       AND m.effective_at <= clock_timestamp() AND (m.expires_at IS NULL OR m.expires_at > clock_timestamp())
       AND (NOT m.requires_acceptance OR EXISTS (SELECT 1 FROM public.ue_authority_acceptances a
         WHERE a.organization_id = m.organization_id AND a.instrument_type = 'mandate' AND a.instrument_id = m.id))) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'UE_INGESTION_REPRESENTATIVE_AUTHORITY_REQUIRED' USING ERRCODE = '42501';
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS ue_ingestion_representative_authority_guard ON public.ue_ingestion_person_resolutions;
--> statement-breakpoint
CREATE TRIGGER ue_ingestion_representative_authority_guard BEFORE INSERT ON public.ue_ingestion_person_resolutions
  FOR EACH ROW EXECUTE FUNCTION public.ue_ingestion_representative_authority_guard();
