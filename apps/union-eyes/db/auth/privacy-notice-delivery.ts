import deliveryPolicyDeparse from './privacy-notice-delivery-policy-deparse.json'
import { BUSINESS_SESSION_CATALOG_PREDICATE, BUSINESS_SESSION_POLICY } from './business-session-policy'
import { EXIT_CATALOGUE_READER, EXIT_CLOSURE_EXECUTOR, withoutExitSourceFreeze } from './institution-exit-composition'
import type { PhysicalGuardContract } from './physical-guard-catalog'
import { RETENTION_DECISION_LOCK_PREFIX } from './retention-decision-fence'
import { RETENTION_POLICY_VALIDATION_SQL } from './retention-current-policy-guard'
/** Source-owned notification outbox: no scheduler, SYSTEM grant or second approval engine. */
const DELIVERY_TABLE_SQL = `CREATE TABLE public.ue_privacy_notice_deliveries (
 notice_id uuid PRIMARY KEY REFERENCES public.ue_privacy_incident_notices(id), organization_id uuid NOT NULL REFERENCES public.organizations(id),
 incident_id uuid NOT NULL REFERENCES public.ue_operational_incidents(id), assessment_version_id uuid NOT NULL,
 plan_version_id uuid NOT NULL, plan_sha256 text NOT NULL CHECK(plan_sha256~'^[a-f0-9]{64}$'),
 provider_id text NOT NULL, recipient_id text NOT NULL, content_digest text NOT NULL CHECK(content_digest~'^[a-f0-9]{64}$'),
 payload_ciphertext text NOT NULL CHECK(length(payload_ciphertext) BETWEEN 20 AND 100000), queued_by text NOT NULL,
 payload_expired_at timestamptz, payload_expired_by text,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','processing','verified','failed','revoked')),
 attempts integer NOT NULL DEFAULT 0, attempt_budget integer NOT NULL CHECK(attempt_budget BETWEEN 1 AND 12),
 lease_id uuid, lease_expires_at timestamptz, provider_receipt jsonb, failure_code text,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(attempts BETWEEN 0 AND attempt_budget), CHECK((status='processing')=(lease_id IS NOT NULL AND lease_expires_at IS NOT NULL)),
 CHECK((lease_id IS NULL)=(lease_expires_at IS NULL)), CHECK((status='verified')=(provider_receipt IS NOT NULL)),
 CHECK((payload_expired_at IS NULL)=(payload_expired_by IS NULL) AND (payload_expired_at IS NULL OR(status='verified' AND payload_ciphertext='expired:privacy-notice-v1')))
);
`
export function compilePrivacyNoticeDeliveryAuthoritySql() { return `ALTER TABLE public.ue_privacy_notice_deliveries OWNER TO ue_v2_owner;
ALTER TABLE public.ue_privacy_notice_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ue_privacy_notice_deliveries FORCE ROW LEVEL SECURITY;
CREATE POLICY ue_privacy_delivery_tenant ON public.ue_privacy_notice_deliveries TO union_eyes_runtime USING(organization_id::text=nullif(current_setting('app.current_org_id',true),''));
CREATE POLICY ue_privacy_delivery_parent ON public.ue_privacy_notice_deliveries AS RESTRICTIVE FOR ALL TO union_eyes_runtime
 USING(organization_id::text=nullif(current_setting('app.current_org_id',true),'') AND user_management.auth_business_org_authorized(organization_id,NULL::text[])
 AND EXISTS(SELECT FROM public.ue_privacy_incident_notices n WHERE n.id=notice_id AND n.organization_id=ue_privacy_notice_deliveries.organization_id AND n.incident_id=ue_privacy_notice_deliveries.incident_id))
 WITH CHECK(organization_id::text=nullif(current_setting('app.current_org_id',true),'') AND user_management.auth_business_org_authorized(organization_id,NULL::text[])
 AND EXISTS(SELECT FROM public.ue_privacy_incident_notices n WHERE n.id=notice_id AND n.organization_id=ue_privacy_notice_deliveries.organization_id AND n.incident_id=ue_privacy_notice_deliveries.incident_id));
GRANT SELECT,INSERT,UPDATE ON public.ue_privacy_notice_deliveries TO union_eyes_runtime;
CREATE FUNCTION public.ue_privacy_delivery_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $guard$
DECLARE policy jsonb; days integer; entry record;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'PRIVACY_DELIVERY_RETAINED'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'pending' OR NEW.attempts<>0 OR NEW.payload_expired_at IS NOT NULL OR NEW.queued_by IS DISTINCT FROM nullif(current_setting('app.current_user_id',true),'')
   OR NOT EXISTS(SELECT FROM public.ue_privacy_incident_notices n WHERE n.id=NEW.notice_id AND n.organization_id=NEW.organization_id AND n.incident_id=NEW.incident_id
     AND n.assessment_version_id=NEW.assessment_version_id AND n.content_digest=NEW.content_digest AND n.approved_at IS NOT NULL AND n.delivered_at IS NULL AND n.failed_at IS NULL)
   THEN RAISE EXCEPTION 'PRIVACY_DELIVERY_ADMISSION_REQUIRED'; END IF;
  RETURN NEW;
 END IF;
 IF OLD.status='verified' AND NEW.status='verified' AND OLD.payload_expired_at IS NULL AND NEW.payload_expired_at IS NOT NULL THEN
  IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'UE_RETENTION_READ_COMMITTED_REQUIRED'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('${RETENTION_DECISION_LOCK_PREFIX}'||NEW.organization_id::text,0));
  SELECT content INTO policy FROM public.ue_governance_instrument_versions WHERE organization_id=NEW.organization_id
   AND instrument_kind='policy' AND instrument_key='retention' AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1;
${RETENTION_POLICY_VALIDATION_SQL}
  IF policy->>'schema' IS DISTINCT FROM 'ue.retention.v1' OR jsonb_typeof(policy->'classes'->'communication'->'retainDays') IS DISTINCT FROM 'number'
   OR policy->'classes'->'communication'->>'retainDays' !~ '^[0-9]{1,5}$' THEN RAISE EXCEPTION 'UE_RETENTION_CURRENT_POLICY_INVALID'; END IF;
  days:=(policy->'classes'->'communication'->>'retainDays')::integer;
  IF days NOT BETWEEN 1 AND 36500 OR NEW.payload_expired_by IS DISTINCT FROM nullif(current_setting('app.current_user_id',true),'')
   OR NEW.payload_ciphertext<>'expired:privacy-notice-v1' OR NEW.payload_expired_at>clock_timestamp() OR NEW.payload_expired_at<transaction_timestamp()
   OR (OLD.provider_receipt->>'deliveredAt')::timestamptz>clock_timestamp()-make_interval(days=>days)
   OR EXISTS(SELECT FROM public.ue_legal_holds h WHERE h.organization_id=NEW.organization_id AND h.released_at IS NULL
      AND 'communication'=ANY(h.data_classes) AND(h.resource_ids IS NULL OR NEW.notice_id=ANY(h.resource_ids) OR NEW.incident_id=ANY(h.resource_ids)))
   OR(to_jsonb(OLD)-ARRAY['payload_ciphertext','payload_expired_at','payload_expired_by','updated_at']) IS DISTINCT FROM(to_jsonb(NEW)-ARRAY['payload_ciphertext','payload_expired_at','payload_expired_by','updated_at'])
   THEN RAISE EXCEPTION 'PRIVACY_DELIVERY_EXPIRY_REFUSED'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.status='verified' AND (NEW.provider_receipt->>'organizationId' IS DISTINCT FROM NEW.organization_id::text
  OR NEW.provider_receipt->>'noticeId' IS DISTINCT FROM NEW.notice_id::text OR NEW.provider_receipt->>'assessmentVersionId' IS DISTINCT FROM NEW.assessment_version_id::text
  OR NEW.provider_receipt->>'planVersionId' IS DISTINCT FROM NEW.plan_version_id::text OR NEW.provider_receipt->>'providerId' IS DISTINCT FROM NEW.provider_id
  OR NEW.provider_receipt->>'recipientId' IS DISTINCT FROM NEW.recipient_id OR NEW.provider_receipt->>'contentDigest' IS DISTINCT FROM NEW.content_digest
  OR NEW.provider_receipt->>'status' IS DISTINCT FROM 'delivered' OR (NEW.provider_receipt->>'deliveredAt')::timestamptz>clock_timestamp()
  OR NOT EXISTS(SELECT FROM public.ue_privacy_incident_notices n JOIN public.ue_governance_instrument_versions p ON p.id=NEW.plan_version_id AND p.organization_id=NEW.organization_id
    WHERE n.id=NEW.notice_id AND n.organization_id=NEW.organization_id AND n.approved_at IS NOT NULL AND p.approved_at IS NOT NULL
      AND (NEW.provider_receipt->>'deliveredAt')::timestamptz>=greatest(n.approved_at,p.approved_at)))
  THEN RAISE EXCEPTION 'PRIVACY_DELIVERY_RECEIPT_BINDING_REQUIRED'; END IF;
 IF OLD.status='failed' AND NEW.status='verified' AND NEW.attempts=OLD.attempts AND NEW.lease_id IS NULL AND NEW.lease_expires_at IS NULL
  AND(to_jsonb(OLD)-ARRAY['status','provider_receipt','failure_code','updated_at'])=(to_jsonb(NEW)-ARRAY['status','provider_receipt','failure_code','updated_at']) THEN RETURN NEW; END IF;
 IF OLD.status IN('verified','failed','revoked') OR (to_jsonb(OLD)-ARRAY['status','attempts','lease_id','lease_expires_at','provider_receipt','failure_code','updated_at']) IS DISTINCT FROM
  (to_jsonb(NEW)-ARRAY['status','attempts','lease_id','lease_expires_at','provider_receipt','failure_code','updated_at']) THEN RAISE EXCEPTION 'PRIVACY_DELIVERY_IMMUTABLE'; END IF;
 IF NEW.status='processing' AND NEW.attempts=OLD.attempts+1 AND NEW.lease_id IS NOT NULL AND NEW.lease_id IS DISTINCT FROM OLD.lease_id
  AND NEW.lease_expires_at>clock_timestamp() AND NEW.lease_expires_at<=clock_timestamp()+interval '5 minutes'
  AND(OLD.status='pending' OR(OLD.status='processing' AND OLD.lease_expires_at<=clock_timestamp())) THEN RETURN NEW; END IF;
 IF OLD.status='processing' AND OLD.lease_expires_at>clock_timestamp() AND NEW.status IN('pending','verified','failed','revoked')
  AND NEW.attempts=OLD.attempts AND NEW.lease_id IS NULL AND NEW.lease_expires_at IS NULL THEN RETURN NEW; END IF;
 IF OLD.status='pending' AND NEW.status='revoked' AND NEW.attempts=OLD.attempts THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'PRIVACY_DELIVERY_TRANSITION_REFUSED';
END;$guard$;
ALTER FUNCTION public.ue_privacy_delivery_guard() OWNER TO ue_v2_owner;
REVOKE ALL ON FUNCTION public.ue_privacy_delivery_guard() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
CREATE TRIGGER ue_privacy_delivery_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_privacy_notice_deliveries FOR EACH ROW EXECUTE FUNCTION public.ue_privacy_delivery_guard();
` }
export function compilePrivacyNoticeDeliverySql() { return DELIVERY_TABLE_SQL + compilePrivacyNoticeDeliveryAuthoritySql() }

