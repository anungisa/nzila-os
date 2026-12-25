-- Rollback is permitted only before any durable custody or V2 ledger evidence exists.
-- No terminal failure, orphan or settled receipt may be deleted by rollback.
BEGIN;
DO $rollback$ BEGIN
 IF EXISTS(SELECT FROM public.audit_nar_prepared_settlements)
   OR EXISTS(SELECT FROM public.audit_records WHERE nar_v2_envelope IS NOT NULL OR nar_prepared_decision IS NOT NULL)
 THEN RAISE EXCEPTION 'NAR_PREPARED_CUSTODY_REQUIRES_RETAINED_FORWARD_RECOVERY'; END IF;
END $rollback$;
DROP TRIGGER audit_nar_prepared_ledger_guard ON public.audit_records;
DROP FUNCTION public.audit_nar_prepared_ledger_guard();
DROP TABLE public.audit_nar_prepared_settlements;
DROP FUNCTION public.audit_nar_prepared_guard();
ALTER TABLE public.audit_records DROP COLUMN nar_v2_envelope;
ALTER TABLE public.audit_records DROP COLUMN nar_prepared_decision;
COMMIT;
