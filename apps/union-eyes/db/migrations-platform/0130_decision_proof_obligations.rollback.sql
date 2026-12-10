DO $$
BEGIN
  PERFORM set_config('row_security', 'off', true);
  LOCK TABLE public.ue_decision_proof_obligations IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM public.ue_decision_proof_obligations) THEN
    RAISE EXCEPTION 'UE_DECISION_PROOF_OBLIGATION_ROLLBACK_REFUSES_RETAINED_ROWS';
  END IF;
  DROP TABLE public.ue_decision_proof_obligations;
  DROP FUNCTION public.ue_decision_proof_obligation_guard();
END $$;
