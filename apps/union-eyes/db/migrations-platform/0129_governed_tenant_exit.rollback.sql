-- Rollback of 0129 is refused once any tenant exit programme exists: proposals, exports, receipts and revocations are retained evidence.
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.ue_tenant_exit_programmes) OR EXISTS (SELECT FROM public.ue_tenant_exit_export_parts) THEN
    RAISE EXCEPTION 'UE_TENANT_EXIT_EVIDENCE_RETAINED';
  END IF;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS ue_tenant_exit_export_part_guard ON public.ue_tenant_exit_export_parts;
--> statement-breakpoint
DROP TRIGGER IF EXISTS ue_tenant_exit_programme_guard ON public.ue_tenant_exit_programmes;
--> statement-breakpoint
DROP FUNCTION IF EXISTS public.ue_tenant_exit_export_part_guard();
--> statement-breakpoint
DROP FUNCTION IF EXISTS public.ue_tenant_exit_programme_guard();
--> statement-breakpoint
DROP TABLE IF EXISTS public.ue_tenant_exit_export_parts;
--> statement-breakpoint
DROP TABLE IF EXISTS public.ue_tenant_exit_programmes;
