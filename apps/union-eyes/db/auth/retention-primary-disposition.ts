import { creatorAdminEdgeSql } from './closed-role-membership'
import { withoutExitSourceFreeze } from './institution-exit-composition'
import {RETENTION_PRIMARY_EXECUTOR} from './retention-primary-roles'
import {RETENTION_POLICY_VALIDATION_SQL} from './retention-current-policy-guard'
import {RETENTION_DECISION_LOCK_PREFIX} from './retention-decision-fence'
import {PRIMARY_CONTENT_ADAPTERS,PRIMARY_REDACTION_MARKER} from '../../lib/retention/primary-content-contract'
import policyDeparse from './retention-primary-policy-deparse.json'
import {OWNED_COPY_MARKER,OWNED_COPY_MUTABLE_COLUMNS} from '../../lib/retention/owned-copy-contract'
import {OWNED_COPY_DECLARE_SQL,ownedCopySelectSql,ownedCopyUpdateSql,OWNED_COPY_READBACK_SQL,ownedCopyEmbeddingGrantSql,type OwnedCopyVectorProfile} from '../../lib/retention/owned-copy-sql'
import {PLATFORM_ORGANIZATION_ID} from '../../lib/authority/platform-organization'
import {DOCUMENT_COPY_CUSTODIAN} from './document-copy-roles'
import {EXIT_CLOSURE_EXECUTOR} from './institution-exit-roles'
export {RETENTION_PRIMARY_EXECUTOR} from './retention-primary-roles'
const role=RETENTION_PRIMARY_EXECUTOR
const adapters={...PRIMARY_CONTENT_ADAPTERS,knowledge_base:{dataClass:'case_file',fields:OWNED_COPY_MUTABLE_COLUMNS,markerField:'content'}}
const context=['org','version','relation','resource','parent'] as const
const scope="organization_id::text=NULLIF(current_setting('ue.retention.primary.org',true),'')"
const operationalAdmin=(org:string)=>`((${org}='${PLATFORM_ORGANIZATION_ID}'::uuid AND user_management.auth_business_org_authorized(${org},ARRAY['executive'])) OR(${org}<>'${PLATFORM_ORGANIZATION_ID}'::uuid AND user_management.auth_business_org_authorized(${org},ARRAY['admin','president'])))`
const digest=(value:string)=>`encode(sha256(convert_to(${value}::text,'UTF8')),'hex')`
export const RETENTION_PRIMARY_TABLE_SQL=`CREATE TABLE public.ue_retention_primary_dispositions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL REFERENCES public.organizations(id),
 plan_version_id uuid NOT NULL REFERENCES public.ue_governance_instrument_versions(id),plan_sha256 text NOT NULL CHECK(plan_sha256~'^[a-f0-9]{64}$'),
 operation_id uuid NOT NULL,relation_name text NOT NULL CHECK(relation_name IN('organization_members','claims','grievances','documents','messages','knowledge_base')),
 resource_id uuid NOT NULL,data_class text NOT NULL,before_sha256 text NOT NULL CHECK(before_sha256~'^[a-f0-9]{64}$'),after_sha256 text NOT NULL CHECK(after_sha256~'^[a-f0-9]{64}$'),
 outcome text NOT NULL CHECK(outcome IN('redacted','already_redacted','retained_protected','held','not_due','active')),source_retention_anchor timestamptz,
 changed_columns text[] NOT NULL,actor_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
 UNIQUE(organization_id,operation_id,relation_name,resource_id));`
