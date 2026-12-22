/** A shared fence between an OIDC decision and every physical provider change.
 * No new table/column authority or SECURITY DEFINER role is introduced. */
import type { PhysicalGuardContract } from './physical-guard-catalog'
export const SSO_PROVIDER_CURRENT_SCOPE = ['public.sso_providers'] as const
export const SSO_PROVIDER_CURRENT_FUNCTION = 'ue_sso_provider_current_fence'
export const SSO_PROVIDER_CURRENT_TRIGGER = 'ue_sso_provider_current_change'
export const SSO_PROVIDER_CURRENT_BODY = `BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'SSO_CURRENT_READ_COMMITTED_REQUIRED';END IF;
 IF TG_TABLE_SCHEMA<>'public' OR TG_TABLE_NAME<>'sso_providers' OR TG_OP NOT IN('UPDATE','DELETE') THEN RAISE EXCEPTION 'SSO_CURRENT_PROVIDER_TRIGGER_SCOPE_REQUIRED';END IF;
 IF TG_OP='UPDATE' AND(NEW.id IS DISTINCT FROM OLD.id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.provider_type IS DISTINCT FROM OLD.provider_type)
 THEN RAISE EXCEPTION 'SSO_CURRENT_PROVIDER_IDENTITY_IMMUTABLE';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ue:sso-provider:'||OLD.id::text,0));
 IF TG_OP='DELETE' THEN RETURN OLD;END IF;RETURN NEW;
END`
export const SSO_PROVIDER_CURRENT_GUARD: PhysicalGuardContract = {
  securityCompanionId: 'sso-provider-current',
  source: 'apps/union-eyes/db/auth/sso-provider-current-authority.ts', references: [], tables: ['sso_providers'], constraints: [],
  functions: [{ name: SSO_PROVIDER_CURRENT_FUNCTION, body: SSO_PROVIDER_CURRENT_BODY, returns: 'trigger', args: '',
    volatility: 'v', language: 'plpgsql', path: 'pg_catalog', callable: false }],
  triggers: [{ table_name: 'sso_providers', name: SSO_PROVIDER_CURRENT_TRIGGER, function_name: SSO_PROVIDER_CURRENT_FUNCTION,
    tgtype: 27, tgdeferrable: false, tginitdeferred: false, args_hex: '',
    definition: `CREATE TRIGGER ${SSO_PROVIDER_CURRENT_TRIGGER} BEFORE UPDATE OR DELETE ON public.sso_providers FOR EACH ROW EXECUTE FUNCTION public.${SSO_PROVIDER_CURRENT_FUNCTION}();` }],
}
export function compileSsoProviderCurrentAuthoritySql() {
  return `DO $sso_parent$ BEGIN
 IF NOT EXISTS(SELECT FROM pg_class c WHERE c.oid=to_regclass('public.sso_providers') AND c.relkind='r'
 AND c.relrowsecurity AND c.relforcerowsecurity AND pg_get_userbyid(c.relowner)='ue_v2_owner')
 THEN RAISE EXCEPTION 'SSO_CURRENT_CANONICAL_PARENT_REQUIRED';END IF;
 IF to_regprocedure('public.${SSO_PROVIDER_CURRENT_FUNCTION}()') IS NOT NULL
 OR EXISTS(SELECT FROM pg_trigger WHERE tgrelid='public.sso_providers'::regclass AND tgname='${SSO_PROVIDER_CURRENT_TRIGGER}')
 THEN RAISE EXCEPTION 'SSO_CURRENT_EXISTING_SOURCE_RECONCILIATION_REQUIRED';END IF;
 END $sso_parent$;
CREATE FUNCTION public.${SSO_PROVIDER_CURRENT_FUNCTION}() RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $sso_current$${SSO_PROVIDER_CURRENT_BODY}$sso_current$;
ALTER FUNCTION public.${SSO_PROVIDER_CURRENT_FUNCTION}() OWNER TO ue_v2_owner;
REVOKE ALL ON FUNCTION public.${SSO_PROVIDER_CURRENT_FUNCTION}() FROM PUBLIC;
CREATE TRIGGER ${SSO_PROVIDER_CURRENT_TRIGGER} BEFORE UPDATE OR DELETE ON public.sso_providers FOR EACH ROW EXECUTE FUNCTION public.${SSO_PROVIDER_CURRENT_FUNCTION}();`
}
export const SSO_PROVIDER_CURRENT_CATALOG_QUERY = `SELECT pg_get_userbyid(c.relowner) AS table_owner,c.relkind,c.relrowsecurity,c.relforcerowsecurity,
 p.prosrc,p.prosecdef,p.provolatile,p.proconfig,pg_get_userbyid(p.proowner) AS function_owner,
 ARRAY(SELECT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||':'||a.privilege_type||':'||a.is_grantable::text
 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a ORDER BY 1) AS privileges,
 t.tgname,t.tgtype::int AS trigger_type,t.tgenabled,t.tgisinternal,t.tgnargs,t.tgattr::text AS trigger_columns,t.tgqual IS NULL AS no_when,
 t.tgconstraint::text AS trigger_constraint,t.tgfoid=p.oid AS exact_function
 FROM pg_class c LEFT JOIN pg_trigger t ON t.tgrelid=c.oid AND t.tgname='${SSO_PROVIDER_CURRENT_TRIGGER}'
 LEFT JOIN pg_proc p ON p.oid=t.tgfoid AND p.oid=to_regprocedure('public.${SSO_PROVIDER_CURRENT_FUNCTION}()')
 WHERE c.oid=to_regclass('public.sso_providers')`
