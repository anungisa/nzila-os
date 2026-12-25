import { EXIT_CLOSURE_EXECUTOR } from './institution-exit-closure-capability'
import {EXIT_DISPOSITION_DECLARE_SQL,EXIT_DISPOSITION_SETTLEMENT_SQL,EXIT_DISPOSITION_CURRENT_SQL} from './institution-exit-disposition-settlement'
import {RETENTION_DECISION_LOCK_PREFIX} from './retention-decision-fence'
/** Governed closure preserves every retained source/copy and its accepted
 * review obligation. It never records whole-estate disposal or erasure.
 */
export function compileExitClosureFinalizationSql(){const role=EXIT_CLOSURE_EXECUTOR;return `
GRANT UPDATE(phase,revoked_by,revoked_at,revocation,disposition_state,held_by) ON public.ue_tenant_exit_programmes TO ${role};
GRANT SELECT(id,organization_id,released_at,data_classes,resource_ids) ON public.ue_legal_holds TO ${role};
CREATE POLICY ue_exit_closure_holds ON public.ue_legal_holds FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),''));
GRANT SELECT(id,organization_id,delivered_at) ON public.ue_privacy_incident_notices TO ${role};
CREATE POLICY ue_exit_closure_notices ON public.ue_privacy_incident_notices FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),''));
GRANT SELECT(notice_id,organization_id,status,plan_version_id,plan_sha256,content_digest) ON public.ue_privacy_notice_deliveries TO ${role};
CREATE POLICY ue_exit_closure_notice_receipts ON public.ue_privacy_notice_deliveries FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),''));
GRANT SELECT(decision_id,organization_id,claim_id,operation,status,finished_at,audit_record_id,envelope_sha256) ON public.ue_decision_proof_obligations TO ${role};
CREATE POLICY ue_exit_closure_proof_census ON public.ue_decision_proof_obligations FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),''));
GRANT SELECT(claim_id,organization_id,metadata) ON public.claims TO ${role};
CREATE POLICY ue_exit_closure_legacy_proof_census ON public.claims FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),''));
CREATE POLICY ue_exit_closure_residual_sources ON public.ue_governance_instrument_versions FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),'') AND instrument_kind='policy' AND(instrument_key IN('information-inventory','retention','exit-portability.'||NULLIF(current_setting('ue.exit_closure_programme',true),'')) OR instrument_key LIKE 'retention-obligation.%'));
GRANT SELECT(organization_id,programme_id,created_at,relations) ON public.ue_tenant_exit_source_freezes TO ${role};
CREATE POLICY ue_exit_closure_disposition_freeze ON public.ue_tenant_exit_source_freezes FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),'') AND programme_id::text=NULLIF(current_setting('ue.exit_closure_programme',true),''));
GRANT CREATE ON SCHEMA public TO ${role};
CREATE FUNCTION public.ue_exit_residual_settlements(row_org uuid,programme uuid,operation uuid,nonce uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $settlements$
DECLARE cap record;plan record;obligation jsonb;receipt jsonb;receipts jsonb:='[]'::jsonb;prior_org text:=current_setting('ue.exit_closure_org',true);prior_programme text:=current_setting('ue.exit_closure_programme',true);prior_disposition text:=current_setting('ue.exit_closure_disposition_version',true);prior_requests text:=current_setting('ue.exit_closure_requests',true);${EXIT_DISPOSITION_DECLARE_SQL}
BEGIN
 IF public.ue_exit_closure_invocation_valid(row_org,programme,operation,nonce,true) IS NOT TRUE THEN RAISE EXCEPTION 'EXIT_RESIDUAL_PREBOUND_INVOCATION_REQUIRED';END IF;
 IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN RAISE EXCEPTION 'EXIT_DISPOSITION_READ_COMMITTED_REQUIRED' USING ERRCODE='40001';END IF;
 IF pg_try_advisory_xact_lock(hashtextextended('${RETENTION_DECISION_LOCK_PREFIX}'||row_org::text,0)) IS NOT TRUE THEN RAISE EXCEPTION 'EXIT_RETENTION_GATE_BUSY' USING ERRCODE='40001';END IF;
 PERFORM set_config('ue.exit_closure_org',row_org::text,true);PERFORM set_config('ue.exit_closure_programme',programme::text,true);
 SELECT closure_version_id,closure_sha256,outcome INTO cap FROM public.ue_tenant_exit_closure_capabilities WHERE organization_id=row_org AND programme_id=programme AND operation_id=operation;
 SELECT id,content,content_sha256,approved_at,authored_by,approved_by,approval_request_id INTO plan FROM public.ue_governance_instrument_versions WHERE organization_id=row_org AND instrument_kind='policy' AND instrument_key='exit-closure-plan.'||programme::text AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1;
 IF (NOT FOUND OR plan.id<>cap.closure_version_id OR plan.content_sha256<>cap.closure_sha256 OR plan.content->>'state'<>'active' OR(plan.content->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000) IS NOT FALSE THEN RAISE EXCEPTION 'EXIT_RESIDUAL_CURRENT_PLAN_REQUIRED';END IF;
 -- Reuse only closed source readback from this exact nonce/mint-XID. The
 -- actor's membership is intentionally ended later in the same transaction.
 -- All source rows, policies, principal and retention fences stay locked.
 IF cap.outcome ? 'sourceVerifiedSettlements' THEN
  FOR obligation IN SELECT value FROM jsonb_array_elements(plan.content->'residualObligations') value WHERE value->>'kind'='disposition' AND value->>'handling'='settle_before_termination' LOOP
${EXIT_DISPOSITION_CURRENT_SQL}
  END LOOP;
  IF EXISTS(SELECT FROM jsonb_array_elements(coalesce(plan.content->'providerDispositionAttestations','[]'::jsonb)) a WHERE(a->>'expiresAt')::timestamptz<=clock_timestamp()) THEN RAISE EXCEPTION 'EXIT_CLOSURE_ATTESTATION_EXPIRED';END IF;
  IF EXISTS(SELECT FROM jsonb_array_elements(cap.outcome->'sourceVerifiedSettlements') settlement CROSS JOIN LATERAL jsonb_array_elements(coalesce(settlement->'receipt'->'effects','[]'::jsonb)) effect
    JOIN public.ue_legal_holds h ON h.organization_id=row_org AND h.released_at IS NULL
      AND EXISTS(SELECT FROM jsonb_array_elements_text(effect->'holdDataClasses') c WHERE c=ANY(h.data_classes))
      AND(h.resource_ids IS NULL OR EXISTS(SELECT FROM jsonb_array_elements_text(effect->'holdResourceIds') r WHERE r::uuid=ANY(h.resource_ids)))) THEN RAISE EXCEPTION 'EXIT_CLOSURE_DISPOSITION_HELD_OR_SOURCE_CHANGED';END IF;
  PERFORM set_config('ue.exit_closure_org',coalesce(prior_org,''),true);PERFORM set_config('ue.exit_closure_programme',coalesce(prior_programme,''),true);PERFORM set_config('ue.exit_closure_disposition_version',coalesce(prior_disposition,''),true);PERFORM set_config('ue.exit_closure_requests',coalesce(prior_requests,''),true);
  RETURN cap.outcome->'sourceVerifiedSettlements';
 END IF;
 FOR obligation IN SELECT value FROM jsonb_array_elements(plan.content->'residualObligations') value WHERE value->>'handling'='settle_before_termination' ORDER BY CASE value->>'kind' WHEN 'legal_hold' THEN 0 WHEN 'privacy_notice' THEN 1 WHEN 'decision_proof' THEN 2 ELSE 3 END,value->>'obligationId' LOOP
  receipt:=NULL;
  IF obligation->>'kind'='legal_hold' THEN
   SELECT jsonb_build_object('releasedAt',released_at) INTO receipt FROM public.ue_legal_holds WHERE organization_id=row_org AND id=(obligation->>'recordId')::uuid AND released_at IS NOT NULL AND released_at<=clock_timestamp();
   IF receipt IS NULL THEN RAISE EXCEPTION 'EXIT_CLOSURE_HOLD_RELEASE_RECEIPT_REQUIRED';END IF;
  ELSIF obligation->>'kind'='privacy_notice' THEN
   SELECT jsonb_build_object('planVersionId',plan_version_id,'planSha256',plan_sha256,'contentDigest',content_digest) INTO receipt FROM public.ue_privacy_notice_deliveries WHERE organization_id=row_org AND notice_id=(obligation->>'recordId')::uuid AND status='verified';
   IF receipt IS NULL THEN RAISE EXCEPTION 'EXIT_CLOSURE_VERIFIED_NOTICE_REQUIRED';END IF;
  ELSIF obligation->>'kind'='decision_proof' THEN
   SELECT jsonb_build_object('auditRecordId',audit_record_id,'envelopeSha256',envelope_sha256,'finishedAt',finished_at) INTO receipt FROM public.ue_decision_proof_obligations WHERE organization_id=row_org AND decision_id=(obligation->>'recordId')::uuid AND status='settled' AND audit_record_id IS NOT NULL AND finished_at<=clock_timestamp();
   IF receipt IS NULL THEN RAISE EXCEPTION 'EXIT_CLOSURE_EXACT_PROOF_SETTLEMENT_REQUIRED';END IF;
  ELSIF obligation->>'kind'='disposition' THEN
${EXIT_DISPOSITION_SETTLEMENT_SQL}
  ELSE RAISE EXCEPTION 'EXIT_CLOSURE_RESIDUAL_SETTLEMENT_ADAPTER_REQUIRED';END IF;
  receipts:=receipts||jsonb_build_array(jsonb_build_object('obligationId',obligation->>'obligationId','kind',obligation->>'kind','recordId',obligation->>'recordId','sourceVerified',true,'receipt',receipt));
 END LOOP;
 UPDATE public.ue_tenant_exit_closure_capabilities SET outcome=coalesce(outcome,'{}'::jsonb)||jsonb_build_object('sourceVerifiedSettlements',receipts) WHERE organization_id=row_org AND programme_id=programme AND operation_id=operation;
 PERFORM set_config('ue.exit_closure_org',coalesce(prior_org,''),true);PERFORM set_config('ue.exit_closure_programme',coalesce(prior_programme,''),true);PERFORM set_config('ue.exit_closure_disposition_version',coalesce(prior_disposition,''),true);PERFORM set_config('ue.exit_closure_requests',coalesce(prior_requests,''),true);RETURN receipts;
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.exit_closure_org',coalesce(prior_org,''),true);PERFORM set_config('ue.exit_closure_programme',coalesce(prior_programme,''),true);PERFORM set_config('ue.exit_closure_disposition_version',coalesce(prior_disposition,''),true);PERFORM set_config('ue.exit_closure_requests',coalesce(prior_requests,''),true);RAISE;
END;$settlements$;
ALTER FUNCTION public.ue_exit_residual_settlements(uuid,uuid,uuid,uuid) OWNER TO ${role};
REVOKE ALL ON FUNCTION public.ue_exit_residual_settlements(uuid,uuid,uuid,uuid) FROM PUBLIC,union_eyes_runtime,union_eyes_system;
GRANT EXECUTE ON FUNCTION public.ue_exit_residual_settlements(uuid,uuid,uuid,uuid) TO union_eyes_runtime;
CREATE FUNCTION public.ue_exit_complete_institution_closure(row_org uuid,programme uuid,operation uuid,nonce uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $complete$
DECLARE cap record;plan record;inventory record;retention record;schedule record;obligation jsonb;copy jsonb;hold_ids uuid[];open_notices uuid[];proof_count integer;settlements jsonb;prior_org text:=current_setting('ue.exit_closure_org',true);prior_programme text:=current_setting('ue.exit_closure_programme',true);report jsonb;
BEGIN
 IF public.ue_exit_closure_invocation_valid(row_org,programme,operation,nonce,true) IS NOT TRUE THEN RAISE EXCEPTION 'EXIT_CLOSURE_PREBOUND_FINALIZATION_REQUIRED';END IF;
 SELECT * INTO cap FROM public.ue_tenant_exit_closure_capabilities WHERE organization_id=row_org AND programme_id=programme AND operation_id=operation FOR UPDATE;
 IF cap.consumed_at IS NULL OR cap.outcome->>'allAccessEnded' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'EXIT_CLOSURE_ACTUAL_ACCESS_READBACK_REQUIRED';END IF;
 PERFORM set_config('ue.exit_closure_org',row_org::text,true);PERFORM set_config('ue.exit_closure_programme',programme::text,true);
 SELECT id,content,content_sha256 INTO plan FROM public.ue_governance_instrument_versions WHERE organization_id=row_org AND instrument_kind='policy' AND instrument_key='exit-closure-plan.'||programme::text AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1;
 IF (NOT FOUND OR plan.id<>cap.closure_version_id OR plan.content_sha256<>cap.closure_sha256 OR plan.content->>'state'<>'active' OR(plan.content->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000) IS NOT FALSE THEN RAISE EXCEPTION 'EXIT_CLOSURE_PLAN_CHANGED';END IF;
 settlements:=public.ue_exit_residual_settlements(row_org,programme,operation,nonce);
 FOR obligation IN SELECT value FROM jsonb_array_elements(plan.content->'residualObligations') value LOOP
  IF obligation->>'handling'='retain_and_review' THEN
   IF(obligation->>'reviewAt')::bigint<=extract(epoch FROM clock_timestamp())*1000 OR NOT EXISTS(SELECT FROM public.ue_tenant_exit_lifecycle_events e WHERE e.organization_id=row_org AND e.programme_id=programme AND e.event_type='custody_accepted' AND e.actor_user_id=obligation->>'responsiblePrincipalId' AND e.payload->>'obligationId'=obligation->>'obligationId' AND e.payload->>'closureVersionId'=plan.id::text AND e.payload->>'closureSha256'=plan.content_sha256) THEN RAISE EXCEPTION 'EXIT_CLOSURE_ACTUAL_CUSTODY_ACCEPTANCE_REQUIRED';END IF;
  END IF;
 END LOOP;
 SELECT id,content,content_sha256 INTO inventory FROM public.ue_governance_instrument_versions WHERE organization_id=row_org AND instrument_kind='policy' AND instrument_key='information-inventory' AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1;
 IF (NOT FOUND OR inventory.id::text<>plan.content->'informationInventory'->>'versionId' OR inventory.content_sha256<>plan.content->'informationInventory'->>'contentSha256') IS NOT FALSE THEN RAISE EXCEPTION 'EXIT_CLOSURE_INVENTORY_CHANGED';END IF;
 FOR copy IN SELECT item FROM jsonb_array_elements(inventory.content->'classes') classes CROSS JOIN LATERAL jsonb_array_elements(classes->'copies') item LOOP
  IF NOT EXISTS(SELECT FROM jsonb_array_elements(plan.content->'residualObligations') value WHERE value->>'kind'='contractual_continuity' AND value->>'handling'='retain_and_review' AND value->>'recordId'=copy->>'copyId' AND value->'authority'->>'versionId'=inventory.id::text AND value->'authority'->>'contentSha256'=inventory.content_sha256) THEN RAISE EXCEPTION 'EXIT_CLOSURE_EVERY_COPY_CUSTODY_REQUIRED';END IF;
 END LOOP;
 SELECT value INTO obligation FROM jsonb_array_elements(plan.content->'residualObligations') value WHERE value->>'kind'='retention' AND value->>'handling'='retain_and_review';
 IF obligation IS NULL OR(SELECT count(*) FROM jsonb_array_elements(plan.content->'residualObligations') value WHERE value->>'kind'='retention' AND value->>'handling'='retain_and_review')<>1 THEN RAISE EXCEPTION 'EXIT_CLOSURE_EXACT_RETENTION_OBLIGATION_REQUIRED';END IF;
 SELECT id,content,content_sha256 INTO retention FROM public.ue_governance_instrument_versions WHERE organization_id=row_org AND instrument_kind='policy' AND instrument_key='retention-obligation.'||(obligation->>'recordId') AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1;
 IF (NOT FOUND OR retention.id::text<>obligation->'authority'->>'versionId' OR retention.content_sha256<>obligation->'authority'->>'contentSha256' OR retention.content->>'state'<>'active' OR(retention.content->>'expiresAt')::timestamptz<=clock_timestamp() OR retention.content->'informationInventory'->>'versionId'<>inventory.id::text OR retention.content->'informationInventory'->>'contentSha256'<>inventory.content_sha256 OR retention.content->'exitScope'->>'programmeId' IS DISTINCT FROM programme::text) IS NOT FALSE THEN RAISE EXCEPTION 'EXIT_CLOSURE_RETENTION_CURRENT_ADOPTION_REQUIRED';END IF;
 SELECT id,content_sha256 INTO schedule FROM public.ue_governance_instrument_versions WHERE organization_id=row_org AND instrument_kind='policy' AND instrument_key='retention' AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1;
 IF (NOT FOUND OR schedule.id::text<>retention.content->'retentionPolicy'->>'versionId' OR schedule.content_sha256<>retention.content->'retentionPolicy'->>'contentSha256' OR EXISTS(SELECT FROM jsonb_array_elements(retention.content->'classes') value WHERE(value->>'reviewAt')::timestamptz<=clock_timestamp())) IS NOT FALSE THEN RAISE EXCEPTION 'EXIT_CLOSURE_RETENTION_POLICY_CHANGED';END IF;
 SELECT array_agg(id ORDER BY id) INTO hold_ids FROM public.ue_legal_holds WHERE organization_id=row_org AND released_at IS NULL;
 IF cardinality(hold_ids)>500 OR EXISTS(SELECT FROM unnest(hold_ids) id WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(plan.content->'residualObligations') value WHERE value->>'kind'='legal_hold' AND value->>'handling'='retain_and_review' AND value->>'recordId'=id::text)) THEN RAISE EXCEPTION 'EXIT_CLOSURE_LIVE_HOLD_CUSTODY_REQUIRED';END IF;
 SELECT array_agg(n.id ORDER BY n.id) INTO open_notices FROM public.ue_privacy_incident_notices n WHERE n.organization_id=row_org AND NOT EXISTS(SELECT FROM public.ue_privacy_notice_deliveries d WHERE d.organization_id=row_org AND d.notice_id=n.id AND d.status='verified');
 IF cardinality(open_notices)>500 OR EXISTS(SELECT FROM unnest(open_notices) id WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(plan.content->'residualObligations') value WHERE value->>'kind'='privacy_notice' AND value->>'handling'='retain_and_review' AND value->>'recordId'=id::text)) THEN RAISE EXCEPTION 'EXIT_CLOSURE_NOTICE_CONTINUITY_REQUIRED';END IF;
 SELECT count(*)::integer INTO proof_count FROM public.ue_decision_proof_obligations WHERE organization_id=row_org AND status<>'settled';
 IF proof_count<>0 OR EXISTS(SELECT FROM public.claims c CROSS JOIN(VALUES('intake','decision_proof'),('escalation','escalationDecisionProof')) source(kind,key) WHERE c.organization_id=row_org AND c.metadata?source.key AND NOT EXISTS(SELECT FROM public.ue_decision_proof_obligations o WHERE o.organization_id=row_org AND o.claim_id=c.claim_id AND o.operation=source.kind)) THEN RAISE EXCEPTION 'EXIT_CLOSURE_PROOF_SETTLEMENT_REQUIRED';END IF;
 report:=cap.outcome||jsonb_build_object('retainedContinuityVerified',true,'residualReconciliationVerified',true,'residualClosureVerified',true,'wholePopulationVerified',false,'closureVersionId',plan.id,'closureSha256',plan.content_sha256,'retentionVersionId',retention.id,'retentionSha256',retention.content_sha256,'retainedObligations',(SELECT coalesce(jsonb_agg(value),'[]'::jsonb) FROM jsonb_array_elements(plan.content->'residualObligations') value WHERE value->>'handling'='retain_and_review'),'settledObligations',settlements,'liveLegalHolds',coalesce(to_jsonb(hold_ids),'[]'::jsonb),'continuingNotices',coalesce(to_jsonb(open_notices),'[]'::jsonb),'disposalAuthorized',false,'cryptographicErasure',false);
 UPDATE public.ue_tenant_exit_closure_capabilities SET outcome=report WHERE id=cap.id;
 UPDATE public.ue_tenant_exit_programmes SET phase='access_revoked',revoked_by=cap.actor_user_id,revoked_at=clock_timestamp(),revocation=report,disposition_state=CASE WHEN hold_ids IS NULL THEN 'authorized' ELSE 'held' END,held_by=hold_ids WHERE organization_id=row_org AND id=programme AND phase='delivered';
 PERFORM set_config('ue.exit_closure_org',coalesce(prior_org,''),true);PERFORM set_config('ue.exit_closure_programme',coalesce(prior_programme,''),true);RETURN report;
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.exit_closure_org',coalesce(prior_org,''),true);PERFORM set_config('ue.exit_closure_programme',coalesce(prior_programme,''),true);RAISE;
END;$complete$;
ALTER FUNCTION public.ue_exit_complete_institution_closure(uuid,uuid,uuid,uuid) OWNER TO ${role};
REVOKE ALL ON FUNCTION public.ue_exit_complete_institution_closure(uuid,uuid,uuid,uuid) FROM PUBLIC,union_eyes_runtime,union_eyes_system;
GRANT EXECUTE ON FUNCTION public.ue_exit_complete_institution_closure(uuid,uuid,uuid,uuid) TO union_eyes_runtime;
CREATE FUNCTION public.ue_exit_stage_consumption_guard() RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $stage$
DECLARE rowdata jsonb:=to_jsonb(NEW);programme uuid;row_org uuid:=(rowdata->>'organization_id')::uuid;
BEGIN
 IF TG_TABLE_NAME='ue_tenant_exit_export_parts' THEN
  IF TG_OP='INSERT' AND public.ue_tenant_exit_current_authority(row_org,(rowdata->>'programme_id')::uuid,NULL) IS NOT TRUE THEN RAISE EXCEPTION 'EXIT_PART_CURRENT_CRITICAL_AUTHORITY_REQUIRED';END IF;RETURN NEW;
 END IF;
 IF TG_OP<>'UPDATE' OR NEW.phase IS NOT DISTINCT FROM OLD.phase THEN RETURN NEW;END IF;
 IF NEW.phase='cancelled' THEN RETURN NEW;
 ELSIF NEW.phase='access_revoked' THEN
  IF NOT EXISTS(SELECT FROM public.ue_tenant_exit_closure_capabilities cap WHERE cap.organization_id=row_org AND cap.programme_id=NEW.id AND cap.actor_user_id=NULLIF(current_setting('app.current_user_id',true),'') AND cap.mint_xid=pg_current_xact_id()::text AND cap.expires_at>clock_timestamp() AND cap.consumed_at IS NOT NULL AND cap.outcome->>'allAccessEnded'='true' AND cap.outcome->>'retainedContinuityVerified'='true' AND cap.outcome->>'residualReconciliationVerified'='true' AND cap.outcome->>'disposalAuthorized'='false' AND cap.outcome=NEW.revocation) THEN RAISE EXCEPTION 'EXIT_CURRENT_PREBOUND_CLOSURE_READBACK_REQUIRED';END IF;
 ELSIF public.ue_tenant_exit_current_authority(row_org,NEW.id,NULL) IS NOT TRUE THEN RAISE EXCEPTION 'EXIT_STAGE_CURRENT_CRITICAL_AUTHORITY_REQUIRED';END IF;
 RETURN NEW;
END;$stage$;
ALTER FUNCTION public.ue_exit_stage_consumption_guard() OWNER TO ue_v2_owner;
REVOKE ALL ON FUNCTION public.ue_exit_stage_consumption_guard() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
CREATE TRIGGER zz_ue_exit_stage_consumption BEFORE INSERT OR UPDATE ON public.ue_tenant_exit_programmes FOR EACH ROW EXECUTE FUNCTION public.ue_exit_stage_consumption_guard();
CREATE TRIGGER zz_ue_exit_stage_consumption BEFORE INSERT ON public.ue_tenant_exit_export_parts FOR EACH ROW EXECUTE FUNCTION public.ue_exit_stage_consumption_guard();
REVOKE CREATE ON SCHEMA public FROM ${role};
`}