/** Additional storage reconciliation. Cryptographic receipt verification remains in the source service, not a caller assertion. */
export const PRIVACY_VERIFIED_NOTICE_CLOSURE_GUARD: PhysicalGuardContract = {
 source:'apps/union-eyes/db/auth/privacy-notice-delivery.ts',references:[],tables:['ue_operational_incidents'],constraints:[],
 functions:[{name:'ue_privacy_verified_notice_closure',args:'',returns:'trigger',volatility:'v',language:'plpgsql',path:'pg_catalog',callable:false,body:`
DECLARE assessment record; plan record; recipient jsonb;
BEGIN
 IF NEW.kind<>'privacy' OR NEW.status<>'closed' OR OLD.status='closed' THEN RETURN NEW; END IF;
 SELECT id,content,content_sha256 INTO assessment FROM public.ue_governance_instrument_versions WHERE organization_id=NEW.organization_id
  AND instrument_kind='policy' AND instrument_key='privacy-notification.'||NEW.id::text AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'PRIVACY_VERIFIED_NOTIFICATION_REQUIRED'; END IF;
 IF assessment.content->'requiredRecipients'='[]'::jsonb AND assessment.content->'review'->>'decision'='notification_not_required' THEN RETURN NEW; END IF;
 SELECT id,content INTO plan FROM public.ue_governance_instrument_versions WHERE organization_id=NEW.organization_id
  AND instrument_kind='policy' AND instrument_key='privacy-delivery.'||NEW.id::text AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1;
 IF NOT FOUND OR coalesce(plan.content->>'state','active')<>'active' OR plan.content->>'assessmentVersionId' IS DISTINCT FROM assessment.id::text
  OR plan.content->>'assessmentSha256' IS DISTINCT FROM assessment.content_sha256 THEN RAISE EXCEPTION 'PRIVACY_VERIFIED_NOTIFICATION_REQUIRED'; END IF;
 FOR recipient IN SELECT * FROM jsonb_array_elements(assessment.content->'requiredRecipients') LOOP
  IF NOT EXISTS(SELECT FROM public.ue_privacy_incident_notices n JOIN public.ue_privacy_notice_deliveries d ON d.notice_id=n.id AND d.organization_id=n.organization_id
   WHERE n.organization_id=NEW.organization_id AND n.incident_id=NEW.id AND n.assessment_version_id=assessment.id
    AND n.recipient_kind=recipient->>'recipientKind' AND n.recipient_scope=recipient->>'recipientScope' AND n.delivered_at IS NOT NULL AND n.failed_at IS NULL
    AND d.status='verified' AND d.plan_version_id=plan.id AND d.assessment_version_id=assessment.id AND d.content_digest=n.content_digest
    AND d.provider_receipt->>'noticeId'=n.id::text AND d.provider_receipt->>'contentDigest'=n.content_digest AND d.provider_receipt->>'status'='delivered')
   THEN RAISE EXCEPTION 'PRIVACY_VERIFIED_NOTIFICATION_REQUIRED'; END IF;
 END LOOP;
 RETURN NEW;
END;
`}],triggers:[{table_name:'ue_operational_incidents',name:'ue_privacy_verified_notice_closure',function_name:'ue_privacy_verified_notice_closure',tgtype:19,tgdeferrable:false,tginitdeferred:false,args_hex:'',definition:'CREATE TRIGGER ue_privacy_verified_notice_closure BEFORE UPDATE ON public.ue_operational_incidents FOR EACH ROW EXECUTE FUNCTION public.ue_privacy_verified_notice_closure();'}],
}