export const retentionPrimaryDisposeBody=(profile:OwnedCopyVectorProfile='none')=>`
DECLARE actor text:=NULLIF(current_setting('app.current_user_id',true),'');v record;policy jsonb;entry record;target_rule jsonb;
 source jsonb;after_source jsonb;thread record;is_copy boolean:=requested_relation='knowledge_base';${OWNED_COPY_DECLARE_SQL}row_class text;parent_id uuid;days integer;local_days integer;anchor timestamptz;
 result text:='redacted';before_hash text;after_hash text;changed text[]:='{}';receipt public.ue_retention_primary_dispositions%ROWTYPE;
 ${context.map(key=>`prior_${key} text:=current_setting('ue.retention.primary.${key}',true);`).join('\n')}
BEGIN
 IF coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user)<>'union_eyes_runtime' OR actor IS NULL
  OR row_org IS DISTINCT FROM NULLIF(current_setting('app.current_org_id',true),'')::uuid OR current_setting('transaction_isolation')<>'read committed'
  OR requested_relation NOT IN('organization_members','claims','grievances','documents','messages','knowledge_base')
  OR ${operationalAdmin('row_org')} IS NOT TRUE
  OR public.ue_adopted_critical_instrument_current(row_org,plan_version,NULL) IS NOT TRUE THEN RAISE EXCEPTION 'PRIMARY_RETENTION_CURRENT_CRITICAL_AUTHORITY_REQUIRED';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('${RETENTION_DECISION_LOCK_PREFIX}'||row_org::text,0));
 PERFORM set_config('ue.retention.primary.org',row_org::text,true);PERFORM set_config('ue.retention.primary.version',plan_version::text,true);
 PERFORM set_config('ue.retention.primary.relation',requested_relation,true);PERFORM set_config('ue.retention.primary.resource',target::text,true);
 SELECT id,content,content_sha256,instrument_key INTO v FROM public.ue_governance_instrument_versions WHERE organization_id=row_org AND id=plan_version;
 IF NOT FOUND OR v.content_sha256<>plan_digest OR v.content->>'schema'<>'ue.retention-obligation.v1' OR v.content->>'state'<>'active'
  OR v.content->>'organizationId'<>row_org::text OR v.instrument_key<>'retention-obligation.'||(v.content->>'obligationId')
  OR public.ue_private_governance_current(row_org,v.instrument_key,plan_version,plan_digest,'current') IS NOT TRUE
  OR clock_timestamp()<(v.content->>'validFrom')::timestamptz OR clock_timestamp()>=(v.content->>'expiresAt')::timestamptz
  OR EXISTS(SELECT FROM jsonb_array_elements(v.content->'classes') c WHERE (c->>'reviewAt')::timestamptz<=clock_timestamp())
  THEN RAISE EXCEPTION 'PRIMARY_RETENTION_CURRENT_PLAN_REQUIRED';END IF;
 SELECT value INTO target_rule FROM jsonb_array_elements(CASE WHEN is_copy THEN v.content->'copyTargets' ELSE v.content->'primaryTargets' END) value WHERE value->>'relation'=requested_relation AND value->>'resourceId'=target::text;
 IF NOT FOUND THEN RAISE EXCEPTION 'PRIMARY_RETENTION_EXACT_TARGET_REQUIRED';END IF;
 PERFORM set_config('ue.retention.primary.parent',coalesce(target_rule->>'sourceResourceId',''),true);
 SELECT content INTO policy FROM public.ue_governance_instrument_versions WHERE organization_id=row_org AND instrument_kind='policy' AND instrument_key='retention' AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1;
${RETENTION_POLICY_VALIDATION_SQL}
 IF NOT EXISTS(SELECT FROM public.ue_governance_instrument_versions p WHERE p.organization_id=row_org AND p.instrument_kind='policy' AND p.instrument_key='retention'
  AND p.id=(v.content->'retentionPolicy'->>'versionId')::uuid AND p.content_sha256=v.content->'retentionPolicy'->>'contentSha256' AND p.approved_at IS NOT NULL
  AND p.version=(SELECT max(latest.version) FROM public.ue_governance_instrument_versions latest WHERE latest.organization_id=row_org AND latest.instrument_kind='policy' AND latest.instrument_key='retention' AND latest.approved_at IS NOT NULL))
  OR public.ue_private_governance_current(row_org,'information-inventory',(v.content->'informationInventory'->>'versionId')::uuid,v.content->'informationInventory'->>'contentSha256','current') IS NOT TRUE
  THEN RAISE EXCEPTION 'PRIMARY_RETENTION_CURRENT_POLICY_REQUIRED';END IF;
 CASE requested_relation
 WHEN 'organization_members' THEN SELECT to_jsonb(s) INTO source FROM public.organization_members s WHERE s.organization_id=row_org AND s.id=target FOR UPDATE;
  row_class:='member_record';anchor:=(source->>'deleted_at')::timestamptz;
  IF source->>'status'='active' OR anchor IS NULL OR EXISTS(SELECT FROM user_management.ue_authority_membership_rows(row_org,ARRAY[source->>'user_id']) m WHERE m.member_active AND m.user_active AND m.lifecycle_state='active') THEN result:='active';END IF;
 WHEN 'claims' THEN SELECT to_jsonb(s) INTO source FROM public.claims s WHERE s.organization_id=row_org AND s.id=target FOR UPDATE;
  row_class:='case_file';parent_id:=(source->>'claim_id')::uuid;anchor:=(source->>'closed_at')::timestamptz;
  IF source->>'status' NOT IN('closed','rejected','withdrawn','denied','closed_no_case') OR anchor IS NULL THEN result:='active';END IF;
 WHEN 'grievances' THEN SELECT to_jsonb(s) INTO source FROM public.grievances s WHERE s.organization_id=row_org AND s.id=target FOR UPDATE;
  row_class:='case_file';anchor:=(source->>'closed_at')::timestamptz;
  IF source->>'status' NOT IN('closed','rejected','withdrawn','denied','closed_no_case') OR anchor IS NULL THEN result:='active';END IF;
 WHEN 'documents' THEN SELECT to_jsonb(s) INTO source FROM public.documents s WHERE s.organization_id=row_org AND s.id=target FOR UPDATE;
  row_class:='document';anchor:=greatest((source->>'deleted_at')::timestamptz,(source->>'updated_at')::timestamptz,(source->>'uploaded_at')::timestamptz);
  IF source->>'document_type'='member_submission' THEN result:='retained_protected';
  ELSIF source->>'status' NOT IN('archived','deleted') OR anchor IS NULL THEN result:='active';END IF;
 WHEN 'messages' THEN SELECT to_jsonb(s) INTO source FROM public.messages s WHERE s.id=target FOR UPDATE;
  SELECT id,status,is_archived,category INTO thread FROM public.message_threads WHERE id=(source->>'thread_id')::uuid AND organization_id=row_org;
  row_class:='communication';parent_id:=thread.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'PRIMARY_RETENTION_MESSAGE_PARENT_REQUIRED';END IF;
  SELECT max(created_at) INTO anchor FROM public.message_thread_lifecycle WHERE organization_id=row_org AND thread_id=thread.id AND action='close';
  anchor:=greatest(anchor,(source->>'created_at')::timestamptz);
  SELECT retention_days INTO local_days FROM public.message_retention_policies WHERE organization_id=row_org AND superseded_at IS NULL;
  IF source->>'message_type'='system' OR coalesce(thread.category,'general')<>'general' THEN result:='retained_protected';
  ELSIF thread.status<>'closed' OR thread.is_archived IS NOT TRUE OR anchor IS NULL OR local_days IS NULL THEN result:='active';END IF;
  IF(SELECT action FROM public.message_thread_lifecycle WHERE organization_id=row_org AND thread_id=thread.id AND action IN('hold_place','hold_release') ORDER BY seq DESC LIMIT 1)='hold_place' THEN result:='held';END IF;
${ownedCopySelectSql(profile)}
 END CASE;
 IF source IS NULL THEN RAISE EXCEPTION 'PRIMARY_RETENTION_SOURCE_UNAVAILABLE';END IF;
 before_hash:=${digest('source')};
 SELECT * INTO receipt FROM public.ue_retention_primary_dispositions WHERE organization_id=row_org AND operation_id=operation AND relation_name=requested_relation AND resource_id=target;
 IF FOUND THEN
  IF receipt.plan_version_id<>plan_version OR receipt.plan_sha256<>plan_digest OR receipt.actor_id<>actor OR receipt.after_sha256<>before_hash THEN RAISE EXCEPTION 'PRIMARY_RETENTION_RECEIPT_CONFLICT';END IF;
  IF NULLIF(current_setting('ue.exit_closure_disposition_version',true),'')=plan_version::text AND EXISTS(SELECT FROM public.ue_legal_holds h WHERE h.organization_id=row_org AND h.released_at IS NULL AND row_class=ANY(h.data_classes)
    AND(h.resource_ids IS NULL OR target=ANY(h.resource_ids) OR parent_id=ANY(h.resource_ids) OR(is_copy AND((target_rule->>'sourceResourceId')::uuid=ANY(h.resource_ids) OR copy_parent_id=ANY(h.resource_ids))))) THEN RAISE EXCEPTION 'EXIT_CLOSURE_DISPOSITION_HELD_OR_SOURCE_CHANGED';END IF;
 ELSE
  IF before_hash IS DISTINCT FROM target_rule->>'sourceSha256' THEN RAISE EXCEPTION 'PRIMARY_RETENTION_SOURCE_CHANGED';END IF;
  SELECT (c->>'retainDays')::integer INTO days FROM jsonb_array_elements(v.content->'classes') c WHERE c->>'dataClass'=row_class
   AND(target_rule->>'effect'='retain_protected' OR c->>'decision'='redact_primary_content' OR(is_copy AND c->>'decision'='dispose_owned_copies'));
  IF days IS NULL OR days IS DISTINCT FROM(policy->'classes'->row_class->>'retainDays')::integer THEN RAISE EXCEPTION 'PRIMARY_RETENTION_EXPLICIT_PERIOD_REQUIRED';END IF;
  days:=greatest(days,coalesce(local_days,days));
  IF EXISTS(SELECT FROM public.ue_legal_holds h WHERE h.organization_id=row_org AND h.released_at IS NULL AND row_class=ANY(h.data_classes)
    AND(h.resource_ids IS NULL OR target=ANY(h.resource_ids) OR parent_id=ANY(h.resource_ids) OR(is_copy AND (target_rule->>'sourceResourceId')::uuid=ANY(h.resource_ids)))) THEN result:='held';END IF;
  IF target_rule->>'effect'='retain_protected' THEN result:='retained_protected';
  ELSIF result='redacted' AND (anchor IS NULL OR anchor>clock_timestamp()-make_interval(days=>days)) THEN result:='not_due';END IF;
  IF result='redacted' THEN
   CASE requested_relation
   WHEN 'organization_members' THEN UPDATE public.organization_members SET name='${PRIMARY_REDACTION_MARKER}',email='retained-'||id::text||'@retention.invalid',phone=NULL,department=NULL,location=NULL,position=NULL,updated_at=clock_timestamp() WHERE organization_id=row_org AND id=target;
   WHEN 'claims' THEN UPDATE public.claims SET description='${PRIMARY_REDACTION_MARKER}',location=NULL,desired_outcome=NULL,witness_details=NULL,previous_report_details=NULL,ai_analysis=NULL,voice_transcriptions='[]'::jsonb,updated_at=clock_timestamp() WHERE organization_id=row_org AND id=target;
   WHEN 'grievances' THEN UPDATE public.grievances SET description='${PRIMARY_REDACTION_MARKER}',background=NULL,desired_outcome=NULL,updated_at=clock_timestamp() WHERE organization_id=row_org AND id=target;
   WHEN 'documents' THEN UPDATE public.documents SET content_text='${PRIMARY_REDACTION_MARKER}',description=NULL,updated_at=clock_timestamp() WHERE organization_id=row_org AND id=target;
   WHEN 'messages' THEN UPDATE public.messages SET content='${PRIMARY_REDACTION_MARKER}',file_url=NULL,file_name=NULL,file_size=NULL,metadata=NULL,updated_at=clock_timestamp() WHERE id=target;
${ownedCopyUpdateSql(profile).trimEnd()}
   END CASE;
  END IF;
  CASE requested_relation
  ${Object.keys(PRIMARY_CONTENT_ADAPTERS).map(table=>`WHEN '${table}' THEN SELECT to_jsonb(s) INTO after_source FROM public.${table} s WHERE s.id=target;`).join('\n')}
${OWNED_COPY_READBACK_SQL.trimEnd()}
  END CASE;
  after_hash:=${digest('after_source')};
  SELECT coalesce(array_agg(key ORDER BY key),'{}') INTO changed FROM jsonb_each(source) e WHERE after_source->key IS DISTINCT FROM e.value;
  IF result='redacted' AND changed='{}'::text[] THEN result:='already_redacted';END IF;
  INSERT INTO public.ue_retention_primary_dispositions(organization_id,plan_version_id,plan_sha256,operation_id,relation_name,resource_id,data_class,before_sha256,after_sha256,outcome,source_retention_anchor,changed_columns,actor_id)
   VALUES(row_org,plan_version,plan_digest,operation,requested_relation,target,row_class,before_hash,after_hash,result,anchor,changed,actor) RETURNING * INTO receipt;
 END IF;
 IF public.ue_adopted_critical_instrument_current(row_org,plan_version,NULL) IS NOT TRUE THEN RAISE EXCEPTION 'PRIMARY_RETENTION_CURRENT_CRITICAL_AUTHORITY_REQUIRED';END IF;
 ${context.map(key=>`PERFORM set_config('ue.retention.primary.${key}',coalesce(prior_${key},''),true);`).join('\n')}
 RETURN to_jsonb(receipt)||jsonb_build_object('closureHoldResourceIds',to_jsonb(array_remove(ARRAY[target,parent_id,CASE WHEN is_copy THEN copy_parent_id ELSE NULL::uuid END],NULL::uuid)));
EXCEPTION WHEN OTHERS THEN
 ${context.map(key=>`PERFORM set_config('ue.retention.primary.${key}',coalesce(prior_${key},''),true);`).join('\n')}RAISE;
END;`
export const RETENTION_PRIMARY_DISPOSE_BODY=retentionPrimaryDisposeBody()
export const RETENTION_PRIMARY_RECEIPT_GUARD_BODY=`BEGIN
 IF TG_OP<>'INSERT' OR current_user<>'${role}' OR NEW.organization_id::text IS DISTINCT FROM NULLIF(current_setting('ue.retention.primary.org',true),'')
  OR NEW.plan_version_id::text IS DISTINCT FROM NULLIF(current_setting('ue.retention.primary.version',true),'') OR NEW.actor_id IS DISTINCT FROM NULLIF(current_setting('app.current_user_id',true),'')
  OR NEW.created_at IS DISTINCT FROM transaction_timestamp() THEN RAISE EXCEPTION 'PRIMARY_RETENTION_IMMUTABLE_SOURCE_RECEIPT_REQUIRED';END IF;RETURN NEW;END;`
