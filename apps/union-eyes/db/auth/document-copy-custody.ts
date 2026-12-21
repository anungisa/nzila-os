import {PLATFORM_ORGANIZATION_ID} from '../../lib/authority/platform-organization'
import {DOCUMENT_COPY_CUSTODIAN} from './document-copy-roles'
import {EXIT_CLOSURE_EXECUTOR} from './institution-exit-roles'
import {RETENTION_DECISION_LOCK_PREFIX,RETENTION_READ_COMMITTED_REQUIRED_SQL} from './retention-decision-fence'
export {DOCUMENT_COPY_CUSTODIAN} from './document-copy-roles'
const role=DOCUMENT_COPY_CUSTODIAN,scope="organization_id::text=NULLIF(current_setting('ue.document.copy.org',true),'')"
const admin=`((row_org='${PLATFORM_ORGANIZATION_ID}'::uuid AND user_management.auth_business_org_authorized(row_org,ARRAY['executive'])) OR(row_org<>'${PLATFORM_ORGANIZATION_ID}'::uuid AND user_management.auth_business_org_authorized(row_org,ARRAY['admin','president'])))`
export const DOCUMENT_COPY_CUSTODY_TABLE_SQL=`
CREATE TABLE public.ue_document_copy_custody(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL REFERENCES public.organizations(id),
 intake_id uuid NOT NULL UNIQUE REFERENCES public.document_intakes(id),principal_user_id text NOT NULL,receipt jsonb NOT NULL,
 content_hash text NOT NULL CHECK(content_hash~'^[a-f0-9]{64}$'),size_bytes bigint NOT NULL CHECK(size_bytes>0 AND size_bytes<=52428800),created_at timestamptz NOT NULL DEFAULT transaction_timestamp());
CREATE TABLE public.ue_document_copy_bindings(custody_id uuid PRIMARY KEY REFERENCES public.ue_document_copy_custody(id),organization_id uuid NOT NULL REFERENCES public.organizations(id),
 document_id uuid NOT NULL REFERENCES public.documents(id),version_id uuid NOT NULL UNIQUE REFERENCES public.document_versions(id),intake_id uuid NOT NULL UNIQUE REFERENCES public.document_intakes(id),
 principal_user_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT transaction_timestamp());`
