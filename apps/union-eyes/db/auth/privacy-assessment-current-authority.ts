/** Adds a global-current AND boundary to the existing privacy closure guards. Does not decide notice sufficiency. */
import { PRIVATE_GOVERNANCE_CATALOG_QUERY, PRIVATE_GOVERNANCE_CURRENT_BODY, PRIVATE_GOVERNANCE_READER,
  privateGovernanceAuthorityViolations } from './private-governance-authority'
export const PRIVACY_ASSESSMENT_CURRENT_POLICY = 'ue_privacy_assessment_globally_current'
export const PRIVACY_ASSESSMENT_CURRENT_SCOPE = ['public.ue_operational_incidents','public.ue_governance_instrument_versions'] as const
export const PRIVACY_ASSESSMENT_CURRENT_EXPRESSION = `kind<>'privacy' OR status<>'closed' OR EXISTS(
 SELECT FROM public.ue_governance_instrument_versions assessment WHERE assessment.organization_id=ue_operational_incidents.organization_id
 AND assessment.instrument_kind='policy' AND assessment.instrument_key='privacy-notification.'||ue_operational_incidents.id::text
 AND assessment.approved_at IS NOT NULL
 AND public.ue_private_governance_current(ue_operational_incidents.organization_id,assessment.instrument_key,assessment.id,assessment.content_sha256,'current'))`
const quote=(text:string)=>`'${text.replaceAll("'","''")}'`
export function compilePrivacyAssessmentCurrentSql():string {
 return `DO $privacy_current$ BEGIN
 IF NOT EXISTS(SELECT FROM pg_class c WHERE c.oid=to_regclass('public.ue_operational_incidents') AND c.relkind='r'
  AND c.relrowsecurity AND c.relforcerowsecurity AND pg_get_userbyid(c.relowner)='ue_v2_owner')
  OR NOT EXISTS(SELECT FROM pg_proc f WHERE f.oid=to_regprocedure('public.ue_private_governance_current(uuid,text,uuid,text,text)')
   AND f.prosrc=${quote(PRIVATE_GOVERNANCE_CURRENT_BODY)} AND f.prosecdef AND pg_get_userbyid(f.proowner)='${PRIVATE_GOVERNANCE_READER}')
 THEN RAISE EXCEPTION 'PRIVACY_ASSESSMENT_CURRENT_CANONICAL_PREREQUISITES_REQUIRED';END IF;
 IF EXISTS(SELECT FROM pg_policy WHERE polrelid='public.ue_operational_incidents'::regclass AND polname='${PRIVACY_ASSESSMENT_CURRENT_POLICY}')
 THEN RAISE EXCEPTION 'PRIVACY_ASSESSMENT_CURRENT_EXISTING_POLICY_REQUIRES_RECONCILIATION';END IF;
 END $privacy_current$;
 CREATE POLICY ${PRIVACY_ASSESSMENT_CURRENT_POLICY} ON public.ue_operational_incidents AS RESTRICTIVE FOR UPDATE TO union_eyes_runtime
 USING(true) WITH CHECK(${PRIVACY_ASSESSMENT_CURRENT_EXPRESSION});`
}
// Independently pinned from the literal source-created component fixture, never an admission target.
export const PRIVACY_ASSESSMENT_CURRENT_DEPARSE: readonly string[] = ["((kind <> 'privacy'::text) OR (status <> 'closed'::text) OR (EXISTS ( SELECT\n   FROM ue_governance_instrument_versions assessment\n  WHERE ((assessment.organization_id = ue_operational_incidents.organization_id) AND (assessment.instrument_kind = 'policy'::text) AND (assessment.instrument_key = ('privacy-notification.'::text || (ue_operational_incidents.id)::text)) AND (assessment.approved_at IS NOT NULL) AND ue_private_governance_current(ue_operational_incidents.organization_id, assessment.instrument_key, assessment.id, assessment.content_sha256, 'current'::text)))))", "((kind <> 'privacy'::text) OR (status <> 'closed'::text) OR (EXISTS ( SELECT\n   FROM public.ue_governance_instrument_versions assessment\n  WHERE ((assessment.organization_id = ue_operational_incidents.organization_id) AND (assessment.instrument_kind = 'policy'::text) AND (assessment.instrument_key = ('privacy-notification.'::text || (ue_operational_incidents.id)::text)) AND (assessment.approved_at IS NOT NULL) AND public.ue_private_governance_current(ue_operational_incidents.organization_id, assessment.instrument_key, assessment.id, assessment.content_sha256, 'current'::text)))))"]
export const PRIVACY_ASSESSMENT_CURRENT_CATALOG_QUERY = `${PRIVATE_GOVERNANCE_CATALOG_QUERY}
 UNION ALL SELECT 'incident_current_policy',to_jsonb(row) FROM (
 SELECT pg_get_userbyid(c.relowner) AS owner,c.relkind,c.relrowsecurity,c.relforcerowsecurity,p.polname,p.polcmd,p.polpermissive,
 ARRAY(SELECT CASE WHEN role=0 THEN 'PUBLIC' ELSE pg_get_userbyid(role) END::text FROM unnest(p.polroles) role ORDER BY 1) AS roles,
 pg_get_expr(p.polqual,p.polrelid) AS using,pg_get_expr(p.polwithcheck,p.polrelid) AS check
 FROM pg_class c LEFT JOIN pg_policy p ON p.polrelid=c.oid AND p.polname='${PRIVACY_ASSESSMENT_CURRENT_POLICY}' WHERE c.oid='public.ue_operational_incidents'::regclass
 ) row`
export function privacyAssessmentCurrentViolations(rows:readonly Record<string,unknown>[]):string[]{
 const base=privateGovernanceAuthorityViolations(rows.filter(r=>r.facet!=='incident_current_policy'))
 const policies=rows.filter(r=>r.facet==='incident_current_policy').map(r=>r.value as Record<string,unknown>),p=policies[0]
 const normalized=(v:unknown)=>typeof v==='string'?v.replace(/\s+/g,' ').trim():v
 return base.length||policies.length!==1||!p||p.owner!=='ue_v2_owner'||p.relkind!=='r'||p.relrowsecurity!==true||p.relforcerowsecurity!==true
  ||p.polname!==PRIVACY_ASSESSMENT_CURRENT_POLICY||p.polcmd!=='w'||p.polpermissive!==false||JSON.stringify(p.roles)!==JSON.stringify(['union_eyes_runtime'])
  ||p.using!=='true'||!PRIVACY_ASSESSMENT_CURRENT_DEPARSE.some(value=>normalized(p.check)===normalized(value))
  ?[...base,'Exact global-current privacy assessment closure boundary differs']:[]
}