export const RETENTION_PRIMARY_AUDIT_GUARD_BODY=`
DECLARE prior_org text:=current_setting('ue.retention.primary.org',true);prior_version text:=current_setting('ue.retention.primary.version',true);
BEGIN
 PERFORM set_config('ue.retention.primary.org',NEW.organization_id::text,true);PERFORM set_config('ue.retention.primary.version',NEW.plan_version_id::text,true);
 IF NOT EXISTS(SELECT FROM public.audit_logs a WHERE a.organization_id=NEW.organization_id AND a.resource_type='ue_governance_instrument_versions'
  AND a.resource_id::text=NEW.plan_version_id::text AND a.user_id::text=NEW.actor_id AND a.action='retention.obligation.executed'
  AND a.details->>'operationId'=NEW.operation_id::text AND public.ue_case_domain_row_current(a.xmin)
  AND EXISTS(SELECT FROM jsonb_array_elements(a.details->'primaryEffects') effect WHERE effect->>'id'=NEW.id::text AND effect->>'before_sha256'=NEW.before_sha256 AND effect->>'after_sha256'=NEW.after_sha256))
  THEN RAISE EXCEPTION 'PRIMARY_RETENTION_MANDATORY_CANONICAL_AUDIT_REQUIRED';END IF;
 PERFORM set_config('ue.retention.primary.org',coalesce(prior_org,''),true);PERFORM set_config('ue.retention.primary.version',coalesce(prior_version,''),true);RETURN NULL;
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.retention.primary.org',coalesce(prior_org,''),true);PERFORM set_config('ue.retention.primary.version',coalesce(prior_version,''),true);RAISE;END;`
export const RETENTION_PRIMARY_CONTENT_GUARD_BODY=`
DECLARE fields text[];marker text;marker_value text;prior jsonb:=to_jsonb(OLD);candidate jsonb:=to_jsonb(NEW);changed boolean;
BEGIN
 CASE TG_TABLE_NAME
 ${Object.entries(adapters).map(([table,entry])=>`WHEN '${table}' THEN fields:=ARRAY[${entry.fields.map(f=>`'${f}'`).join(',')}];marker:='${entry.markerField}';marker_value:='${table==='knowledge_base'?OWNED_COPY_MARKER:PRIMARY_REDACTION_MARKER}';`).join('\n')}
 ELSE RAISE EXCEPTION 'PRIMARY_RETENTION_UNOWNED_TARGET';END CASE;
 SELECT EXISTS(SELECT FROM unnest(fields) f WHERE prior->f IS DISTINCT FROM candidate->f) INTO changed;
 IF changed AND (prior->>marker=marker_value OR candidate->>marker=marker_value) AND current_user<>'${role}'
  THEN RAISE EXCEPTION 'PRIMARY_RETENTION_GOVERNED_CONTENT_REQUIRED';END IF;
 IF current_user='${role}' AND (prior-(fields||ARRAY['updated_at'])) IS DISTINCT FROM(candidate-(fields||ARRAY['updated_at'])) THEN RAISE EXCEPTION 'PRIMARY_RETENTION_IDENTITIES_AND_HISTORY_RETAINED';END IF;
 RETURN NEW;END;`
