-- CR-19/22: pair with platform 0130 on a qualified canonical parent.
-- A GUC match in the enrollment policy is not a verified business session.
CREATE POLICY "ue_v2_verified_business_session" ON public."ue_decision_proof_obligations"
  AS RESTRICTIVE FOR ALL TO union_eyes_runtime
  USING ((SELECT user_management.auth_business_org_authorized(NULLIF(current_setting('app.current_org_id',true),'')::uuid,NULL::text[])))
  WITH CHECK ((SELECT user_management.auth_business_org_authorized(NULLIF(current_setting('app.current_org_id',true),'')::uuid,NULL::text[])));