export const DOCUMENT_COPY_RECORD_BODY=`
DECLARE row_org uuid:=NULLIF(current_setting('app.current_org_id',true),'')::uuid;actor text:=NULLIF(current_setting('app.current_user_id',true),'');i record;r public.ue_document_copy_custody%ROWTYPE;
 prior_org text:=current_setting('ue.document.copy.org',true);prior_intake text:=current_setting('ue.document.copy.intake',true);
BEGIN
 IF coalesce(nullif(current_setting('role',true),'none'),session_user)<>'union_eyes_runtime' OR actor IS NULL
  OR user_management.auth_business_org_authorized(row_org,NULL::text[]) IS NOT TRUE THEN RAISE EXCEPTION 'DOCUMENT_COPY_VERIFIED_UPLOAD_SESSION_REQUIRED';END IF;
 PERFORM set_config('ue.document.copy.org',row_org::text,true);PERFORM set_config('ue.document.copy.intake',target_intake::text,true);
 SELECT * INTO i FROM public.document_intakes WHERE organization_id=row_org AND id=target_intake FOR SHARE;
 IF NOT FOUND OR i.principal_user_id<>actor OR i.status<>'open' OR i.expires_at<=clock_timestamp() OR i.object_state<>'present'
  OR jsonb_typeof(observed)<>'object' OR (SELECT count(*) FROM jsonb_object_keys(observed))<>9
  OR NOT(observed ?& ARRAY['provider','origin','container','objectName','versionId','etag','contentSha256','sizeBytes','verifiedAt'])
  OR jsonb_typeof(observed->'sizeBytes')<>'number'
  OR observed->>'sizeBytes' !~ '^[1-9][0-9]{0,7}$'
  OR EXISTS(SELECT FROM jsonb_each(observed) e WHERE e.key<>'sizeBytes' AND(jsonb_typeof(e.value)<>'string' OR (e.value#>>'{}') ~ '[[:cntrl:]]'))
  OR observed->>'provider' IS DISTINCT FROM 'azure_blob' OR observed->>'origin' !~ '^https://[a-z0-9]{3,24}[.]blob[.]core[.]windows[.]net$'
  OR observed->>'container' !~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$' OR observed->>'objectName' IS DISTINCT FROM i.storage_key
  OR i.storage_key !~ ('^documents/'||row_org::text||'/intake/'||i.id::text||'/[a-f0-9]{16}$')
  OR observed->>'contentSha256' IS DISTINCT FROM i.content_hash OR (observed->>'sizeBytes')::bigint IS DISTINCT FROM i.size_bytes
  OR length(observed->>'versionId') NOT BETWEEN 1 AND 512 OR length(observed->>'etag') NOT BETWEEN 1 AND 256
  OR observed->>'versionId' ~ '[[:cntrl:]]' OR observed->>'etag' ~ '[[:cntrl:]]'
  OR abs(extract(epoch FROM clock_timestamp()-(observed->>'verifiedAt')::timestamptz))>120
 THEN RAISE EXCEPTION 'DOCUMENT_COPY_EXACT_NEW_UPLOAD_REQUIRED';END IF;
 SELECT * INTO r FROM public.ue_document_copy_custody WHERE intake_id=i.id;
 IF FOUND THEN IF r.receipt<>observed OR r.organization_id<>row_org OR r.principal_user_id<>actor THEN RAISE EXCEPTION 'DOCUMENT_COPY_CUSTODY_CONFLICT';END IF;
 ELSE INSERT INTO public.ue_document_copy_custody(organization_id,intake_id,principal_user_id,receipt,content_hash,size_bytes)
  VALUES(row_org,i.id,actor,observed,i.content_hash,i.size_bytes) RETURNING * INTO r;END IF;
 PERFORM set_config('ue.document.copy.org',coalesce(prior_org,''),true);PERFORM set_config('ue.document.copy.intake',coalesce(prior_intake,''),true);
 RETURN jsonb_build_object('id',r.id,'intakeId',r.intake_id,'contentHash',r.content_hash,'custodySha256',encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex'));
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.document.copy.org',coalesce(prior_org,''),true);PERFORM set_config('ue.document.copy.intake',coalesce(prior_intake,''),true);RAISE;END;`
export const DOCUMENT_COPY_BIND_BODY=`
DECLARE c public.ue_document_copy_custody%ROWTYPE;v record;prior_org text:=current_setting('ue.document.copy.org',true);prior_intake text:=current_setting('ue.document.copy.intake',true);
BEGIN
 IF TG_RELID<>'public.document_intakes'::regclass OR TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'DOCUMENT_COPY_BIND_SOURCE_INVALID';END IF;
 IF NEW.status<>'accepted' OR OLD.status='accepted' THEN RETURN NULL;END IF;
 PERFORM set_config('ue.document.copy.org',NEW.organization_id::text,true);PERFORM set_config('ue.document.copy.intake',NEW.id::text,true);
 SELECT * INTO c FROM public.ue_document_copy_custody WHERE intake_id=NEW.id AND organization_id=NEW.organization_id;
 IF FOUND THEN
  SELECT * INTO v FROM public.document_versions WHERE organization_id=NEW.organization_id AND id=NEW.accepted_version_id AND document_id=NEW.accepted_document_id;
  IF NOT FOUND OR v.storage_key<>NEW.storage_key OR v.content_hash<>NEW.content_hash OR c.content_hash<>NEW.content_hash OR c.receipt->>'objectName'<>NEW.storage_key
   OR v.uploaded_at<c.created_at
   THEN RAISE EXCEPTION 'DOCUMENT_COPY_ACCEPTED_VERSION_BINDING_REQUIRED';END IF;
  INSERT INTO public.ue_document_copy_bindings(custody_id,organization_id,document_id,version_id,intake_id,principal_user_id)
   VALUES(c.id,NEW.organization_id,NEW.accepted_document_id,NEW.accepted_version_id,NEW.id,NEW.principal_user_id);
 END IF;
 PERFORM set_config('ue.document.copy.org',coalesce(prior_org,''),true);PERFORM set_config('ue.document.copy.intake',coalesce(prior_intake,''),true);RETURN NULL;
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.document.copy.org',coalesce(prior_org,''),true);PERFORM set_config('ue.document.copy.intake',coalesce(prior_intake,''),true);RAISE;END;`
export const DOCUMENT_COPY_IMMUTABLE_BODY=`BEGIN
 IF TG_RELID NOT IN('public.ue_document_copy_custody'::regclass,'public.ue_document_copy_bindings'::regclass) OR TG_OP<>'INSERT' OR current_user<>'${role}' OR NEW.organization_id::text IS DISTINCT FROM NULLIF(current_setting('ue.document.copy.org',true),'')
  OR NEW.intake_id::text IS DISTINCT FROM NULLIF(current_setting('ue.document.copy.intake',true),'') OR NEW.created_at IS DISTINCT FROM transaction_timestamp()
 THEN RAISE EXCEPTION 'DOCUMENT_COPY_IMMUTABLE_SERVER_CUSTODY_REQUIRED';END IF;RETURN NEW;END;`