export const RETENTION_PRIMARY_MESSAGE_FENCE_BODY=`BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('${RETENTION_DECISION_LOCK_PREFIX}'||NEW.organization_id::text,0));RETURN NEW;END;`
export const RETENTION_PRIMARY_DOCUMENT_ANCHOR_BODY=`
DECLARE answer timestamptz;v record;current_hash text;
 ${context.map(key=>`prior_${key} text:=current_setting('ue.retention.primary.${key}',true);`).join('\n')}
BEGIN
 IF coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user)<>'union_eyes_runtime' OR row_org IS DISTINCT FROM NULLIF(current_setting('app.current_org_id',true),'')::uuid
  OR ${operationalAdmin('row_org')} IS NOT TRUE OR public.ue_adopted_critical_instrument_current(row_org,plan_version,NULL) IS NOT TRUE THEN RAISE EXCEPTION 'PRIMARY_RETENTION_ANCHOR_CURRENT_AUTHORITY_REQUIRED';END IF;
 PERFORM set_config('ue.retention.primary.org',row_org::text,true);PERFORM set_config('ue.retention.primary.version',plan_version::text,true);
 PERFORM set_config('ue.retention.primary.relation','documents',true);PERFORM set_config('ue.retention.primary.resource',target_document::text,true);
 SELECT instrument_key,content->>'schema' AS schema INTO v FROM public.ue_governance_instrument_versions WHERE organization_id=row_org AND id=plan_version AND content_sha256=plan_digest;
 IF NOT FOUND OR v.schema<>'ue.retention-obligation.v1' OR v.instrument_key NOT LIKE 'retention-obligation.%' OR public.ue_private_governance_current(row_org,v.instrument_key,plan_version,plan_digest,'current') IS NOT TRUE THEN RAISE EXCEPTION 'PRIMARY_RETENTION_ANCHOR_CURRENT_PLAN_REQUIRED';END IF;
 SELECT ${digest('to_jsonb(d)')} INTO current_hash FROM public.documents d WHERE d.organization_id=row_org AND d.id=target_document;
 SELECT r.source_retention_anchor INTO answer FROM public.ue_retention_primary_dispositions r WHERE r.organization_id=row_org AND r.plan_version_id=plan_version AND r.plan_sha256=plan_digest
  AND r.relation_name='documents' AND r.resource_id=target_document AND r.outcome IN('redacted','already_redacted') AND r.after_sha256=current_hash ORDER BY r.created_at,r.id LIMIT 1;
 ${context.map(key=>`PERFORM set_config('ue.retention.primary.${key}',coalesce(prior_${key},''),true);`).join('\n')}RETURN answer;
EXCEPTION WHEN OTHERS THEN ${context.map(key=>`PERFORM set_config('ue.retention.primary.${key}',coalesce(prior_${key},''),true);`).join('\n')}RAISE;END;`
interface RetentionPrimaryFunction{name:string;args:string;types:string;returns:string;body:string;definer:boolean;callable:boolean;extraCallers?:readonly string[]}
export const retentionPrimaryFunctions=(profile:OwnedCopyVectorProfile='none'):RetentionPrimaryFunction[]=>[{name:'ue_retention_primary_dispose',args:'row_org uuid,plan_version uuid,plan_digest text,operation uuid,requested_relation text,target uuid',types:'uuid,uuid,text,uuid,text,uuid',returns:'jsonb',body:retentionPrimaryDisposeBody(profile),definer:true,callable:true,extraCallers:[EXIT_CLOSURE_EXECUTOR]},
  {name:'ue_retention_primary_receipt_guard',args:'',types:'',returns:'trigger',body:RETENTION_PRIMARY_RECEIPT_GUARD_BODY,definer:false,callable:false},
  {name:'ue_retention_primary_audit_guard',args:'',types:'',returns:'trigger',body:RETENTION_PRIMARY_AUDIT_GUARD_BODY,definer:true,callable:false},
  {name:'ue_retention_primary_content_guard',args:'',types:'',returns:'trigger',body:RETENTION_PRIMARY_CONTENT_GUARD_BODY,definer:false,callable:false},
  {name:'ue_retention_primary_message_fence',args:'',types:'',returns:'trigger',body:RETENTION_PRIMARY_MESSAGE_FENCE_BODY,definer:false,callable:false},
  {name:'ue_retention_primary_document_anchor',args:'row_org uuid,plan_version uuid,plan_digest text,target_document uuid',types:'uuid,uuid,text,uuid',returns:'timestamp with time zone',body:RETENTION_PRIMARY_DOCUMENT_ANCHOR_BODY,definer:true,callable:true,extraCallers:[DOCUMENT_COPY_CUSTODIAN]}]
