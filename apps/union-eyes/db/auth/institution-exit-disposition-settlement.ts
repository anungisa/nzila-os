/** Fragment of the existing prebound closure reader. It performs no disposal:
 * every named effect must already have an immutable source receipt. Primary
 * replay rechecks the exact current row without creating a new receipt; provider
 * absence remains exact-version evidence, never whole-estate erasure.
 */
export const EXIT_DISPOSITION_DECLARE_SQL=`disposition record;target jsonb;stored record;material jsonb;attestation jsonb;effects jsonb;target_count integer;`
export const EXIT_DISPOSITION_CURRENT_SQL=`
 SELECT id,content,content_sha256,approved_at,authored_by,approved_by,approval_request_id INTO disposition FROM public.ue_governance_instrument_versions
  WHERE organization_id=row_org AND instrument_kind='policy' AND instrument_key='retention-obligation.'||(obligation->>'recordId') AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1;
 IF (NOT FOUND OR disposition.id::text IS DISTINCT FROM obligation->'authority'->>'versionId'
  OR disposition.content_sha256 IS DISTINCT FROM obligation->'authority'->>'contentSha256'
  OR disposition.content->>'schema' IS DISTINCT FROM 'ue.retention-obligation.v1' OR disposition.content->>'state' IS DISTINCT FROM 'active'
  OR disposition.content->>'organizationId' IS DISTINCT FROM row_org::text OR disposition.content->'exitScope'->>'programmeId' IS DISTINCT FROM programme::text
  OR NOT EXISTS(SELECT FROM public.ue_governance_instrument_versions v WHERE v.organization_id=row_org AND v.id::text=disposition.content->'exitScope'->>'classificationVersionId'
    AND v.instrument_kind='policy' AND v.instrument_key='exit-portability.'||programme::text AND v.content_sha256=disposition.content->'exitScope'->>'classificationSha256'
    AND v.version=(SELECT max(c.version) FROM public.ue_governance_instrument_versions c WHERE c.organization_id=row_org AND c.instrument_kind='policy' AND c.instrument_key=v.instrument_key AND c.approved_at IS NOT NULL)
    AND v.content->>'state'='active' AND(v.content->>'expiresAt')::bigint>extract(epoch FROM clock_timestamp())*1000
    AND v.content->>'catalogueSha256'=disposition.content->>'catalogueSha256' AND v.content->'informationInventory'=disposition.content->'informationInventory')
  OR (disposition.content->>'validFrom')::timestamptz>clock_timestamp() OR (disposition.content->>'expiresAt')::timestamptz<=clock_timestamp()
  OR EXISTS(SELECT FROM jsonb_array_elements(disposition.content->'classes') c WHERE(c->>'reviewAt')::timestamptz<=clock_timestamp()) OR NOT EXISTS(SELECT FROM public.ue_governance_instrument_versions p WHERE p.organization_id=row_org AND p.instrument_kind='policy' AND p.instrument_key='retention' AND p.id::text=disposition.content->'retentionPolicy'->>'versionId' AND p.content_sha256=disposition.content->'retentionPolicy'->>'contentSha256' AND p.approved_at IS NOT NULL AND p.version=(SELECT max(v.version) FROM public.ue_governance_instrument_versions v WHERE v.organization_id=row_org AND v.instrument_kind='policy' AND v.instrument_key='retention' AND v.approved_at IS NOT NULL) AND NOT EXISTS(SELECT FROM jsonb_array_elements(disposition.content->'classes') c WHERE(c->>'retainDays')::integer IS DISTINCT FROM(p.content->'classes'->(c->>'dataClass')->>'retainDays')::integer))
 OR NOT EXISTS(SELECT FROM public.ue_governance_instrument_versions p WHERE p.organization_id=row_org AND p.instrument_kind='policy' AND p.instrument_key='information-inventory' AND p.id::text=disposition.content->'informationInventory'->>'versionId' AND p.content_sha256=disposition.content->'informationInventory'->>'contentSha256' AND p.approved_at IS NOT NULL AND p.version=(SELECT max(v.version) FROM public.ue_governance_instrument_versions v WHERE v.organization_id=row_org AND v.instrument_kind='policy' AND v.instrument_key='information-inventory' AND v.approved_at IS NOT NULL))
) IS NOT FALSE
 THEN RAISE EXCEPTION 'EXIT_CLOSURE_CURRENT_DISPOSITION_AUTHORITY_REQUIRED';END IF;
`
export const EXIT_DISPOSITION_SETTLEMENT_SQL=`${EXIT_DISPOSITION_CURRENT_SQL}
 IF public.ue_adopted_critical_instrument_current(row_org,disposition.id,NULL) IS NOT TRUE OR public.ue_exit_classification_current(row_org,(disposition.content->'exitScope'->>'classificationVersionId')::uuid,NULL) IS NOT TRUE THEN RAISE EXCEPTION 'EXIT_CLOSURE_CURRENT_DISPOSITION_AUTHORITY_REQUIRED';END IF;
 PERFORM set_config('ue.exit_closure_disposition_version',disposition.id::text,true);
 PERFORM set_config('ue.exit_closure_requests',ARRAY[plan.approval_request_id,disposition.approval_request_id]::text,true);
 effects:='[]'::jsonb;target_count:=0;
 FOR target IN SELECT value FROM jsonb_array_elements(coalesce(disposition.content->'primaryTargets','[]'::jsonb)||coalesce(disposition.content->'copyTargets','[]'::jsonb)) value LOOP
  target_count:=target_count+1;
  IF(target_count>100 OR target->>'effect' NOT IN('redact_content','delete_owned_version') OR(target ? 'adapter' AND target->>'adapter' NOT IN('azure_document_version_v1','knowledge_base_case_search_v1')) OR(target->>'adapter' IS NOT DISTINCT FROM 'azure_document_version_v1' AND target->>'effect' IS DISTINCT FROM 'delete_owned_version')) IS NOT FALSE THEN RAISE EXCEPTION 'EXIT_CLOSURE_EXACT_DISPOSITION_TARGET_REQUIRED';END IF;
  IF target->>'adapter'='azure_document_version_v1' THEN
   material:=public.ue_document_copy_material(row_org,disposition.id,disposition.content_sha256,(target->>'resourceId')::uuid);
   IF (material->>'versionId' IS DISTINCT FROM target->>'resourceId' OR material->>'documentId' IS DISTINCT FROM target->>'documentId'
    OR material->>'custodyId' IS DISTINCT FROM target->>'custodyReceiptId' OR material->>'custodySha256' IS DISTINCT FROM target->>'custodySha256'
    OR material->>'sourceSha256' IS DISTINCT FROM target->>'sourceSha256' OR material->>'held' IS DISTINCT FROM 'false'
    OR material->>'documentProtected' IS DISTINCT FROM 'false' OR material->>'documentType' IS NOT DISTINCT FROM 'member_submission'
    OR material->>'status' NOT IN('archived','deleted')
    OR(material->>'anchor')::timestamptz>clock_timestamp()-make_interval(days=>(SELECT(c->>'retainDays')::integer FROM jsonb_array_elements(disposition.content->'classes') c WHERE c->>'dataClass'='document'))) IS NOT FALSE
   THEN RAISE EXCEPTION 'EXIT_CLOSURE_DISPOSITION_HELD_OR_SOURCE_CHANGED';END IF;
   SELECT value INTO attestation FROM jsonb_array_elements(coalesce(plan.content->'providerDispositionAttestations','[]'::jsonb)) value
    WHERE value->>'copyId'=target->>'copyId' AND value->>'resourceId'=target->>'resourceId';
   IF((SELECT count(*) FROM jsonb_array_elements(coalesce(plan.content->'providerDispositionAttestations','[]'::jsonb)) value WHERE value->>'copyId'=target->>'copyId' AND value->>'resourceId'=target->>'resourceId')<>1 OR attestation IS NULL OR attestation->>'retentionObligationId' IS DISTINCT FROM obligation->>'recordId' OR attestation->>'retentionPlanVersionId' IS DISTINCT FROM disposition.id::text OR attestation->>'retentionPlanSha256' IS DISTINCT FROM disposition.content_sha256 OR attestation->>'documentId' IS DISTINCT FROM target->>'documentId'
    OR attestation->>'custodyReceiptId' IS DISTINCT FROM target->>'custodyReceiptId' OR attestation->>'sourceSha256' IS DISTINCT FROM target->>'sourceSha256'
    OR attestation->>'custodySha256' IS DISTINCT FROM target->>'custodySha256' OR attestation->'providerReceipt' IS DISTINCT FROM material->'receipt'
    OR attestation->>'outcome' IS DISTINCT FROM 'exact_version_absent' OR attestation->>'verification' IS DISTINCT FROM 'external_attestation_for_independent_review'
    OR(attestation->>'observedAt')::timestamptz>plan.approved_at OR(attestation->>'observedAt')::timestamptz<(disposition.content->>'validFrom')::timestamptz
    OR(attestation->>'observedAt')::timestamptz<(material->'receipt'->>'verifiedAt')::timestamptz
    OR(attestation->>'expiresAt')::timestamptz<=clock_timestamp() OR(attestation->>'expiresAt')::timestamptz>(disposition.content->>'expiresAt')::timestamptz
    OR(attestation->>'expiresAt')::timestamptz>(attestation->>'observedAt')::timestamptz+interval '24 hours'
    OR(attestation->>'expiresAt')::timestamptz<=(attestation->>'observedAt')::timestamptz
    OR length(attestation->>'attestorPrincipalId') NOT BETWEEN 1 AND 200 OR length(attestation->>'attestorAuthorityReference') NOT BETWEEN 10 AND 2000
    OR attestation->>'attestorPrincipalId' IN(plan.authored_by,plan.approved_by,disposition.authored_by,disposition.approved_by,NULLIF(current_setting('app.current_user_id',true),''))
    OR EXISTS(SELECT FROM public.ue_authority_approval_decisions d WHERE d.organization_id=row_org AND d.approval_request_id IN(plan.approval_request_id,disposition.approval_request_id)
      AND attestation->>'attestorPrincipalId' IN(d.approver_user_id::text,d.authority_line_user_id::text))
    OR attestation->>'providerEvidenceSha256' !~ '^[a-f0-9]{64}$' OR length(attestation->>'providerEvidenceReference') NOT BETWEEN 10 AND 2000
    OR attestation->>'providerEvidenceSha256' IS DISTINCT FROM attestation->'evidence'->>'contentSha256'
    OR attestation->>'priorOperationId' !~ '^[a-f0-9-]{36}$') IS NOT FALSE
   THEN RAISE EXCEPTION 'EXIT_CLOSURE_INDEPENDENT_EXTERNAL_DISPOSITION_ATTESTATION_REQUIRED';END IF;
   IF(attestation->'evidence'->>'kind' IS DISTINCT FROM 'external_immutable_document' OR length(attestation->'evidence'->>'reference') NOT BETWEEN 10 AND 2000 OR length(attestation->'evidence'->>'versionId') NOT BETWEEN 1 AND 512) IS NOT FALSE THEN RAISE EXCEPTION 'EXIT_CLOSURE_EXACT_ATTESTATION_EVIDENCE_REQUIRED';END IF;
   IF(jsonb_typeof(material->'holdResourceIds') IS DISTINCT FROM 'array' OR jsonb_array_length(material->'holdResourceIds')<1 OR NOT(material->'holdResourceIds' @> jsonb_build_array(target->>'resourceId'))) IS NOT FALSE THEN RAISE EXCEPTION 'EXIT_CLOSURE_EXACT_HOLD_SCOPE_REQUIRED';END IF;
   effects:=effects||jsonb_build_array(jsonb_build_object('relation',target->>'relation','resourceId',target->>'resourceId','copyId',target->>'copyId',
    'outcome','externally_attested_version_absent','verification','independently_adopted_external_attestation','automatedProviderAbsenceVerified',false,'externalEvidenceIndependentlyFetched',false,
    'attestorPrincipalId',attestation->>'attestorPrincipalId','observedAt',attestation->>'observedAt','evidence',attestation->'evidence',
    'providerEvidenceSha256',attestation->>'providerEvidenceSha256','priorOperationId',attestation->>'priorOperationId','holdDataClasses',jsonb_build_array('document','case_file'),'holdResourceIds',material->'holdResourceIds'));
  ELSE
   SELECT * INTO stored FROM public.ue_retention_primary_dispositions WHERE organization_id=row_org AND plan_version_id=disposition.id AND plan_sha256=disposition.content_sha256
    AND relation_name=target->>'relation' AND resource_id=(target->>'resourceId')::uuid AND before_sha256=target->>'sourceSha256' AND outcome IN('redacted','already_redacted') AND NOT public.ue_case_domain_row_current(xmin) ORDER BY created_at DESC,id DESC LIMIT 1;
   IF NOT FOUND OR NOT EXISTS(SELECT FROM public.ue_tenant_exit_source_freezes f WHERE f.organization_id=row_org AND f.programme_id=programme AND stored.created_at<=f.created_at AND stored.relation_name=ANY(f.relations))
   THEN RAISE EXCEPTION 'EXIT_CLOSURE_COMMITTED_PRIMARY_DISPOSITION_REQUIRED';END IF;
   material:=public.ue_retention_primary_dispose(row_org,disposition.id,disposition.content_sha256,stored.operation_id,stored.relation_name,stored.resource_id);
   IF(material->>'id' IS DISTINCT FROM stored.id::text OR material->>'after_sha256' IS DISTINCT FROM stored.after_sha256 OR material->>'outcome' NOT IN('redacted','already_redacted')) IS NOT FALSE
   THEN RAISE EXCEPTION 'EXIT_CLOSURE_CURRENT_PRIMARY_DISPOSITION_REQUIRED';END IF;
   IF(jsonb_typeof(material->'closureHoldResourceIds') IS DISTINCT FROM 'array' OR jsonb_array_length(material->'closureHoldResourceIds')<1 OR NOT(material->'closureHoldResourceIds' @> jsonb_build_array(stored.resource_id))) IS NOT FALSE THEN RAISE EXCEPTION 'EXIT_CLOSURE_EXACT_HOLD_SCOPE_REQUIRED';END IF;
   effects:=effects||jsonb_build_array(jsonb_build_object('relation',stored.relation_name,'resourceId',stored.resource_id,'receiptId',stored.id,'beforeSha256',stored.before_sha256,'afterSha256',stored.after_sha256,'outcome',stored.outcome,'holdDataClasses',jsonb_build_array(stored.data_class),'holdResourceIds',material->'closureHoldResourceIds'));
  END IF;
 END LOOP;
 IF target_count=0 THEN RAISE EXCEPTION 'EXIT_CLOSURE_EXACT_DISPOSITION_TARGET_REQUIRED';END IF;
 receipt:=jsonb_build_object('planVersionId',disposition.id,'planSha256',disposition.content_sha256,'effects',effects,'exactTargetsReconciled',true,'automatedProviderAbsenceVerified',false,'wholePopulationVerified',false,'disposalPerformedDuringClosure',false,'sourceReadbackPhase','before_org_access_revocation_same_transaction','wholeCopyErasure',false,'cryptographicErasure',false);
`