export const DOCUMENT_COPY_AUDIT_BODY=`
DECLARE prior_org text:=current_setting('ue.document.copy.org',true);prior_intake text:=current_setting('ue.document.copy.intake',true);expected_action text;
BEGIN
 IF TG_RELID NOT IN('public.ue_document_copy_custody'::regclass,'public.ue_document_copy_bindings'::regclass) OR TG_OP<>'INSERT' THEN RAISE EXCEPTION 'DOCUMENT_COPY_AUDIT_SOURCE_INVALID';END IF;
 PERFORM set_config('ue.document.copy.org',NEW.organization_id::text,true);PERFORM set_config('ue.document.copy.intake',NEW.intake_id::text,true);
 expected_action:=CASE WHEN TG_TABLE_NAME='ue_document_copy_custody' THEN 'document.copy.custody.recorded' ELSE 'document.intake.accept' END;
 IF NOT EXISTS(SELECT FROM public.audit_logs a WHERE a.organization_id=NEW.organization_id AND a.user_id::text=NEW.principal_user_id
  AND a.action=expected_action AND a.resource_type='document_intakes' AND a.resource_id::text=NEW.intake_id::text AND public.ue_case_domain_row_current(a.xmin)
  AND CASE WHEN TG_TABLE_NAME='ue_document_copy_custody' THEN a.details->>'custodyId'=to_jsonb(NEW)->>'id' ELSE a.details->>'versionId'=to_jsonb(NEW)->>'version_id' END)
 THEN RAISE EXCEPTION 'DOCUMENT_COPY_MANDATORY_ATOMIC_AUDIT_REQUIRED';END IF;
 PERFORM set_config('ue.document.copy.org',coalesce(prior_org,''),true);PERFORM set_config('ue.document.copy.intake',coalesce(prior_intake,''),true);RETURN NULL;
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.document.copy.org',coalesce(prior_org,''),true);PERFORM set_config('ue.document.copy.intake',coalesce(prior_intake,''),true);RAISE;END;`
export const DOCUMENT_COPY_MATERIAL_BODY=`
DECLARE actor text:=NULLIF(current_setting('app.current_user_id',true),'');v record;p record;answer jsonb;held boolean;preserved_anchor timestamptz;
 prior_org text:=current_setting('ue.document.copy.org',true);prior_intake text:=current_setting('ue.document.copy.intake',true);prior_version text:=current_setting('ue.document.copy.version',true);
BEGIN
 ${RETENTION_READ_COMMITTED_REQUIRED_SQL}
 IF coalesce(nullif(current_setting('role',true),'none'),session_user)<>'union_eyes_runtime' OR actor IS NULL
  OR row_org IS DISTINCT FROM NULLIF(current_setting('app.current_org_id',true),'')::uuid OR ${admin} IS NOT TRUE
  OR public.ue_adopted_critical_instrument_current(row_org,plan_version,NULL) IS NOT TRUE THEN RAISE EXCEPTION 'DOCUMENT_COPY_CURRENT_CRITICAL_AUTHORITY_REQUIRED';END IF;
 PERFORM set_config('ue.document.copy.org',row_org::text,true);
 PERFORM set_config('ue.document.copy.version',target_version::text,true);
 SELECT content INTO p FROM public.ue_governance_instrument_versions WHERE organization_id=row_org AND id=plan_version AND content_sha256=plan_digest;
 IF NOT FOUND OR p.content->>'schema'<>'ue.retention-obligation.v1' OR p.content->>'state'<>'active'
  OR NOT EXISTS(SELECT FROM jsonb_array_elements(p.content->'copyTargets') t WHERE t->>'adapter'='azure_document_version_v1' AND t->>'resourceId'=target_version::text)
 THEN RAISE EXCEPTION 'DOCUMENT_COPY_EXACT_ADOPTED_TARGET_REQUIRED';END IF;
 SELECT d.*,c.receipt,c.id AS custody_id,encode(sha256(convert_to(to_jsonb(c)::text,'UTF8')),'hex') AS custody_sha256,
  encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex') AS source_sha256,s.id AS version_id,s.storage_key,s.content_hash,s.uploaded_at AS version_uploaded_at,
  b.intake_id,b.created_at AS binding_created_at,c.created_at AS custody_created_at INTO v FROM public.ue_document_copy_bindings b JOIN public.ue_document_copy_custody c ON c.id=b.custody_id AND c.organization_id=b.organization_id
  JOIN public.document_versions s ON s.id=b.version_id AND s.organization_id=b.organization_id AND s.document_id=b.document_id
  JOIN public.documents d ON d.id=b.document_id AND d.organization_id=b.organization_id
  WHERE b.organization_id=row_org AND b.version_id=target_version FOR SHARE OF b,c,s,d;
 IF NOT FOUND THEN RAISE EXCEPTION 'DOCUMENT_COPY_BOUND_NEW_UPLOAD_REQUIRED';END IF;
 preserved_anchor:=public.ue_retention_primary_document_anchor(row_org,plan_version,plan_digest,v.id);
 SELECT EXISTS(SELECT FROM public.ue_legal_holds h WHERE h.organization_id=row_org AND h.released_at IS NULL
  AND('document'=ANY(h.data_classes) OR 'case_file'=ANY(h.data_classes))
  AND(h.resource_ids IS NULL OR v.id=ANY(h.resource_ids) OR v.version_id=ANY(h.resource_ids) OR v.intake_id=ANY(h.resource_ids)
   OR EXISTS(SELECT FROM public.document_links l WHERE l.organization_id=row_org AND l.document_id=v.id AND l.linked_entity_id=ANY(h.resource_ids))
   OR EXISTS(SELECT FROM public.case_documents l WHERE l.organization_id=row_org AND l.document_id=v.id AND l.claim_id=ANY(h.resource_ids))
   OR EXISTS(SELECT FROM public.claims c JOIN public.document_links l ON l.organization_id=c.organization_id AND l.linked_entity_id=c.claim_id
     WHERE c.organization_id=row_org AND l.document_id=v.id AND c.id=ANY(h.resource_ids)))) INTO held;
 answer:=jsonb_build_object('documentId',v.id,'versionId',v.version_id,'intakeId',v.intake_id,'custodyId',v.custody_id,'receipt',v.receipt,
  'custodySha256',v.custody_sha256,'sourceSha256',v.source_sha256,'status',v.status,'documentType',v.document_type,
  'anchor',greatest(coalesce(preserved_anchor,greatest(v.deleted_at,v.updated_at,v.uploaded_at)),v.version_uploaded_at,v.binding_created_at,v.custody_created_at,(v.receipt->>'verifiedAt')::timestamptz),'storageKey',v.storage_key,'contentHash',v.content_hash,'held',held,
  'holdResourceIds',(SELECT coalesce(jsonb_agg(DISTINCT resource),'[]'::jsonb) FROM(SELECT unnest(ARRAY[v.id,v.version_id,v.intake_id]) resource UNION SELECT l.linked_entity_id FROM public.document_links l WHERE l.organization_id=row_org AND l.document_id=v.id AND l.linked_entity_id IS NOT NULL UNION SELECT l.claim_id FROM public.case_documents l WHERE l.organization_id=row_org AND l.document_id=v.id UNION SELECT c.id FROM public.claims c JOIN public.document_links l ON l.organization_id=c.organization_id AND l.linked_entity_id=c.claim_id WHERE c.organization_id=row_org AND l.document_id=v.id) resources),
  'documentProtected',coalesce(coalesce(v.metadata->>'legalHoldActive','false')='true' OR v.metadata->'legalHold'='true'::jsonb OR coalesce(v.metadata->'legalHold'->>'active','false')='true'
    OR greatest((v.metadata->>'retentionUntil')::timestamptz,(v.metadata->>'recordsRetentionUntil')::timestamptz,(v.metadata->'retention'->>'until')::timestamptz,(v.metadata->'retention'->>'retentionUntil')::timestamptz)>clock_timestamp(),false));
 PERFORM set_config('ue.document.copy.org',coalesce(prior_org,''),true);PERFORM set_config('ue.document.copy.intake',coalesce(prior_intake,''),true);PERFORM set_config('ue.document.copy.version',coalesce(prior_version,''),true);RETURN answer;
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.document.copy.org',coalesce(prior_org,''),true);PERFORM set_config('ue.document.copy.intake',coalesce(prior_intake,''),true);PERFORM set_config('ue.document.copy.version',coalesce(prior_version,''),true);RAISE;END;`
export const DOCUMENT_COPY_LINK_FENCE_BODY=`BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('${RETENTION_DECISION_LOCK_PREFIX}'||CASE WHEN TG_OP='DELETE' THEN OLD.organization_id ELSE NEW.organization_id END::text,0));
 IF TG_OP='DELETE' THEN RETURN OLD;ELSE RETURN NEW;END IF;END;`