export const PRIVACY_NOTICE_DELIVERY_SCOPE=['public.ue_privacy_notice_deliveries','public.ue_privacy_incident_notices','public.ue_operational_incidents','public.ue_legal_holds','public.ue_governance_instrument_versions'] as const
export const PRIVACY_NOTICE_DELIVERY_CATALOG_QUERY=`SELECT 'function' AS facet,to_jsonb(x) AS value FROM (
 SELECT p.proname AS name,p.prosrc AS body,p.prorettype::regtype::text AS returns,pg_get_function_identity_arguments(p.oid) AS args,
 pg_get_userbyid(p.proowner) AS owner,p.prosecdef,p.provolatile,p.proleakproof,p.proretset,p.proisstrict,p.proparallel,p.prokind,p.procost,p.prorows,p.provariadic::text,p.prosupport::text,p.pronargdefaults,
 pg_get_expr(p.proargdefaults,0) AS defaults,p.proargnames,p.proargmodes,l.lanname AS language,p.proconfig,
 ARRAY(SELECT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END::text FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.privilege_type='EXECUTE' ORDER BY 1) AS callers,
 NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner) AS owner_only
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname='public' AND p.proname='ue_privacy_delivery_guard'
 ) x UNION ALL SELECT 'trigger',to_jsonb(x) FROM (
 SELECT t.tgname AS name,t.tgtype,t.tgenabled,t.tgdeferrable,t.tginitdeferred,t.tgqual IS NULL AS unconditional,t.tgattr::text AS columns,
 t.tgoldtable::text AS old_table,t.tgnewtable::text AS new_table,encode(t.tgargs,'hex') AS args,p.proname AS function_name,fn.nspname AS function_schema
 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace fn ON fn.oid=p.pronamespace
 WHERE n.nspname='public' AND c.relname='ue_privacy_notice_deliveries' AND NOT t.tgisinternal
 ) x UNION ALL SELECT 'policy',to_jsonb(x) FROM (
 SELECT p.polname AS name,p.polcmd,p.polpermissive,ARRAY(SELECT pg_get_userbyid(role)::text FROM unnest(p.polroles) role ORDER BY 1) AS roles,
 pg_get_expr(p.polqual,p.polrelid) AS using,pg_get_expr(p.polwithcheck,p.polrelid) AS check
 FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relname='ue_privacy_notice_deliveries'
 ) x UNION ALL SELECT 'table',to_jsonb(x) FROM (
 SELECT pg_get_userbyid(c.relowner) AS owner,c.relrowsecurity,c.relforcerowsecurity,c.relkind,
 NOT has_table_privilege('union_eyes_system',c.oid,'SELECT,INSERT,UPDATE,DELETE') AS no_system,
 NOT has_table_privilege('union_eyes_runtime',c.oid,'DELETE') AS no_runtime_delete
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='ue_privacy_notice_deliveries'
 ) x`
