import {EXIT_CATALOGUE_READER} from './institution-exit-roles'
import {PLATFORM_ORGANIZATION_ID} from '../../lib/authority/platform-organization'
import type {ExitSourceRelation} from './institution-exit-source-relations'

/** Provider custody is a different purpose from retention/disposal material.
 * This reader accepts only an exact document generation in a current critical
 * institution export adoption. Runtime receives no raw custody table grant.
 */
export const EXIT_DOCUMENT_MATERIAL_BODY=`
DECLARE actor text:=NULLIF(current_setting('app.current_user_id',true),'');plan record;rule jsonb;material jsonb;
 prior_org text:=current_setting('ue.exit_catalogue_org',true);prior_key text:=current_setting('ue.exit_catalogue_key',true);prior_version text:=current_setting('ue.exit_document_version',true);
BEGIN
 IF coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user)<>'union_eyes_runtime' OR actor IS NULL
  OR row_org IS DISTINCT FROM NULLIF(current_setting('app.current_org_id',true),'')::uuid
  OR user_management.auth_business_org_authorized(row_org,CASE WHEN row_org='${PLATFORM_ORGANIZATION_ID}'::uuid THEN ARRAY['executive'] ELSE ARRAY['admin','president'] END) IS NOT TRUE
 THEN RAISE EXCEPTION 'EXIT_DOCUMENT_CURRENT_AUTHORITY_REQUIRED' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ue_instrument:'||row_org::text||':policy:exit-portability.'||programme::text,0));
 IF public.ue_tenant_exit_current_authority(row_org,programme,NULL) IS NOT TRUE THEN RAISE EXCEPTION 'EXIT_DOCUMENT_CURRENT_AUTHORITY_REQUIRED';END IF;
 PERFORM set_config('ue.exit_catalogue_org',row_org::text,true);PERFORM set_config('ue.exit_catalogue_key','exit-portability.'||programme::text,true);PERFORM set_config('ue.exit_document_version',target_version::text,true);
 SELECT id,content,content_sha256 INTO plan FROM public.ue_governance_instrument_versions WHERE organization_id=row_org AND instrument_kind='policy' AND instrument_key='exit-portability.'||programme::text AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1;
 IF (NOT FOUND OR plan.id<>classification OR plan.content_sha256<>classification_digest OR plan.content->>'schema'<>'ue.exit-institution-classification.v1'
  OR plan.content->>'state'<>'active' OR plan.content->>'organizationId'<>row_org::text OR plan.content->>'programmeId'<>programme::text OR plan.content->>'capturePrincipalId'<>actor
  OR(plan.content->>'validFrom')::bigint>extract(epoch FROM clock_timestamp())*1000 OR(plan.content->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000
  OR public.ue_exit_classification_current(row_org,plan.id,NULL) IS NOT TRUE) IS NOT FALSE THEN RAISE EXCEPTION 'EXIT_DOCUMENT_ADOPTED_CLASSIFICATION_REQUIRED';END IF;
 SELECT value INTO rule FROM jsonb_array_elements(coalesce(plan.content->'documents','[]'::jsonb)) value WHERE value->>'versionId'=target_version::text;
 IF rule IS NULL OR rule->>'disposition' IS DISTINCT FROM 'portable' OR(SELECT count(*) FROM jsonb_array_elements(coalesce(plan.content->'documents','[]'::jsonb)) value WHERE value->>'versionId'=target_version::text)<>1 THEN RAISE EXCEPTION 'EXIT_DOCUMENT_EXACT_PORTABLE_GENERATION_REQUIRED';END IF;
 SELECT jsonb_build_object('documentId',d.id,'versionId',v.id,'intakeId',b.intake_id,'custodyId',c.id,'receipt',c.receipt,
  'sourceSha256',encode(sha256(convert_to(to_jsonb(v)::text,'UTF8')),'hex'),'custodySha256',encode(sha256(convert_to(to_jsonb(c)::text,'UTF8')),'hex'),
  'storageKey',v.storage_key,'contentSha256',v.content_hash,'sizeBytes',c.size_bytes,'uploadedBy',d.uploaded_by,'privacyLabel',d.privacy_label,
  'containsLegalPrivilege',coalesce(d.contains_legal_privilege,false),'thirdPartySensitive',coalesce(d.contains_medical_sensitive,false) OR coalesce(d.medical_sensitive,false) OR coalesce(d.disciplinary_sensitive,false) OR coalesce(d.member_pii,false)) INTO material
 FROM public.ue_document_copy_bindings b JOIN public.ue_document_copy_custody c ON c.id=b.custody_id AND c.organization_id=b.organization_id AND c.intake_id=b.intake_id
 JOIN public.document_versions v ON v.id=b.version_id AND v.organization_id=b.organization_id AND v.document_id=b.document_id
 JOIN public.documents d ON d.id=b.document_id AND d.organization_id=b.organization_id
 WHERE b.organization_id=row_org AND b.version_id=target_version AND d.id::text=rule->>'documentId' AND d.status='active' AND d.deleted_at IS NULL
  AND v.content_hash=c.content_hash AND c.receipt->>'contentSha256'=v.content_hash AND c.receipt->>'objectName'=v.storage_key AND(c.receipt->>'sizeBytes')::bigint=c.size_bytes
  AND NOT EXISTS(SELECT FROM public.document_versions newer WHERE newer.organization_id=row_org AND newer.document_id=d.id AND newer.version_no>v.version_no);
 IF material IS NULL OR material->>'sourceSha256' IS DISTINCT FROM rule->>'sourceSha256' OR material->>'custodySha256' IS DISTINCT FROM rule->>'custodySha256'
  OR material->>'contentSha256' IS DISTINCT FROM rule->>'contentSha256' OR material->>'sizeBytes' IS DISTINCT FROM rule->>'sizeBytes'
 THEN RAISE EXCEPTION 'EXIT_DOCUMENT_CURRENT_BOUND_CUSTODY_REQUIRED';END IF;
 PERFORM set_config('ue.exit_catalogue_org',coalesce(prior_org,''),true);PERFORM set_config('ue.exit_catalogue_key',coalesce(prior_key,''),true);PERFORM set_config('ue.exit_document_version',coalesce(prior_version,''),true);RETURN material;
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.exit_catalogue_org',coalesce(prior_org,''),true);PERFORM set_config('ue.exit_catalogue_key',coalesce(prior_key,''),true);PERFORM set_config('ue.exit_document_version',coalesce(prior_version,''),true);RAISE;
END;`

