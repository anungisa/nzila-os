import { canonicalAndChains, canonicalDumpExpression } from '../../scripts/bootstrap-v2/catalog-normalization'

export const PRIVACY_NOTICE_PARENT_POLICY = 'ue_privacy_notice_parent_authority'
export const PRIVACY_NOTICE_PARENT_SCOPE = ['public.ue_privacy_incident_notices', 'public.ue_operational_incidents'] as const
/** The parent is read with the caller's existing RLS. No title, participant list or caller assertion grants new authority. */
export const PRIVACY_NOTICE_PARENT_EXPRESSION = `(organization_id::text = NULLIF(current_setting('app.current_org_id',true),'')
 AND (SELECT user_management.auth_business_org_authorized(NULLIF(current_setting('app.current_org_id',true),'')::uuid,NULL::text[]))
 AND EXISTS(SELECT 1 FROM public.ue_operational_incidents parent
   WHERE parent.id=ue_privacy_incident_notices.incident_id
     AND parent.organization_id=ue_privacy_incident_notices.organization_id AND parent.kind='privacy'))`
/** Reviewed deparse of the source-created predicate; never populated from an admission target. */
export const PRIVACY_NOTICE_PARENT_CATALOG_EXPRESSION = `(((organization_id)::text = NULLIF(current_setting('app.current_org_id'::text, true), ''::text))
 AND ( SELECT user_management.auth_business_org_authorized((NULLIF(current_setting('app.current_org_id'::text, true), ''::text))::uuid, NULL::text[]) AS auth_business_org_authorized)
 AND (EXISTS ( SELECT 1 FROM ue_operational_incidents parent WHERE ((parent.id = ue_privacy_incident_notices.incident_id)
 AND (parent.organization_id = ue_privacy_incident_notices.organization_id) AND (parent.kind = 'privacy'::text)))))`

/** Additive AND boundary for all tenant notice operations. No grant, parent policy, trigger or SYSTEM capability changes. */
export function compilePrivacyNoticeParentAuthoritySql(): string {
  return `DO $notice_parent$ BEGIN
    IF EXISTS(SELECT FROM unnest(ARRAY['ue_privacy_incident_notices','ue_operational_incidents']) name
      WHERE NOT EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relname=name AND c.relkind='r' AND c.relrowsecurity AND c.relforcerowsecurity
          AND pg_get_userbyid(c.relowner)='ue_v2_owner'))
      OR to_regprocedure('user_management.auth_business_org_authorized(uuid,text[])') IS NULL
      THEN RAISE EXCEPTION 'UE_PRIVACY_NOTICE_CANONICAL_PARENT_REQUIRED'; END IF;
    IF EXISTS(SELECT FROM pg_policy WHERE polrelid='public.ue_privacy_incident_notices'::regclass
      AND polname='${PRIVACY_NOTICE_PARENT_POLICY}') THEN
      RAISE EXCEPTION 'UE_PRIVACY_NOTICE_EXISTING_PARENT_POLICY_REQUIRES_RECONCILIATION'; END IF;
  END $notice_parent$;
  CREATE POLICY ${PRIVACY_NOTICE_PARENT_POLICY} ON public.ue_privacy_incident_notices
    AS RESTRICTIVE FOR ALL TO union_eyes_runtime
    USING (${PRIVACY_NOTICE_PARENT_EXPRESSION}) WITH CHECK (${PRIVACY_NOTICE_PARENT_EXPRESSION});`
}

export const PRIVACY_NOTICE_PARENT_CATALOG_QUERY = `SELECT pg_get_userbyid(c.relowner) AS owner,c.relkind,c.relrowsecurity,c.relforcerowsecurity,
  p.polname,p.polcmd,p.polpermissive,
  ARRAY(SELECT CASE WHEN role=0 THEN 'PUBLIC'::text ELSE pg_get_userbyid(role)::text END FROM unnest(p.polroles) role ORDER BY 1) AS roles,
  pg_get_expr(p.polqual,p.polrelid) AS using,pg_get_expr(p.polwithcheck,p.polrelid) AS check,
  EXISTS(SELECT FROM pg_class parent JOIN pg_namespace pn ON pn.oid=parent.relnamespace
    WHERE pn.nspname='public' AND parent.relname='ue_operational_incidents' AND parent.relkind='r'
      AND parent.relrowsecurity AND parent.relforcerowsecurity AND pg_get_userbyid(parent.relowner)='ue_v2_owner') AS parent_forced,
  to_regprocedure('user_management.auth_business_org_authorized(uuid,text[])') IS NOT NULL AS canonical_session
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  LEFT JOIN pg_policy p ON p.polrelid=c.oid AND p.polname='${PRIVACY_NOTICE_PARENT_POLICY}'
  WHERE n.nspname='public' AND c.relname='ue_privacy_incident_notices'`
const expression = (value: unknown) => typeof value === 'string' ? canonicalAndChains(canonicalDumpExpression(value)).replace(/\s+/g, ' ').trim() : null
const exactExpression = (value: unknown) => [PRIVACY_NOTICE_PARENT_CATALOG_EXPRESSION,
  PRIVACY_NOTICE_PARENT_CATALOG_EXPRESSION.replace('FROM ue_operational_incidents parent', 'FROM public.ue_operational_incidents parent')].some(source => expression(value) === expression(source))
export function privacyNoticeParentAuthorityViolations(rows: readonly Record<string, unknown>[]): string[] {
  const row = rows[0]
  return rows.length === 1 && row.owner === 'ue_v2_owner' && row.relkind === 'r' && row.relrowsecurity === true && row.relforcerowsecurity === true
    && row.parent_forced === true && row.canonical_session === true && row.polname === PRIVACY_NOTICE_PARENT_POLICY
    && row.polcmd === '*' && row.polpermissive === false && JSON.stringify(row.roles) === JSON.stringify(['union_eyes_runtime'])
    && exactExpression(row.using) && exactExpression(row.check)
    ? [] : ['Exact restrictive canonical privacy-notice parent authority is absent or changed']
}
