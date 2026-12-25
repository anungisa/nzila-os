-- CR-25 prospective, UNREGISTERED rollback refusal contract.
-- Recovery history and producer custody cannot be erased to reverse an increment.
-- Even an unused installation needs the frozen predecessor's complete shared-reader
-- ACL/function/policy programme: these grants overlap queued-mail and case authority.
-- Do not guess that baseline or revoke another programme's live authority.
-- A reviewed canonical forward compensation is required; this file performs no DDL.
DO $proof_recovery_rollback$
BEGIN
  LOCK TABLE public.ue_decision_proof_obligations,
    public.ue_decision_proof_recovery_requests, public.ue_decision_proof_recovery_attempts,
    public.ue_decision_proof_attempt_events IN ACCESS EXCLUSIVE MODE;
  IF EXISTS(SELECT FROM public.ue_decision_proof_recovery_requests)
     OR EXISTS(SELECT FROM public.ue_decision_proof_recovery_attempts)
     OR EXISTS(SELECT FROM public.ue_decision_proof_attempt_events) THEN
    RAISE EXCEPTION 'UE_PROOF_RECOVERY_ROLLBACK_REFUSES_RETAINED_HISTORY';
  END IF;
  RAISE EXCEPTION 'UE_PROOF_RECOVERY_ROLLBACK_REQUIRES_FROZEN_PREDECESSOR_COMPENSATION';
END $proof_recovery_rollback$;