export function compileExitDocumentMaterialSql(relations:readonly ExitSourceRelation[]){
 const role=EXIT_CATALOGUE_READER,declared=new Set(relations.map(relation=>relation.relation))
 const required=['public.ue_document_copy_custody','public.ue_document_copy_bindings','public.document_versions','public.documents']
 // Only the canonical source list decides installation. A partial source
 // catalogue gets the same closed function, whose material read will refuse.
 const grants=required.every(relation=>declared.has(relation))?[
  `GRANT SELECT(id,organization_id,intake_id,principal_user_id,receipt,content_hash,size_bytes,created_at) ON public.ue_document_copy_custody TO ${role};`,
  `GRANT SELECT(custody_id,organization_id,document_id,version_id,intake_id) ON public.ue_document_copy_bindings TO ${role};`,
  `GRANT SELECT(${relations.find(relation=>relation.relation==='public.document_versions')!.columns.map(column=>column.name).join(',')}) ON public.document_versions TO ${role};`,
  `GRANT SELECT(id,organization_id,status,deleted_at,uploaded_by,privacy_label,contains_legal_privilege,contains_medical_sensitive,medical_sensitive,disciplinary_sensitive,member_pii) ON public.documents TO ${role};`,
  `CREATE POLICY ue_exit_document_custody ON public.ue_document_copy_custody FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_catalogue_org',true),'') AND EXISTS(SELECT FROM public.ue_document_copy_bindings b WHERE b.organization_id=ue_document_copy_custody.organization_id AND b.custody_id=ue_document_copy_custody.id AND b.version_id::text=NULLIF(current_setting('ue.exit_document_version',true),'')));`,
  `CREATE POLICY ue_exit_document_binding ON public.ue_document_copy_bindings FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_catalogue_org',true),'') AND version_id::text=NULLIF(current_setting('ue.exit_document_version',true),''));`,
  `CREATE POLICY ue_exit_document_version ON public.document_versions FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_catalogue_org',true),'') AND EXISTS(SELECT FROM public.ue_document_copy_bindings b WHERE b.organization_id=document_versions.organization_id AND b.document_id=document_versions.document_id AND b.version_id::text=NULLIF(current_setting('ue.exit_document_version',true),'')));`,
  `CREATE POLICY ue_exit_document_parent ON public.documents FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_catalogue_org',true),'') AND EXISTS(SELECT FROM public.ue_document_copy_bindings b WHERE b.organization_id=documents.organization_id AND b.document_id=documents.id AND b.version_id::text=NULLIF(current_setting('ue.exit_document_version',true),'')));`,
 ]:[]
 return [...grants,`GRANT CREATE ON SCHEMA public TO ${role};`,
  `CREATE FUNCTION public.ue_exit_document_material(row_org uuid,programme uuid,classification uuid,classification_digest text,target_version uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $exit_document$${EXIT_DOCUMENT_MATERIAL_BODY}$exit_document$;`,
  `ALTER FUNCTION public.ue_exit_document_material(uuid,uuid,uuid,text,uuid) OWNER TO ${role};`,
  `REVOKE ALL ON FUNCTION public.ue_exit_document_material(uuid,uuid,uuid,text,uuid) FROM PUBLIC,union_eyes_runtime,union_eyes_system;`,
  `GRANT EXECUTE ON FUNCTION public.ue_exit_document_material(uuid,uuid,uuid,text,uuid) TO union_eyes_runtime;`,
  `REVOKE CREATE ON SCHEMA public FROM ${role};`].join('\n')
}
