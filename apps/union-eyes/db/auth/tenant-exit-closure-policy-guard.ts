/** New closure adoption is executable institutional authority. Historical adopted metadata stays immutable. */
import { compileGuardFunction, type PhysicalGuardContract } from './physical-guard-catalog'
export const EXIT_CLOSURE_POLICY_GUARD:PhysicalGuardContract={
 source:'apps/union-eyes/db/auth/tenant-exit-closure-policy-guard.ts',references:[],tables:['ue_governance_instrument_versions'],constraints:[],
 functions:[{name:'ue_exit_closure_policy_guard',args:'',returns:'trigger',language:'plpgsql',volatility:'v',path:'pg_catalog',callable:false,body:`
BEGIN
 IF NEW.instrument_key NOT LIKE 'exit-closure-plan.%' OR OLD.approved_at IS NOT NULL OR NEW.approved_at IS NULL THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ue_instrument:'||NEW.organization_id::text||':policy:'||NEW.instrument_key,0));
 IF NEW.instrument_kind<>'policy' OR NEW.content->>'schema' IS DISTINCT FROM 'ue.exit-closure-plan.v1'
  OR NEW.content->>'organizationId' IS DISTINCT FROM NEW.organization_id::text
  OR NEW.instrument_key IS DISTINCT FROM 'exit-closure-plan.'||(NEW.content->>'programmeId')
  OR NEW.content->>'initiatedBy' IS NULL OR NEW.approved_by IS NOT DISTINCT FROM NEW.content->>'initiatedBy'
  OR NOT EXISTS(SELECT FROM public.ue_authority_approval_requests r WHERE r.organization_id=OLD.organization_id AND r.id=OLD.approval_request_id
    AND r.subject_type='instrument_version' AND r.subject_id=OLD.id AND r.proposed_by=OLD.authored_by AND r.subject_author_id=OLD.authored_by
    AND r.status='satisfied' AND r.risk_class='critical' AND r.required_approvals>=2
    AND(SELECT count(DISTINCT person) FROM unnest(r.named_approver_ids) person)>=2
    AND NOT(OLD.authored_by=ANY(r.named_approver_ids)) AND NOT(NEW.content->>'initiatedBy'=ANY(r.named_approver_ids)))
  OR public.ue_instrument_approval_current(OLD.organization_id,OLD.id,NEW.approved_by::text) IS NOT TRUE THEN
  RAISE EXCEPTION 'EXIT_CLOSURE_CRITICAL_INDEPENDENT_APPROVAL_REQUIRED' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END;
`}],triggers:[{table_name:'ue_governance_instrument_versions',name:'ue_exit_closure_policy_guard',function_name:'ue_exit_closure_policy_guard',tgtype:19,tgdeferrable:false,tginitdeferred:false,args_hex:'',
 definition:'CREATE TRIGGER ue_exit_closure_policy_guard BEFORE UPDATE ON public.ue_governance_instrument_versions FOR EACH ROW EXECUTE FUNCTION public.ue_exit_closure_policy_guard();'}],
}
export function compileExitClosurePolicyGuardSql():string{return [...EXIT_CLOSURE_POLICY_GUARD.functions.flatMap(compileGuardFunction),
 'ALTER FUNCTION public.ue_exit_closure_policy_guard() OWNER TO ue_v2_owner;',...EXIT_CLOSURE_POLICY_GUARD.triggers.map(t=>t.definition)].join('\n')}