export const DOCUMENT_COPY_VERSION_GUARD_BODY=`
DECLARE prior_org text:=current_setting('ue.document.copy.org',true);
BEGIN
 IF TG_RELID<>'public.document_versions'::regclass OR TG_OP NOT IN('UPDATE','DELETE') THEN RAISE EXCEPTION 'DOCUMENT_COPY_VERSION_SOURCE_INVALID';END IF;
 PERFORM set_config('ue.document.copy.org',OLD.organization_id::text,true);
 IF EXISTS(SELECT FROM public.ue_document_copy_bindings b WHERE b.organization_id=OLD.organization_id AND b.version_id=OLD.id)
  THEN RAISE EXCEPTION 'DOCUMENT_COPY_BOUND_VERSION_IMMUTABLE';END IF;
 PERFORM set_config('ue.document.copy.org',coalesce(prior_org,''),true);IF TG_OP='DELETE' THEN RETURN OLD;ELSE RETURN NEW;END IF;
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.document.copy.org',coalesce(prior_org,''),true);RAISE;END;`
export const DOCUMENT_COPY_CLEANUP_BODY=`
DECLARE i record;answer jsonb;prior_org text:=current_setting('ue.document.copy.org',true);prior_intake text:=current_setting('ue.document.copy.intake',true);
BEGIN
 ${RETENTION_READ_COMMITTED_REQUIRED_SQL}
 IF coalesce(nullif(current_setting('role',true),'none'),session_user)<>'union_eyes_system' THEN RAISE EXCEPTION 'DOCUMENT_COPY_SYSTEM_CLEANUP_REQUIRED';END IF;
 PERFORM set_config('ue.document.copy.org',row_org::text,true);PERFORM set_config('ue.document.copy.intake',target_intake::text,true);
 SELECT s.*,s.xmin AS source_xmin INTO i FROM public.document_intakes s WHERE s.organization_id=row_org AND s.id=target_intake FOR SHARE;
 IF NOT FOUND OR i.status NOT IN('cancelled','expired') OR i.object_state<>'deletion_pending' OR public.ue_case_domain_row_current(i.source_xmin)
  OR EXISTS(SELECT FROM public.document_versions WHERE organization_id=row_org AND storage_key=i.storage_key)
  OR EXISTS(SELECT FROM public.ue_legal_holds h WHERE h.organization_id=row_org AND h.released_at IS NULL
    AND('document'=ANY(h.data_classes) OR 'case_file'=ANY(h.data_classes)) AND(h.resource_ids IS NULL OR i.id=ANY(h.resource_ids) OR i.matter_id=ANY(h.resource_ids)))
 THEN RAISE EXCEPTION 'DOCUMENT_COPY_COMMITTED_UNATTACHED_CLEANUP_REQUIRED';END IF;
 SELECT receipt INTO answer FROM public.ue_document_copy_custody WHERE organization_id=row_org AND intake_id=i.id AND receipt->>'objectName'=i.storage_key;
 IF NOT FOUND THEN RAISE EXCEPTION 'DOCUMENT_COPY_UNBOUND_GENERATION_RETAINED';END IF;
 PERFORM set_config('ue.document.copy.org',coalesce(prior_org,''),true);PERFORM set_config('ue.document.copy.intake',coalesce(prior_intake,''),true);RETURN answer;
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.document.copy.org',coalesce(prior_org,''),true);PERFORM set_config('ue.document.copy.intake',coalesce(prior_intake,''),true);RAISE;END;`
export const DOCUMENT_COPY_PREVIEW_BODY=`
DECLARE answer jsonb;prior_org text:=current_setting('ue.document.copy.org',true);
BEGIN
 IF coalesce(nullif(current_setting('role',true),'none'),session_user)<>'union_eyes_runtime'
  OR row_org IS DISTINCT FROM NULLIF(current_setting('app.current_org_id',true),'')::uuid OR ${admin} IS NOT TRUE
 THEN RAISE EXCEPTION 'DOCUMENT_COPY_CURRENT_INSPECTION_AUTHORITY_REQUIRED';END IF;
 PERFORM set_config('ue.document.copy.org',row_org::text,true);
 SELECT jsonb_build_object('state','bound_new_upload','resourceId',s.id,'documentId',b.document_id,'custodyReceiptId',c.id,
  'sourceSha256',encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex'),'custodySha256',encode(sha256(convert_to(to_jsonb(c)::text,'UTF8')),'hex'),
  'anchorBasis','current_document_retention','providerReverified',false,'dispositionAuthorized',false) INTO answer
 FROM public.ue_document_copy_bindings b JOIN public.ue_document_copy_custody c ON c.id=b.custody_id AND c.organization_id=b.organization_id
 JOIN public.document_versions s ON s.id=b.version_id AND s.organization_id=b.organization_id AND s.document_id=b.document_id
 WHERE b.organization_id=row_org AND b.version_id=target_version;
 PERFORM set_config('ue.document.copy.org',coalesce(prior_org,''),true);
 RETURN coalesce(answer,jsonb_build_object('state','unbound_legacy_or_unavailable','providerReverified',false,'dispositionAuthorized',false));
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.document.copy.org',coalesce(prior_org,''),true);RAISE;END;`
export const DOCUMENT_COPY_CUSTODY_FUNCTIONS=[
 {name:'ue_document_copy_record',args:'target_intake uuid,observed jsonb',types:'uuid,jsonb',returns:'jsonb',body:DOCUMENT_COPY_RECORD_BODY,definer:true,callable:true},
 {name:'ue_document_copy_bind',args:'',types:'',returns:'trigger',body:DOCUMENT_COPY_BIND_BODY,definer:true,callable:false},
 {name:'ue_document_copy_immutable',args:'',types:'',returns:'trigger',body:DOCUMENT_COPY_IMMUTABLE_BODY,definer:false,callable:false},
 {name:'ue_document_copy_audit',args:'',types:'',returns:'trigger',body:DOCUMENT_COPY_AUDIT_BODY,definer:true,callable:false},
 {name:'ue_document_copy_material',args:'row_org uuid,plan_version uuid,plan_digest text,target_version uuid',types:'uuid,uuid,text,uuid',returns:'jsonb',body:DOCUMENT_COPY_MATERIAL_BODY,definer:true,callable:true,extraCaller:EXIT_CLOSURE_EXECUTOR},
 {name:'ue_document_copy_link_fence',args:'',types:'',returns:'trigger',body:DOCUMENT_COPY_LINK_FENCE_BODY,definer:false,callable:false},
 {name:'ue_document_copy_version_guard',args:'',types:'',returns:'trigger',body:DOCUMENT_COPY_VERSION_GUARD_BODY,definer:true,callable:false},
 {name:'ue_document_copy_cleanup_material',args:'row_org uuid,target_intake uuid',types:'uuid,uuid',returns:'jsonb',body:DOCUMENT_COPY_CLEANUP_BODY,definer:true,callable:false,systemCallable:true},
 {name:'ue_document_copy_preview',args:'row_org uuid,target_version uuid',types:'uuid,uuid',returns:'jsonb',body:DOCUMENT_COPY_PREVIEW_BODY,definer:true,callable:true},
] as const
export const DOCUMENT_COPY_CUSTODY_SCOPE=['public.ue_document_copy_custody','public.ue_document_copy_bindings','public.document_intakes','public.document_versions','public.documents','public.ue_governance_instrument_versions','public.audit_logs','public.ue_legal_holds','public.document_links','public.case_documents','public.claims'] as const
export function compileDocumentCopyCustodyAuthoritySql(){return [
 `DO $role$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='${role}' AND NOT(rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication)) OR EXISTS(SELECT FROM pg_auth_members e JOIN pg_roles r ON r.oid=e.roleid JOIN pg_roles m ON m.oid=e.member WHERE(r.rolname='${role}' AND m.rolname<>'ue_v2_owner') OR m.rolname='${role}') THEN RAISE EXCEPTION 'DOCUMENT_COPY_CLOSED_CUSTODIAN_REQUIRED';END IF;END $role$;`,
 ...['ue_document_copy_custody','ue_document_copy_bindings'].flatMap(t=>[`ALTER TABLE public.${t} OWNER TO ue_v2_owner;ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;ALTER TABLE public.${t} FORCE ROW LEVEL SECURITY;REVOKE ALL ON public.${t} FROM PUBLIC,union_eyes_runtime,union_eyes_system;GRANT SELECT,INSERT ON public.${t} TO ${role};`,
 `CREATE POLICY ue_document_copy_exact ON public.${t} TO ${role} USING(${scope}) WITH CHECK(${scope} AND intake_id::text=NULLIF(current_setting('ue.document.copy.intake',true),''));`]),
 ...['document_intakes','document_versions','documents','ue_governance_instrument_versions','audit_logs','ue_legal_holds','document_links','case_documents','claims'].map(t=>`GRANT SELECT ON public.${t} TO ${role};CREATE POLICY ue_document_copy_source ON public.${t} FOR SELECT TO ${role} USING(${scope});`),
 // PostgreSQL row locks require one UPDATE column privilege. No function updates these identities; immutable guards remain active.
 ...['document_intakes','document_versions','documents','ue_document_copy_custody'].map(t=>`GRANT UPDATE(id) ON public.${t} TO ${role};`),
 `GRANT UPDATE(custody_id) ON public.ue_document_copy_bindings TO ${role};`,
 `CREATE POLICY ue_document_copy_lock ON public.document_intakes FOR UPDATE TO ${role} USING(${scope} AND id::text=NULLIF(current_setting('ue.document.copy.intake',true),'')) WITH CHECK(false);`,
 `CREATE POLICY ue_document_copy_lock ON public.document_versions FOR UPDATE TO ${role} USING(${scope} AND id::text=NULLIF(current_setting('ue.document.copy.version',true),'')) WITH CHECK(false);`,
 `CREATE POLICY ue_document_copy_lock ON public.documents FOR UPDATE TO ${role} USING(${scope} AND EXISTS(SELECT FROM public.ue_document_copy_bindings b WHERE b.organization_id=documents.organization_id AND b.document_id=documents.id AND b.version_id::text=NULLIF(current_setting('ue.document.copy.version',true),''))) WITH CHECK(false);`,
 `GRANT USAGE,CREATE ON SCHEMA public TO ${role};`,...DOCUMENT_COPY_CUSTODY_FUNCTIONS.flatMap(f=>[
 `CREATE FUNCTION public.${f.name}(${f.args}) RETURNS ${f.returns} LANGUAGE plpgsql VOLATILE SECURITY ${f.definer?'DEFINER':'INVOKER'} SET search_path=pg_catalog AS $copy$${f.body}$copy$;`,
 `ALTER FUNCTION public.${f.name}(${f.types}) OWNER TO ${role};REVOKE ALL ON FUNCTION public.${f.name}(${f.types}) FROM PUBLIC,union_eyes_runtime,union_eyes_system;${f.callable?`GRANT EXECUTE ON FUNCTION public.${f.name}(${f.types}) TO union_eyes_runtime;`:''}${'systemCallable' in f&&f.systemCallable?`GRANT EXECUTE ON FUNCTION public.${f.name}(${f.types}) TO union_eyes_system;`:''}${'extraCaller' in f?`GRANT EXECUTE ON FUNCTION public.${f.name}(${f.types}) TO ${f.extraCaller};`:''}`]),
 `REVOKE CREATE ON SCHEMA public FROM ${role};`,
 ...['ue_document_copy_custody','ue_document_copy_bindings'].flatMap(t=>[`CREATE TRIGGER ue_document_copy_immutable BEFORE INSERT OR UPDATE OR DELETE ON public.${t} FOR EACH ROW EXECUTE FUNCTION public.ue_document_copy_immutable();`,
 `CREATE CONSTRAINT TRIGGER ue_document_copy_audit AFTER INSERT ON public.${t} DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.ue_document_copy_audit();`]),
 `CREATE TRIGGER ue_document_copy_bind AFTER UPDATE ON public.document_intakes FOR EACH ROW EXECUTE FUNCTION public.ue_document_copy_bind();`,
 `CREATE TRIGGER ue_document_copy_version_guard BEFORE UPDATE OR DELETE ON public.document_versions FOR EACH ROW EXECUTE FUNCTION public.ue_document_copy_version_guard();`,
 ...['document_links','case_documents'].map(t=>`CREATE TRIGGER aa_ue_document_copy_link_fence BEFORE INSERT OR UPDATE OR DELETE ON public.${t} FOR EACH ROW EXECUTE FUNCTION public.ue_document_copy_link_fence();`),
 ].join('\n')}
export const compileDocumentCopyCustodySql=()=>DOCUMENT_COPY_CUSTODY_TABLE_SQL+'\n'+compileDocumentCopyCustodyAuthoritySql()
