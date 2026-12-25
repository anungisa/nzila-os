DO $$
BEGIN
  PERFORM set_config('row_security', 'off', true);
  LOCK TABLE public.ue_historical_proof_census_state, public.ue_historical_proof_observations IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM public.ue_historical_proof_observations)
      OR EXISTS (SELECT 1 FROM public.ue_historical_proof_census_state WHERE completed_pages <> 0 OR lease_id IS NOT NULL) THEN
    RAISE EXCEPTION 'UE_HISTORICAL_CENSUS_ROLLBACK_REFUSES_RETAINED_PROGRESS';
  END IF;
  DROP TABLE public.ue_historical_proof_observations, public.ue_historical_proof_census_state;
  DROP FUNCTION public.ue_historical_proof_observation_guard(), public.ue_historical_proof_census_guard();
END $$;