export function ssoProviderCurrentAuthorityViolations(rows: readonly Record<string, unknown>[]): string[] {
  const row = rows[0], normal = (value: unknown) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : value
  return rows.length !== 1 || !row || row.table_owner !== 'ue_v2_owner' || row.relkind !== 'r'
    || row.relrowsecurity !== true || row.relforcerowsecurity !== true || row.function_owner !== 'ue_v2_owner'
    || row.prosecdef !== false || row.provolatile !== 'v' || normal(row.prosrc) !== normal(SSO_PROVIDER_CURRENT_BODY)
    || JSON.stringify(row.proconfig) !== JSON.stringify(['search_path=pg_catalog'])
    || JSON.stringify(row.privileges) !== JSON.stringify(['ue_v2_owner:EXECUTE:false'])
    || row.tgname !== SSO_PROVIDER_CURRENT_TRIGGER || row.trigger_type !== 27 || row.tgenabled !== 'O' || row.tgisinternal !== false
    || row.tgnargs !== 0 || row.trigger_columns !== '' || row.no_when !== true || row.trigger_constraint !== '0' || row.exact_function !== true
    ? ['Exact current SSO provider change fence differs'] : []
}
export function compileSsoProviderCurrentAuthorityRollbackSql() {
  const escapedBody = SSO_PROVIDER_CURRENT_BODY.replaceAll("'", "''")
  return `DO $sso_rollback$ BEGIN
 IF NOT EXISTS(SELECT FROM pg_proc p JOIN pg_trigger t ON t.tgfoid=p.oid JOIN pg_class c ON c.oid=t.tgrelid
 WHERE p.oid=to_regprocedure('public.${SSO_PROVIDER_CURRENT_FUNCTION}()') AND c.oid='public.sso_providers'::regclass
 AND pg_get_userbyid(c.relowner)='ue_v2_owner' AND c.relrowsecurity AND c.relforcerowsecurity
 AND pg_get_userbyid(p.proowner)='ue_v2_owner' AND NOT p.prosecdef AND p.provolatile='v' AND p.proconfig=ARRAY['search_path=pg_catalog']
 AND ARRAY(SELECT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||':'||a.privilege_type||':'||a.is_grantable::text
 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a ORDER BY 1)=ARRAY['ue_v2_owner:EXECUTE:false']
 AND p.prosrc='${escapedBody}' AND t.tgname='${SSO_PROVIDER_CURRENT_TRIGGER}' AND t.tgtype=27 AND t.tgenabled='O'
 AND NOT t.tgisinternal AND t.tgnargs=0 AND t.tgattr=''::int2vector AND t.tgqual IS NULL AND t.tgconstraint=0)
 THEN RAISE EXCEPTION 'SSO_CURRENT_ROLLBACK_EXACT_SOURCE_REQUIRED';END IF;
 END $sso_rollback$;
DROP TRIGGER ${SSO_PROVIDER_CURRENT_TRIGGER} ON public.sso_providers;
DROP FUNCTION public.${SSO_PROVIDER_CURRENT_FUNCTION}();`
}
