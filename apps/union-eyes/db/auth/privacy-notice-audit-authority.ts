/** Tenant audit metadata follows the caller's existing incident/notice visibility. No table grant, rewrite or SYSTEM change. */
import { PRIVACY_NOTICE_PARENT_CATALOG_QUERY, PRIVACY_NOTICE_PARENT_POLICY, PRIVACY_NOTICE_PARENT_CATALOG_EXPRESSION, privacyNoticeParentAuthorityViolations } from './privacy-notice-parent-authority'
export const PRIVACY_NOTICE_AUDIT_POLICY='ue_privacy_notice_audit_visibility'
export const PRIVACY_NOTICE_AUDIT_SCOPE=['public.audit_logs','public.ue_privacy_incident_notices','public.ue_operational_incidents'] as const
export const PRIVACY_NOTICE_AUDIT_EXPRESSION=`CASE
 WHEN resource_type='ue_privacy_incident_notices' THEN EXISTS(SELECT FROM public.ue_privacy_incident_notices notice
  WHERE notice.organization_id=audit_logs.organization_id AND notice.id::text=audit_logs.resource_id::text)
 WHEN resource_type='ue_operational_incidents' THEN EXISTS(SELECT FROM public.ue_operational_incidents incident
  WHERE incident.organization_id=audit_logs.organization_id AND incident.id::text=audit_logs.resource_id::text)
 ELSE true END`
export const PRIVACY_NOTICE_AUDIT_DEPARSES:readonly string[]=["\nCASE\n    WHEN ((resource_type)::text = 'ue_privacy_incident_notices'::text) THEN (EXISTS ( SELECT\n       FROM ue_privacy_incident_notices notice\n      WHERE ((notice.organization_id = audit_logs.organization_id) AND ((notice.id)::text = (audit_logs.resource_id)::text))))\n    WHEN ((resource_type)::text = 'ue_operational_incidents'::text) THEN (EXISTS ( SELECT\n       FROM ue_operational_incidents incident\n      WHERE ((incident.organization_id = audit_logs.organization_id) AND ((incident.id)::text = (audit_logs.resource_id)::text))))\n    ELSE true\nEND", "\nCASE\n    WHEN ((resource_type)::text = 'ue_privacy_incident_notices'::text) THEN (EXISTS ( SELECT\n       FROM public.ue_privacy_incident_notices notice\n      WHERE ((notice.organization_id = audit_logs.organization_id) AND ((notice.id)::text = (audit_logs.resource_id)::text))))\n    WHEN ((resource_type)::text = 'ue_operational_incidents'::text) THEN (EXISTS ( SELECT\n       FROM public.ue_operational_incidents incident\n      WHERE ((incident.organization_id = audit_logs.organization_id) AND ((incident.id)::text = (audit_logs.resource_id)::text))))\n    ELSE true\nEND"]
const quote=(text:string)=>`'${text.replaceAll("'","''")}'`
const parentExpressions=[PRIVACY_NOTICE_PARENT_CATALOG_EXPRESSION,
 PRIVACY_NOTICE_PARENT_CATALOG_EXPRESSION.replace('FROM ue_operational_incidents parent','FROM public.ue_operational_incidents parent')]
 .map(text=>quote(text.replace(/\s+/g,' ').trim()))
