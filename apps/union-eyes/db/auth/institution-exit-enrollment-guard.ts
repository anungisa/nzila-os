/** Isolated key delivery requires an exact independently adopted critical2
 * encryption enrollment. Old identity-only enrollments keep their semantics.
 */
export function compileInstitutionEnrollmentGuardSql(){return `
CREATE FUNCTION public.ue_exit_recipient_enrollment_guard() RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $enrollment$
BEGIN
 IF NEW.instrument_key NOT LIKE 'exit-transfer-enrollment.%' OR OLD.approved_at IS NOT NULL OR NEW.approved_at IS NULL OR NEW.content->'recipient'->'encryption' IS NULL THEN RETURN NEW;END IF;
 IF (NEW.instrument_kind<>'policy' OR NEW.content->>'schema' IS DISTINCT FROM 'ue.exit-transfer-enrollment.v1' OR NEW.content->>'organizationId' IS DISTINCT FROM NEW.organization_id::text
  OR NEW.instrument_key IS DISTINCT FROM 'exit-transfer-enrollment.'||(NEW.content->>'operationId') OR NEW.content->>'initiatedBy' IS NULL OR NEW.content->'recipient'->'encryption'->>'algorithm' IS DISTINCT FROM 'RSA-OAEP-256'
  OR NOT EXISTS(SELECT FROM public.ue_authority_approval_requests r WHERE r.organization_id=OLD.organization_id AND r.id=OLD.approval_request_id AND r.subject_type='instrument_version' AND r.subject_id=OLD.id AND r.proposed_by=OLD.authored_by AND r.subject_author_id=OLD.authored_by AND r.status='satisfied' AND r.risk_class='critical' AND r.required_approvals>=2 AND(SELECT count(DISTINCT person) FROM unnest(r.named_approver_ids) person)>=2 AND NOT(OLD.authored_by=ANY(r.named_approver_ids)) AND NOT(NEW.content->>'initiatedBy'=ANY(r.named_approver_ids)))
  OR public.ue_instrument_approval_current(OLD.organization_id,OLD.id,NEW.approved_by::text) IS NOT TRUE) IS NOT FALSE THEN RAISE EXCEPTION 'EXIT_RECIPIENT_KEY_CRITICAL_INDEPENDENT_APPROVAL_REQUIRED' USING ERRCODE='42501';END IF;
 RETURN NEW;
END;$enrollment$;
ALTER FUNCTION public.ue_exit_recipient_enrollment_guard() OWNER TO ue_v2_owner;
REVOKE ALL ON FUNCTION public.ue_exit_recipient_enrollment_guard() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
CREATE TRIGGER ue_exit_recipient_enrollment_guard BEFORE UPDATE ON public.ue_governance_instrument_versions FOR EACH ROW EXECUTE FUNCTION public.ue_exit_recipient_enrollment_guard();
`}
