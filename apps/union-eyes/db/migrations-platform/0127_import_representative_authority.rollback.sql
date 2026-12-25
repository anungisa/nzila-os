-- Rollback of 0127 is refused once a representative was recorded with its authority instrument: that evidence is retained.
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.ue_ingestion_person_resolutions WHERE authority_ref IS NOT NULL) THEN
    RAISE EXCEPTION 'UE_INGESTION_REPRESENTATIVE_AUTHORITY_RETAINED';
  END IF;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS ue_ingestion_representative_authority_guard ON public.ue_ingestion_person_resolutions;
--> statement-breakpoint
DROP FUNCTION IF EXISTS public.ue_ingestion_representative_authority_guard();
--> statement-breakpoint
ALTER TABLE public.ue_ingestion_person_resolutions DROP CONSTRAINT ue_ingestion_person_resolutions_authority_ref_check;
--> statement-breakpoint
ALTER TABLE public.ue_ingestion_person_resolutions DROP COLUMN authority_kind, DROP COLUMN authority_ref;