const deliveryFunctionBody=compilePrivacyNoticeDeliveryAuthoritySql().match(/AS \$guard\$([\s\S]*?)\$guard\$/)![1]
const normalized=(value:unknown)=>typeof value==='string'?value.replace(/\s+/g,' ').trim():value
/** Policies other current-source programmes install on this store. Their expressions are pinned by the
 * complete policy source; here only their exact name, role, command and permissiveness are admitted. */
const composedDeliveryPolicies:Record<string,readonly [role:string,command:string,permissive:boolean]>={
 ue_v2_select:['union_eyes_runtime','r',true],ue_v2_insert:['union_eyes_runtime','a',true],ue_v2_update:['union_eyes_runtime','w',true],
 [BUSINESS_SESSION_POLICY]:['union_eyes_runtime','*',false],
 ue_exit_catalogue_scope:[EXIT_CATALOGUE_READER,'r',true],ue_exit_closure_notice_receipts:[EXIT_CLOSURE_EXECUTOR,'r',true],
}
const composedDeliveryPolicy=(p:Record<string,unknown>)=>{
 const expected=composedDeliveryPolicies[String(p.name)]
 return expected!==undefined&&JSON.stringify([p.roles,p.polcmd,p.polpermissive])===JSON.stringify([[expected[0]],expected[1],expected[2]])
  &&(p.name!==BUSINESS_SESSION_POLICY||(normalized(p.using)===BUSINESS_SESSION_CATALOG_PREDICATE&&normalized(p.check)===BUSINESS_SESSION_CATALOG_PREDICATE))
}
export function privacyNoticeDeliveryViolations(rows:readonly Record<string,unknown>[]):string[] {
 const facet=(name:string)=>rows.filter(r=>r.facet===name).map(r=>r.value as Record<string,unknown>)
 if(rows.some(r=>!['function','trigger','policy','table'].includes(String(r.facet))||!r.value||typeof r.value!=='object'))return ['Privacy delivery catalogue family differs']
 const functions=facet('function'),triggers=withoutExitSourceFreeze(facet('trigger')),tables=facet('table')
 const policies=facet('policy').filter(p=>!composedDeliveryPolicy(p))
 if(functions.length!==1||triggers.length!==1||tables.length!==1||policies.length!==2)return ['Privacy delivery catalogue family differs']
 const [f]=functions,[t]=triggers,[table]=tables
 if(!f||f.name!=='ue_privacy_delivery_guard'||f.body!==deliveryFunctionBody||f.owner!=='ue_v2_owner'||f.args!==''||f.returns!=='trigger'||f.language!=='plpgsql'||f.prosecdef!==false||f.provolatile!=='v'||f.proleakproof!==false||f.proretset!==false||f.proisstrict!==false||f.proparallel!=='u'||f.prokind!=='f'||Number(f.procost)!==100||Number(f.prorows)!==0||f.provariadic!=='0'||f.prosupport!=='-'||f.pronargdefaults!==0||f.defaults!==null||f.proargnames!==null||f.proargmodes!==null||JSON.stringify(f.proconfig)!==JSON.stringify(['search_path=pg_catalog'])||JSON.stringify(f.callers)!==JSON.stringify(['ue_v2_owner'])||f.owner_only!==true)return ['Privacy delivery exact function/owner/ACL differs']
 if(!t||t.name!=='ue_privacy_delivery_guard'||t.function_schema!=='public'||t.function_name!=='ue_privacy_delivery_guard'||Number(t.tgtype)!==31||t.tgenabled!=='O'||t.tgdeferrable!==false||t.tginitdeferred!==false||t.unconditional!==true||t.columns!==''||t.args!==''||t.old_table!==null||t.new_table!==null)return ['Privacy delivery exact trigger differs']
 if(!table||table.owner!=='ue_v2_owner'||table.relkind!=='r'||table.relrowsecurity!==true||table.relforcerowsecurity!==true||table.no_system!==true||table.no_runtime_delete!==true)return ['Privacy delivery table custody differs']
 for(const name of ['ue_privacy_delivery_tenant','ue_privacy_delivery_parent']) {
  const p=policies.find(p=>p.name===name),expected=(deliveryPolicyDeparse as Record<string,Array<{using:string;check:string|null}>>)[name]
  if(!p||p.polcmd!=='*'||p.polpermissive!==(name==='ue_privacy_delivery_tenant')||JSON.stringify(p.roles)!==JSON.stringify(['union_eyes_runtime'])||!expected?.some(e=>normalized(p.using)===normalized(e.using)&&normalized(p.check)===normalized(e.check)))return ['Privacy delivery exact source policy differs']
 }
 return []
}