export const RETENTION_PRIMARY_FUNCTIONS=retentionPrimaryFunctions()
const compileFunction=(f:RetentionPrimaryFunction)=>[`CREATE FUNCTION public.${f.name}(${f.args}) RETURNS ${f.returns} LANGUAGE plpgsql VOLATILE SECURITY ${f.definer?'DEFINER':'INVOKER'} SET search_path=pg_catalog AS $primary$${f.body}$primary$;`,
 `ALTER FUNCTION public.${f.name}(${f.types}) OWNER TO ${role};REVOKE ALL ON FUNCTION public.${f.name}(${f.types}) FROM PUBLIC,union_eyes_runtime,union_eyes_system;${f.callable?`GRANT EXECUTE ON FUNCTION public.${f.name}(${f.types}) TO union_eyes_runtime;`:''}${f.extraCallers?.length?`GRANT EXECUTE ON FUNCTION public.${f.name}(${f.types}) TO ${f.extraCallers.join(',')};`:''}`]
export const compileRetentionPrimaryDocumentAnchorSql=()=>[`GRANT CREATE ON SCHEMA public TO ${role};`,...compileFunction(RETENTION_PRIMARY_FUNCTIONS.find(f=>f.name==='ue_retention_primary_document_anchor')!),`REVOKE CREATE ON SCHEMA public FROM ${role};`].join('\n')
export function compileRetentionPrimaryAuthoritySql(profile:OwnedCopyVectorProfile='none'){
 return [`DO $closed$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='${role}' AND NOT(rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication)) OR EXISTS(SELECT FROM pg_auth_members e JOIN pg_roles r ON r.oid=e.roleid JOIN pg_roles m ON m.oid=e.member WHERE(r.rolname='${role}' AND m.rolname<>'ue_v2_owner') OR m.rolname='${role}') THEN RAISE EXCEPTION 'PRIMARY_RETENTION_CLOSED_EXECUTOR_REQUIRED';END IF;END $closed$;`,
 `DO $parents$ BEGIN IF EXISTS(SELECT FROM unnest(ARRAY[${Object.keys(adapters).map(t=>`'public.${t}'`).join(',')}]) relation WHERE NOT EXISTS(SELECT FROM pg_class c WHERE c.oid=to_regclass(relation) AND c.relkind='r' AND c.relrowsecurity AND c.relforcerowsecurity AND pg_get_userbyid(c.relowner)='ue_v2_owner')) THEN RAISE EXCEPTION 'PRIMARY_RETENTION_CANONICAL_PARENT_RLS_REQUIRED';END IF;END $parents$;`,
 `ALTER TABLE public.ue_retention_primary_dispositions OWNER TO ue_v2_owner;ALTER TABLE public.ue_retention_primary_dispositions ENABLE ROW LEVEL SECURITY;ALTER TABLE public.ue_retention_primary_dispositions FORCE ROW LEVEL SECURITY;`,
 `GRANT USAGE ON SCHEMA public TO ${role};GRANT SELECT,INSERT ON public.ue_retention_primary_dispositions TO ${role};GRANT SELECT ON public.ue_retention_primary_dispositions TO union_eyes_runtime;`,
 `GRANT SELECT ON public.ue_retention_primary_dispositions TO ${EXIT_CLOSURE_EXECUTOR};CREATE POLICY ue_primary_retention_exit_receipt ON public.ue_retention_primary_dispositions FOR SELECT TO ${EXIT_CLOSURE_EXECUTOR} USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),'') AND plan_version_id::text=NULLIF(current_setting('ue.exit_closure_disposition_version',true),''));`,
 `CREATE POLICY ue_primary_retention_executor ON public.ue_retention_primary_dispositions TO ${role} USING(${scope} AND plan_version_id::text=NULLIF(current_setting('ue.retention.primary.version',true),'')) WITH CHECK(${scope} AND plan_version_id::text=NULLIF(current_setting('ue.retention.primary.version',true),''));`,
 `CREATE POLICY ue_primary_retention_tenant ON public.ue_retention_primary_dispositions FOR SELECT TO union_eyes_runtime USING(organization_id::text=NULLIF(current_setting('app.current_org_id',true),''));`,
 `CREATE POLICY ue_primary_retention_runtime ON public.ue_retention_primary_dispositions AS RESTRICTIVE FOR SELECT TO union_eyes_runtime USING(organization_id::text=NULLIF(current_setting('app.current_org_id',true),'') AND ${operationalAdmin('organization_id')} AND EXISTS(SELECT FROM public.ue_governance_instrument_versions p WHERE p.organization_id=ue_retention_primary_dispositions.organization_id AND p.id=ue_retention_primary_dispositions.plan_version_id));`,
 ...Object.entries(adapters).flatMap(([table,adapter])=>[`GRANT SELECT ON public.${table} TO ${role};GRANT UPDATE(${[...new Set([...adapter.fields.filter(f=>f!=='embedding'),'updated_at'])].join(',')}) ON public.${table} TO ${role};`,
 `CREATE POLICY ue_primary_retention_exact_source ON public.${table} TO ${role} USING(${table==='messages'?`EXISTS(SELECT FROM public.message_threads t WHERE t.id=messages.thread_id AND t.organization_id::text=NULLIF(current_setting('ue.retention.primary.org',true),''))`:scope} AND id::text=NULLIF(current_setting('ue.retention.primary.resource',true),'') AND '${table}'=NULLIF(current_setting('ue.retention.primary.relation',true),'')) WITH CHECK(${table==='messages'?`EXISTS(SELECT FROM public.message_threads t WHERE t.id=messages.thread_id AND t.organization_id::text=NULLIF(current_setting('ue.retention.primary.org',true),''))`:scope} AND id::text=NULLIF(current_setting('ue.retention.primary.resource',true),''));`]),
 ...['message_threads','message_thread_lifecycle','message_retention_policies','ue_legal_holds'].flatMap(table=>[`GRANT SELECT ON public.${table} TO ${role};CREATE POLICY ue_primary_retention_dependencies ON public.${table} FOR SELECT TO ${role} USING(${scope});`]),
 `GRANT SELECT(id,organization_id,instrument_kind,instrument_key,version,content,content_sha256,approved_at) ON public.ue_governance_instrument_versions TO ${role};CREATE POLICY ue_primary_retention_governance ON public.ue_governance_instrument_versions FOR SELECT TO ${role} USING(${scope} AND instrument_kind='policy' AND (id::text=NULLIF(current_setting('ue.retention.primary.version',true),'') OR instrument_key IN('retention','information-inventory')));`,
 `GRANT SELECT ON public.audit_logs TO ${role};CREATE POLICY ue_primary_retention_audit ON public.audit_logs FOR SELECT TO ${role} USING(${scope} AND resource_type='ue_governance_instrument_versions' AND resource_id::text=NULLIF(current_setting('ue.retention.primary.version',true),'') AND action='retention.obligation.executed');`,
 ownedCopyEmbeddingGrantSql(role,profile),
 ...['claims','grievances'].map(table=>`CREATE POLICY ue_primary_retention_copy_parent ON public.${table} TO ${role} USING(${scope} AND current_setting('ue.retention.primary.relation',true)='knowledge_base' AND ${table==='claims'?'claim_id':'id'}::text=NULLIF(current_setting('ue.retention.primary.parent',true),'')) WITH CHECK(false);`),
 `GRANT CREATE ON SCHEMA public TO ${role};`,...retentionPrimaryFunctions(profile).flatMap(compileFunction),`REVOKE CREATE ON SCHEMA public FROM ${role};`,
 `CREATE TRIGGER ue_primary_retention_receipt BEFORE INSERT OR UPDATE OR DELETE ON public.ue_retention_primary_dispositions FOR EACH ROW EXECUTE FUNCTION public.ue_retention_primary_receipt_guard();`,
 `CREATE CONSTRAINT TRIGGER ue_primary_retention_audit AFTER INSERT ON public.ue_retention_primary_dispositions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.ue_retention_primary_audit_guard();`,
 ...Object.keys(adapters).map(table=>`CREATE TRIGGER ue_primary_retention_content BEFORE UPDATE ON public.${table} FOR EACH ROW EXECUTE FUNCTION public.ue_retention_primary_content_guard();`),
 ...['message_thread_lifecycle','message_retention_policies'].map(table=>`CREATE TRIGGER aa_ue_primary_retention_message_fence BEFORE INSERT OR UPDATE ON public.${table} FOR EACH ROW EXECUTE FUNCTION public.ue_retention_primary_message_fence();`)].join('\n')
}
export const compileRetentionPrimarySql=(profile:OwnedCopyVectorProfile='none')=>RETENTION_PRIMARY_TABLE_SQL+'\n'+compileRetentionPrimaryAuthoritySql(profile)
export const RETENTION_PRIMARY_SCOPE=['public.ue_retention_primary_dispositions',...Object.keys(adapters).map(t=>'public.'+t),'public.message_threads','public.message_thread_lifecycle','public.message_retention_policies','public.ue_legal_holds','public.ue_governance_instrument_versions','public.audit_logs'] as const
export const RETENTION_PRIMARY_CATALOG_QUERY=`SELECT 'function' AS facet,to_jsonb(x) AS value FROM(
 SELECT p.proname AS name,p.prosrc AS body,p.prorettype::regtype::text AS returns,pg_get_function_identity_arguments(p.oid) AS args,
 pg_get_userbyid(p.proowner) AS owner,p.prosecdef,p.provolatile,p.proleakproof,p.proretset,p.proisstrict,p.proparallel,p.prokind,p.procost,p.prorows,p.provariadic::text,p.prosupport::text,p.pronargdefaults,
 pg_get_expr(p.proargdefaults,0) AS defaults,p.proargnames,p.proargmodes,l.lanname AS language,p.proconfig,
 ARRAY(SELECT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END::text FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.privilege_type='EXECUTE' ORDER BY 1) AS callers,
 NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner AND NOT(
  (a.grantee=(SELECT oid FROM pg_roles WHERE rolname='union_eyes_runtime') AND p.proname IN('ue_retention_primary_dispose','ue_retention_primary_document_anchor'))
  OR(a.grantee=(SELECT oid FROM pg_roles WHERE rolname='${DOCUMENT_COPY_CUSTODIAN}') AND p.proname='ue_retention_primary_document_anchor')
  OR(a.grantee=(SELECT oid FROM pg_roles WHERE rolname='${EXIT_CLOSURE_EXECUTOR}') AND p.proname='ue_retention_primary_dispose'))) AS callers_exact
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname='public' AND p.proname LIKE 'ue_retention_primary_%'
 ) x UNION ALL SELECT 'trigger',to_jsonb(x) FROM(
 SELECT c.relname AS relation,t.tgname AS name,t.tgtype,t.tgenabled,t.tgdeferrable,t.tginitdeferred,t.tgqual IS NULL AS unconditional,t.tgattr::text AS columns,
 t.tgoldtable::text AS old_table,t.tgnewtable::text AS new_table,encode(t.tgargs,'hex') AS args,p.proname AS function_name,fn.nspname AS function_schema
 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace fn ON fn.oid=p.pronamespace
 WHERE n.nspname='public' AND NOT t.tgisinternal AND(t.tgname LIKE '%ue_primary_retention_%' OR c.relname='ue_retention_primary_dispositions')
 ) x UNION ALL SELECT 'policy',to_jsonb(x) FROM(
 SELECT c.relname AS relation,p.polname AS name,p.polcmd,p.polpermissive,ARRAY(SELECT pg_get_userbyid(role)::text FROM unnest(p.polroles) role ORDER BY 1) AS roles,
 pg_get_expr(p.polqual,p.polrelid) AS using,pg_get_expr(p.polwithcheck,p.polrelid) AS check
 FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND p.polname LIKE 'ue_primary_retention_%'
 ) x UNION ALL SELECT 'role',to_jsonb(x) FROM(
 SELECT NOT(rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication) AS closed,
 NOT EXISTS(SELECT FROM pg_auth_members e JOIN pg_roles r ON r.oid=e.roleid JOIN pg_roles m ON m.oid=e.member WHERE(r.rolname='${role}' AND m.rolname<>'ue_v2_owner' AND NOT ${creatorAdminEdgeSql('e')}) OR m.rolname='${role}') AS membership_exact,
 has_schema_privilege('${role}','public','USAGE') AND has_schema_privilege('${role}','user_management','USAGE')
  AND NOT has_schema_privilege('${role}','public','CREATE') AND NOT has_schema_privilege('${role}','user_management','CREATE')
  AND NOT has_schema_privilege('${role}','public','USAGE WITH GRANT OPTION') AND NOT has_schema_privilege('${role}','user_management','USAGE WITH GRANT OPTION') AS schemas_exact,
 ARRAY(SELECT n.nspname||'.'||p.proname||'('||oidvectortypes(p.proargtypes)||')' FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=(SELECT oid FROM pg_roles WHERE rolname='${role}')
  AND n.nspname NOT IN('pg_catalog','information_schema') AND a.privilege_type='EXECUTE' ORDER BY 1) AS function_grants
 FROM pg_roles WHERE rolname='${role}'
 ) x UNION ALL SELECT 'grant',to_jsonb(x) FROM(
 SELECT n.nspname AS schema,c.relname AS relation,NULL::text AS column,a.privilege_type,a.is_grantable FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(c.relacl) a
 WHERE a.grantee=(SELECT oid FROM pg_roles WHERE rolname='${role}') AND n.nspname NOT IN('pg_catalog','information_schema')
 UNION ALL SELECT n.nspname,c.relname,att.attname,a.privilege_type,a.is_grantable FROM pg_attribute att JOIN pg_class c ON c.oid=att.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(att.attacl) a
 WHERE a.grantee=(SELECT oid FROM pg_roles WHERE rolname='${role}') AND n.nspname NOT IN('pg_catalog','information_schema')
 ) x UNION ALL SELECT 'receipt_table',to_jsonb(x) FROM(
 SELECT pg_get_userbyid(c.relowner) AS owner,c.relkind,c.relrowsecurity,c.relforcerowsecurity,
 NOT has_table_privilege('union_eyes_runtime',c.oid,'INSERT,UPDATE,DELETE') AS runtime_readonly,
 NOT has_table_privilege('union_eyes_system',c.oid,'SELECT,INSERT,UPDATE,DELETE') AS no_system
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='ue_retention_primary_dispositions') x`
const normalized=(v:unknown)=>typeof v==='string'?v.replace(/\s+/g,' ').trim():v
export function retentionPrimaryAuthorityViolationsForProfile(rows:readonly Record<string,unknown>[],profile:OwnedCopyVectorProfile):string[]{
 const expectedFunctions=retentionPrimaryFunctions(profile)
 const facets=['function','trigger','policy','role','grant','receipt_table']
 if(rows.some(r=>!facets.includes(String(r.facet))||!r.value||typeof r.value!=='object'))return ['Primary retention catalogue transport differs']
 const get=(kind:string)=>rows.filter(r=>r.facet===kind).map(r=>r.value as Record<string,unknown>)
 const fns=get('function')
 if(fns.length!==expectedFunctions.length)return ['Primary retention function family differs']
 for(const expected of expectedFunctions){const f=fns.find(f=>f.name===expected.name),args=expected.args.replaceAll(',',', '),names=expected.args?expected.args.split(',').map(a=>a.split(' ')[0]):null
  if(!f||f.body!==expected.body||f.owner!==role||f.args!==args||f.returns!==expected.returns||f.language!=='plpgsql'||f.prosecdef!==expected.definer||f.provolatile!=='v'||f.proleakproof!==false||f.proretset!==false||f.proisstrict!==false||f.proparallel!=='u'||f.prokind!=='f'||Number(f.procost)!==100||Number(f.prorows)!==0||f.provariadic!=='0'||f.prosupport!=='-'||f.pronargdefaults!==0||f.defaults!==null||JSON.stringify(f.proargnames)!==JSON.stringify(names)||f.proargmodes!==null||JSON.stringify(f.proconfig)!==JSON.stringify(['search_path=pg_catalog'])||f.callers_exact!==true||JSON.stringify(f.callers)!==JSON.stringify([role,...(expected.callable?['union_eyes_runtime']:[]),...(expected.extraCallers??[])].sort()))return ['Primary retention exact function/owner/ACL differs']
 }
 const triggers=[...Object.keys(adapters).map(relation=>({relation,name:'ue_primary_retention_content',function_name:'ue_retention_primary_content_guard',type:19,deferred:false})),
  ...['message_thread_lifecycle','message_retention_policies'].map(relation=>({relation,name:'aa_ue_primary_retention_message_fence',function_name:'ue_retention_primary_message_fence',type:23,deferred:false})),
  {relation:'ue_retention_primary_dispositions',name:'ue_primary_retention_receipt',function_name:'ue_retention_primary_receipt_guard',type:31,deferred:false},
  {relation:'ue_retention_primary_dispositions',name:'ue_primary_retention_audit',function_name:'ue_retention_primary_audit_guard',type:5,deferred:true}]
 // The exit freeze is expected only on this programme's own stores; elsewhere the query selects owned triggers.
 const ownStores=['ue_retention_primary_dispositions']
 const installed=withoutExitSourceFreeze(get('trigger').filter(t=>ownStores.includes(String(t.relation))),'relation').concat(get('trigger').filter(t=>!ownStores.includes(String(t.relation))))
 if(installed.length!==triggers.length||triggers.some(e=>!installed.some(t=>t.relation===e.relation&&t.name===e.name&&t.function_name===e.function_name&&t.function_schema==='public'&&Number(t.tgtype)===e.type&&t.tgenabled==='O'&&t.tgdeferrable===e.deferred&&t.tginitdeferred===e.deferred&&t.unconditional===true&&t.columns===''&&t.args===''&&t.old_table===null&&t.new_table===null)))return ['Primary retention exact trigger differs']
 const roleRow=get('role'),table=get('receipt_table')
 const calls=[...expectedFunctions.map(f=>'public.'+f.name+'('+f.types.split(',').filter(Boolean).join(', ')+')'),
  'public.ue_adopted_critical_instrument_current(uuid, uuid, text)','public.ue_private_governance_current(uuid, text, uuid, text, text)','public.ue_case_domain_row_current(xid)',
  'user_management.auth_business_org_authorized(uuid, text[])','user_management.ue_authority_membership_rows(uuid, text[])'].sort()
 if(roleRow.length!==1||roleRow[0].closed!==true||roleRow[0].membership_exact!==true||roleRow[0].schemas_exact!==true||JSON.stringify(roleRow[0].function_grants)!==JSON.stringify(calls)||table.length!==1||table[0].owner!=='ue_v2_owner'||table[0].relkind!=='r'||table[0].relrowsecurity!==true||table[0].relforcerowsecurity!==true||table[0].runtime_readonly!==true||table[0].no_system!==true)return ['Primary retention closed custody differs']
 const grants:Array<{schema:string;relation:string;column:string|null;privilege_type:string;is_grantable:boolean}>=[]
 const grant=(relation:string,column:string|null,privilege_type:string)=>grants.push({schema:'public',relation,column,privilege_type,is_grantable:false})
 for(const [table,adapter]of Object.entries(adapters)){grant(table,null,'SELECT');for(const column of [...new Set([...adapter.fields.filter(f=>f!=='embedding'),'updated_at'])])grant(table,column,'UPDATE')}
 for(const table of ['message_threads','message_thread_lifecycle','message_retention_policies','ue_legal_holds','audit_logs','ue_retention_primary_dispositions'])grant(table,null,'SELECT')
 grant('ue_retention_primary_dispositions',null,'INSERT')
 for(const column of ['id','organization_id','instrument_kind','instrument_key','version','content','content_sha256','approved_at'])grant('ue_governance_instrument_versions',column,'SELECT')
 if(profile==='pgvector1536')grant('knowledge_base','embedding','UPDATE')
 const key=(r:Record<string,unknown>)=>JSON.stringify([r.schema,r.relation,r.column,r.privilege_type,r.is_grantable])
 if(JSON.stringify(get('grant').map(key).sort())!==JSON.stringify(grants.map(key).sort()))return ['Primary retention exact business/column grant manifest differs']
 const policies=get('policy'),pinned=policyDeparse as Record<string,Array<Record<string,unknown>>>
 if(policies.length!==18||Object.keys(pinned).length!==18||policies.some(p=>!pinned[String(p.relation)+'.'+String(p.name)]?.some(e=>p.polcmd===e.polcmd&&p.polpermissive===e.polpermissive&&JSON.stringify(p.roles)===JSON.stringify(e.roles)&&normalized(p.using)===normalized(e.using)&&normalized(p.check)===normalized(e.check))))return ['Primary retention exact source policy family differs']
 return []
}
export const retentionPrimaryAuthorityViolations=(rows:readonly Record<string,unknown>[])=>retentionPrimaryAuthorityViolationsForProfile(rows,'none')
/** Explicit constructor evidence only. An undeclared/runtime-discovered vector never authorizes a new grant. */
export interface RetentionPrimarySourceTable{name:string;columns?:readonly {name:string;type:string;notNull:boolean;generated?:boolean;sourceOwnedExtension?:string;sourceProfile?:string}[]}
export function retentionPrimarySourceProfile(tables:readonly RetentionPrimarySourceTable[]):OwnedCopyVectorProfile{
 const column=tables.find(t=>t.name==='knowledge_base')?.columns?.find(c=>c.name==='embedding')
 return column&&!column.notNull&&column.generated===false&&column.sourceOwnedExtension==='public.vector'&&column.sourceProfile==='ue.source.vector1536.v1'&&/^(?:public\.)?vector\(1536\)$/.test(column.type)?'pgvector1536':'none'
}
export const compileRetentionPrimaryForTables=(tables:readonly RetentionPrimarySourceTable[])=>compileRetentionPrimaryAuthoritySql(retentionPrimarySourceProfile(tables))
export const inspectRetentionPrimaryForTables=(rows:Record<string,unknown>[],tables:readonly RetentionPrimarySourceTable[])=>retentionPrimaryAuthorityViolationsForProfile(rows,retentionPrimarySourceProfile(tables))