export function compilePrivacyNoticeAuditAuthoritySql():string {
 return `DO $privacy_audit$ BEGIN
 IF EXISTS(SELECT FROM unnest(ARRAY['public.audit_logs','public.ue_privacy_incident_notices','public.ue_operational_incidents']) relation
  WHERE NOT EXISTS(SELECT FROM pg_class c WHERE c.oid=to_regclass(relation) AND c.relkind='r' AND c.relrowsecurity AND c.relforcerowsecurity AND pg_get_userbyid(c.relowner)='ue_v2_owner'))
  OR NOT EXISTS(SELECT FROM pg_policy p WHERE p.polrelid='public.ue_privacy_incident_notices'::regclass AND p.polname='${PRIVACY_NOTICE_PARENT_POLICY}'
   AND NOT p.polpermissive AND p.polcmd='*'
   AND btrim(regexp_replace(pg_get_expr(p.polqual,p.polrelid),'[[:space:]]+',' ','g')) IN(${parentExpressions.join(',')})
   AND btrim(regexp_replace(pg_get_expr(p.polwithcheck,p.polrelid),'[[:space:]]+',' ','g')) IN(${parentExpressions.join(',')})
   AND ARRAY(SELECT pg_get_userbyid(role)::text FROM unnest(p.polroles) role)=ARRAY['union_eyes_runtime']::text[])
 THEN RAISE EXCEPTION 'PRIVACY_NOTICE_AUDIT_PARENT_AUTHORITY_REQUIRED';END IF;
 IF EXISTS(SELECT FROM pg_policy WHERE polrelid='public.audit_logs'::regclass AND polname='${PRIVACY_NOTICE_AUDIT_POLICY}')
 THEN RAISE EXCEPTION 'PRIVACY_NOTICE_AUDIT_EXISTING_SOURCE_REQUIRES_RECONCILIATION';END IF;
 END $privacy_audit$;
 CREATE POLICY ${PRIVACY_NOTICE_AUDIT_POLICY} ON public.audit_logs AS RESTRICTIVE FOR SELECT TO union_eyes_runtime USING(${PRIVACY_NOTICE_AUDIT_EXPRESSION});`
}
export const PRIVACY_NOTICE_AUDIT_CATALOG_QUERY=`SELECT 'parent_authority' AS facet,to_jsonb(row) AS value FROM (${PRIVACY_NOTICE_PARENT_CATALOG_QUERY}) row
 UNION ALL SELECT 'audit_policy',to_jsonb(row) FROM (
 SELECT pg_get_userbyid(c.relowner) AS owner,c.relkind,c.relrowsecurity,c.relforcerowsecurity,p.polname,p.polcmd,p.polpermissive,
  ARRAY(SELECT CASE WHEN role=0 THEN 'PUBLIC' ELSE pg_get_userbyid(role) END::text FROM unnest(p.polroles) role ORDER BY 1) AS roles,
  pg_get_expr(p.polqual,p.polrelid) AS using,pg_get_expr(p.polwithcheck,p.polrelid) AS check
 FROM pg_class c LEFT JOIN pg_policy p ON p.polrelid=c.oid AND p.polname='${PRIVACY_NOTICE_AUDIT_POLICY}' WHERE c.oid='public.audit_logs'::regclass
 ) row`
export function privacyNoticeAuditAuthorityViolations(rows:readonly Record<string,unknown>[]):string[]{
 if(rows.some(r=>!['parent_authority','audit_policy'].includes(String(r.facet))||!r.value||typeof r.value!=='object'||Array.isArray(r.value)))return ['Private notice audit transport differs']
 const parents=rows.filter(r=>r.facet==='parent_authority').map(r=>r.value as Record<string,unknown>)
 const base=privacyNoticeParentAuthorityViolations(parents)
 const policies=rows.filter(r=>r.facet==='audit_policy').map(r=>r.value as Record<string,unknown>),p=policies[0]
 const normal=(v:unknown)=>typeof v==='string'?v.replace(/\s+/g,' ').trim():v
 return base.length||policies.length!==1||!p||p.owner!=='ue_v2_owner'||p.relkind!=='r'||p.relrowsecurity!==true||p.relforcerowsecurity!==true
  ||p.polname!==PRIVACY_NOTICE_AUDIT_POLICY||p.polcmd!=='r'||p.polpermissive!==false||JSON.stringify(p.roles)!==JSON.stringify(['union_eyes_runtime'])||p.check!==null
  ||!PRIVACY_NOTICE_AUDIT_DEPARSES.some(expected=>normal(p.using)===normal(expected))?[...base,'Exact parent-bound privacy audit projection differs']:[]
}
