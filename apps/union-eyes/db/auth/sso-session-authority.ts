/** An OIDC cookie confers no authority until the independent UE completion
 * transaction committed. The same current predicate protects cookie lookup,
 * raw business RLS and bridge-parent reads; a server-memory hook alone cannot. */
import { creatorAdminEdgeSql } from './closed-role-membership'
import { SSO_SESSION_CUSTODIAN } from './sso-session-roles'
export { compileSsoSessionAuthorizationStorageSql } from '../rls-storage-authority/sso-session-authorizations'

export const SSO_SESSION_AUTHORITY_SCOPE = [
  'public.ue_sso_session_authorizations', 'public.sso_providers', 'public.sso_provider_versions',
  'public.sso_oidc_attempts', 'public.platform_identity_bindings', 'user_management.user_sessions',
] as const
const purpose = 'external-provider-session-v1'
export const SSO_SESSION_TUPLE_BODY = `BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RETURN false;END IF;
 IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('ue:sso-provider:'||target_provider::text,0)) THEN RAISE EXCEPTION 'SSO_CURRENT_PROVIDER_BUSY' USING ERRCODE='40001';END IF;
 RETURN EXISTS(
 SELECT FROM user_management.user_sessions s
 JOIN public.sso_oidc_attempts a ON a.id=target_attempt AND a.provider_id=target_provider
  AND a.organization_id=row_org AND a.provider_version=row_version
 JOIN public.sso_providers p ON p.id=a.provider_id AND p.organization_id=a.organization_id
 JOIN public.sso_provider_versions v ON v.provider_id=p.id AND v.organization_id=p.organization_id AND v.version=p.active_version
 JOIN public.platform_identity_bindings b ON b.id::text=s.device_info->'externalAuthority'->>'bindingId'
 WHERE s.session_id=target_session AND s.user_id=row_user AND s.organization_id=row_org
 AND isfinite(s.expires_at) AND s.expires_at>clock_timestamp()
 AND a.claimed_at IS NOT NULL AND a.consumed_at IS NOT NULL AND isfinite(a.consumed_at)
 AND a.consumed_at>=a.claimed_at AND a.consumed_at<=clock_timestamp()
 AND p.provider_type='oidc' AND p.enabled AND p.active_version=row_version AND p.approved_by IS NOT NULL AND p.approved_at IS NOT NULL
 AND v.configuration->>'providerType'='oidc' AND v.configuration->>'oidcIssuer'=p.oidc_issuer
 AND v.configuration->>'oidcClientId'=p.oidc_client_id AND v.configuration->>'oidcClientSecret'=p.oidc_client_secret
 AND coalesce(v.configuration->'oidcScopes','[]'::jsonb)=coalesce(to_jsonb(p.oidc_scopes),'[]'::jsonb)
 AND coalesce(v.configuration->'requireGroups','[]'::jsonb)=coalesce(to_jsonb(p.require_groups),'[]'::jsonb)
 AND b.provider='ue-oidc:'||p.id::text AND b.platform_user_id=s.user_id AND b.state='active' AND b.verified_at IS NOT NULL
 AND s.device_info->>'purpose'='${purpose}'
 AND s.device_info-'purpose'-'externalAuthority'='{}'::jsonb
 AND(s.device_info->'externalAuthority')-'kind'-'attemptId'-'providerId'-'providerVersion'-'bindingId'-'bindingVerifiedAt'-'providerIdentitySha256'='{}'::jsonb
 AND s.device_info->'externalAuthority'->>'kind'='union-eyes-oidc-v1'
 AND s.device_info->'externalAuthority'->>'attemptId'=a.id::text
 AND s.device_info->'externalAuthority'->>'providerId'=p.id::text
 AND s.device_info->'externalAuthority'->>'providerVersion'=p.active_version::text
 AND(s.device_info->'externalAuthority'->>'bindingVerifiedAt')::timestamptz=b.verified_at
 AND s.device_info->'externalAuthority'->>'providerIdentitySha256'=encode(sha256(convert_to(octet_length(convert_to(b.provider,'UTF8'))::text||':'||b.provider||b.provider_subject,'UTF8')),'hex')
 ) IS TRUE;END`
export const SSO_SESSION_CURRENT_BODY = `DECLARE tagged boolean;linked boolean;allowed boolean;BEGIN
 SELECT(s.device_info->>'purpose'='${purpose}' OR coalesce(s.device_info,'{}'::jsonb)?'externalAuthority'),
 EXISTS(SELECT FROM public.ue_sso_session_authorizations a WHERE a.session_id=s.session_id)
 INTO tagged,linked FROM user_management.user_sessions s WHERE s.session_id=target_session;
 IF NOT FOUND THEN RETURN false;END IF;
 IF coalesce(tagged,false) IS FALSE AND linked IS FALSE THEN RETURN true;END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RETURN false;END IF;
 SELECT EXISTS(SELECT FROM public.ue_sso_session_authorizations a WHERE a.session_id=target_session AND a.revoked_at IS NULL
 AND public.ue_oidc_session_tuple_current(a.session_id,a.attempt_id,a.organization_id,a.provider_id,a.provider_version,a.user_id)) INTO allowed;
 RETURN coalesce(allowed,false);END`
export const SSO_SESSION_RECORD_BODY = `BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'SSO_COMPLETION_RETAINED';END IF;
 IF current_user<>'union_eyes_system' THEN RAISE EXCEPTION 'SSO_COMPLETION_SYSTEM_WRITER_REQUIRED';END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.revoked_at IS NOT NULL OR NEW.completed_at IS DISTINCT FROM statement_timestamp()
   OR public.ue_oidc_session_tuple_current(NEW.session_id,NEW.attempt_id,NEW.organization_id,NEW.provider_id,NEW.provider_version,NEW.user_id) IS NOT TRUE
  THEN RAISE EXCEPTION 'SSO_COMPLETION_EXACT_CURRENT_TUPLE_REQUIRED';END IF;
 ELSE
  IF OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS DISTINCT FROM statement_timestamp()
   OR(to_jsonb(NEW)-'revoked_at') IS DISTINCT FROM(to_jsonb(OLD)-'revoked_at')
  THEN RAISE EXCEPTION 'SSO_COMPLETION_DENY_ONLY_IMMUTABLE';END IF;
 END IF;RETURN NEW;END`
export const SSO_SESSION_TAG_BODY = `BEGIN
 IF TG_OP='DELETE' THEN
  IF(OLD.device_info->>'purpose'='${purpose}' OR coalesce(OLD.device_info,'{}'::jsonb)?'externalAuthority')
   AND(OLD.expires_at IS NULL OR NOT isfinite(OLD.expires_at) OR OLD.expires_at>clock_timestamp())
  THEN RAISE EXCEPTION 'SSO_LIVE_SESSION_DELETE_REFUSED';END IF;RETURN OLD;
 END IF;
 IF(OLD.device_info->>'purpose'='${purpose}' OR NEW.device_info->>'purpose'='${purpose}'
  OR coalesce(OLD.device_info,'{}'::jsonb)?'externalAuthority' OR coalesce(NEW.device_info,'{}'::jsonb)?'externalAuthority')
  AND(to_jsonb(NEW)-'is_active'-'last_used_at') IS DISTINCT FROM(to_jsonb(OLD)-'is_active'-'last_used_at')
 THEN RAISE EXCEPTION 'SSO_SESSION_AUTHORITY_IMMUTABLE';END IF;RETURN NEW;END`

export const SSO_SESSION_FUNCTIONS = [
  { schema: 'public', name: 'ue_oidc_session_tuple_current', args: 'target_session uuid,target_attempt uuid,row_org uuid,target_provider uuid,row_version integer,row_user text',
    types: 'uuid,uuid,uuid,uuid,integer,text', body: SSO_SESSION_TUPLE_BODY, returns: 'boolean', language: 'plpgsql', definer: true,
    callers: ['union_eyes_system'] },
  { schema: 'user_management', name: 'ue_oidc_session_current', args: 'target_session uuid', types: 'uuid', body: SSO_SESSION_CURRENT_BODY,
    returns: 'boolean', language: 'plpgsql', definer: true, callers: ['nzila_auth_lookup', 'nzila_auth_org_authority_reader'] },
  { schema: 'user_management', name: 'ue_oidc_session_record_guard', args: '', types: '', body: SSO_SESSION_RECORD_BODY,
    returns: 'trigger', language: 'plpgsql', definer: false, callers: [] },
  { schema: 'user_management', name: 'ue_oidc_session_tag_guard', args: '', types: '', body: SSO_SESSION_TAG_BODY,
    returns: 'trigger', language: 'plpgsql', definer: false, callers: [] },
] as const
const argumentTypes = (types: string) => types ? types.split(',').map(type => {
  const id = ({ uuid: '2950', integer: '23', text: '25' } as Record<string, string>)[type]
  if (!id) throw Error('Unsupported source-owned SSO function argument')
  return id
}).join(' ') : ''

const policies = [
  ['public.ue_sso_session_authorizations', 'ue_sso_completion_reader', SSO_SESSION_CUSTODIAN, 'true', false],
  ['public.sso_providers', 'ue_sso_current_provider_reader', SSO_SESSION_CUSTODIAN, 'true', false],
  ['public.sso_provider_versions', 'ue_sso_current_version_reader', SSO_SESSION_CUSTODIAN, 'true', false],
  ['public.sso_oidc_attempts', 'ue_sso_current_attempt_reader', SSO_SESSION_CUSTODIAN, 'true', false],
  ['public.platform_identity_bindings', 'ue_sso_current_binding_reader', SSO_SESSION_CUSTODIAN, 'true', false],
  ['user_management.user_sessions', 'ue_sso_current_session_reader', SSO_SESSION_CUSTODIAN, 'true', false],
  ['user_management.user_sessions', 'ue_sso_current_session_lookup', 'nzila_auth_lookup', 'user_management.ue_oidc_session_current(session_id)', true],
  ['user_management.user_sessions', 'ue_sso_current_session_business', 'nzila_auth_org_authority_reader', 'user_management.ue_oidc_session_current(session_id)', true],
] as const
const readerColumns: Record<string, readonly string[]> = {
  'public.sso_providers': ['id','organization_id','provider_type','enabled','active_version','approved_by','approved_at','oidc_issuer','oidc_client_id','oidc_client_secret','oidc_scopes','require_groups'],
  'public.sso_provider_versions': ['provider_id','organization_id','version','configuration'],
  'public.sso_oidc_attempts': ['id','organization_id','provider_id','provider_version','claimed_at','consumed_at'],
  'public.platform_identity_bindings': ['id','provider','provider_subject','platform_user_id','state','verified_at'],
  'user_management.user_sessions': ['session_id','user_id','organization_id','device_info','expires_at'],
}
const expectedReaderGrants = [JSON.stringify(['public.ue_sso_session_authorizations','','SELECT',false]),
  ...Object.entries(readerColumns).flatMap(([relation, columns]) => columns.map(column => JSON.stringify([relation,column,'SELECT',false])))].sort()
const readerGrantQuery = `SELECT n.nspname||'.'||c.relname AS relation,g.column_name,g.privilege_type,g.is_grantable
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL(
 SELECT ''::text AS column_name,a.privilege_type,a.is_grantable FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
 WHERE a.grantee=(SELECT oid FROM pg_roles WHERE rolname='${SSO_SESSION_CUSTODIAN}')
 UNION ALL SELECT at.attname,a.privilege_type,a.is_grantable FROM pg_attribute at CROSS JOIN LATERAL aclexplode(at.attacl) a
 WHERE at.attrelid=c.oid AND at.attnum>0 AND NOT at.attisdropped AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='${SSO_SESSION_CUSTODIAN}')) g
 WHERE n.nspname IN('public','user_management')`
export function compileSsoSessionAuthoritySql(): string {
  return `DO $sso_session_parent$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname IN('${SSO_SESSION_CUSTODIAN}','nzila_auth_lookup','nzila_auth_org_authority_reader')
 AND(rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication))
 OR(SELECT count(*) FROM pg_roles WHERE rolname IN('${SSO_SESSION_CUSTODIAN}','nzila_auth_lookup','nzila_auth_org_authority_reader'))<>3
 THEN RAISE EXCEPTION 'SSO_SESSION_CLOSED_ROLES_REQUIRED';END IF;
 IF NOT EXISTS(SELECT FROM pg_class WHERE oid='user_management.user_sessions'::regclass AND relrowsecurity AND relforcerowsecurity
 AND pg_get_userbyid(relowner)='ue_v2_owner')
 THEN RAISE EXCEPTION 'SSO_SESSION_FORCED_RLS_PARENT_REQUIRED';END IF;
 IF EXISTS(SELECT FROM unnest(ARRAY[${SSO_SESSION_AUTHORITY_SCOPE.map(name => `'${name}'`).join(',')}]) wanted(name)
 LEFT JOIN pg_class c ON c.oid=to_regclass(wanted.name) WHERE c.oid IS NULL OR c.relkind<>'r'
 OR pg_get_userbyid(c.relowner)<>'ue_v2_owner' OR NOT c.relrowsecurity OR NOT c.relforcerowsecurity)
 OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='user_management' AND pg_get_userbyid(nspowner)='ue_v2_owner')
 THEN RAISE EXCEPTION 'SSO_SESSION_EXACT_CANONICAL_PARENTS_REQUIRED';END IF;
 IF EXISTS(SELECT FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname='${SSO_SESSION_CUSTODIAN}'))
 OR EXISTS(SELECT FROM pg_auth_members WHERE roleid=(SELECT oid FROM pg_roles WHERE rolname='${SSO_SESSION_CUSTODIAN}')
 AND member<>(SELECT oid FROM pg_roles WHERE rolname='ue_v2_owner'))
 THEN RAISE EXCEPTION 'SSO_SESSION_CUSTODIAN_MEMBERSHIP_DRIFT';END IF;
 IF EXISTS(${readerGrantQuery})
 OR EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a WHERE a.grantee=(SELECT oid FROM pg_roles WHERE rolname='${SSO_SESSION_CUSTODIAN}'))
 OR EXISTS(SELECT FROM pg_proc WHERE proowner=(SELECT oid FROM pg_roles WHERE rolname='${SSO_SESSION_CUSTODIAN}'))
 OR EXISTS(SELECT FROM pg_class WHERE relowner=(SELECT oid FROM pg_roles WHERE rolname='${SSO_SESSION_CUSTODIAN}'))
 THEN RAISE EXCEPTION 'SSO_SESSION_CUSTODIAN_EMPTY_PREIMAGE_REQUIRED';END IF;
 END $sso_session_parent$;
 GRANT USAGE ON SCHEMA public TO ${SSO_SESSION_CUSTODIAN};GRANT USAGE ON SCHEMA user_management TO ${SSO_SESSION_CUSTODIAN};
 GRANT SELECT ON public.ue_sso_session_authorizations TO ${SSO_SESSION_CUSTODIAN};
 GRANT SELECT(id,organization_id,provider_type,enabled,active_version,approved_by,approved_at,oidc_issuer,oidc_client_id,oidc_client_secret,oidc_scopes,require_groups) ON public.sso_providers TO ${SSO_SESSION_CUSTODIAN};
 GRANT SELECT(provider_id,organization_id,version,configuration) ON public.sso_provider_versions TO ${SSO_SESSION_CUSTODIAN};
 GRANT SELECT(id,organization_id,provider_id,provider_version,claimed_at,consumed_at) ON public.sso_oidc_attempts TO ${SSO_SESSION_CUSTODIAN};
 GRANT SELECT(id,provider,provider_subject,platform_user_id,state,verified_at) ON public.platform_identity_bindings TO ${SSO_SESSION_CUSTODIAN};
 GRANT SELECT(session_id,user_id,organization_id,device_info,expires_at) ON user_management.user_sessions TO ${SSO_SESSION_CUSTODIAN};
 GRANT CREATE ON SCHEMA public TO ${SSO_SESSION_CUSTODIAN};GRANT CREATE ON SCHEMA user_management TO ${SSO_SESSION_CUSTODIAN};
 ${SSO_SESSION_FUNCTIONS.map(f => `CREATE FUNCTION ${f.schema}.${f.name}(${f.args}) RETURNS ${f.returns} LANGUAGE ${f.language} VOLATILE SECURITY ${f.definer ? 'DEFINER' : 'INVOKER'} SET search_path=pg_catalog AS $sso_session$${f.body}$sso_session$;
 ALTER FUNCTION ${f.schema}.${f.name}(${f.types}) OWNER TO ${f.definer ? SSO_SESSION_CUSTODIAN : 'ue_v2_owner'};
 REVOKE ALL ON FUNCTION ${f.schema}.${f.name}(${f.types}) FROM PUBLIC,union_eyes_runtime,union_eyes_system;
${f.callers.length ? `GRANT EXECUTE ON FUNCTION ${f.schema}.${f.name}(${f.types}) TO ${f.callers.join(',')};` : ''}`).join('\n')}
 REVOKE CREATE ON SCHEMA public FROM ${SSO_SESSION_CUSTODIAN};REVOKE CREATE ON SCHEMA user_management FROM ${SSO_SESSION_CUSTODIAN};
 ${policies.map(([table, name, role, expression, restrictive]) => `CREATE POLICY ${name} ON ${table}${restrictive ? ' AS RESTRICTIVE' : ''} FOR SELECT TO ${role} USING(${expression});`).join('\n')}
 CREATE TRIGGER ue_sso_completion_immutable BEFORE INSERT OR UPDATE OR DELETE ON public.ue_sso_session_authorizations FOR EACH ROW EXECUTE FUNCTION user_management.ue_oidc_session_record_guard();
 CREATE TRIGGER ue_sso_session_tag_immutable BEFORE UPDATE OR DELETE ON user_management.user_sessions FOR EACH ROW EXECUTE FUNCTION user_management.ue_oidc_session_tag_guard();`
}

export const SSO_SESSION_AUTHORITY_CATALOG_QUERY = `
 SELECT 'function' AS facet,to_jsonb(f) AS value FROM(SELECT n.nspname AS schema,p.proname AS name,p.prosrc AS body,p.prosecdef,p.provolatile,
 p.proconfig,pg_get_userbyid(p.proowner) AS owner,p.prorettype::regtype::text AS returns,l.lanname AS language,
 p.proargtypes::text AS argument_types,p.proargnames,p.proargmodes,p.proallargtypes,p.pronargdefaults,p.proisstrict,p.proleakproof,p.proretset,
 ARRAY(SELECT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||':'||a.privilege_type||':'||a.is_grantable::text
 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a ORDER BY 1) AS privileges
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
 WHERE n.nspname IN('public','user_management') AND p.proname IN(${SSO_SESSION_FUNCTIONS.map(f => `'${f.name}'`).join(',')})) f
 UNION ALL SELECT 'policy',to_jsonb(p) FROM(SELECT n.nspname||'.'||c.relname AS relation,p.polname AS name,p.polpermissive,p.polcmd,
 ARRAY(SELECT rolname FROM pg_roles WHERE oid=ANY(p.polroles) ORDER BY rolname) AS roles,pg_get_expr(p.polqual,p.polrelid) AS expression
 FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE p.polname IN(${policies.map(([,name]) => `'${name}'`).join(',')})) p
 UNION ALL SELECT 'trigger',to_jsonb(t) FROM(SELECT n.nspname||'.'||c.relname AS relation,t.tgname AS name,t.tgtype::int AS type,
 t.tgenabled,t.tgisinternal,t.tgnargs,t.tgattr::text AS columns,t.tgqual IS NULL AS no_when,t.tgfoid::regproc::text AS function,
 t.tgdeferrable,t.tginitdeferred,t.tgconstraint::text AS constraint
 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE t.tgname IN('ue_sso_completion_immutable','ue_sso_session_tag_immutable')) t
 UNION ALL SELECT 'parent',jsonb_build_object('relation',n.nspname||'.'||c.relname,'forced',c.relrowsecurity AND c.relforcerowsecurity,'owner',pg_get_userbyid(c.relowner))
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.oid IN(${SSO_SESSION_AUTHORITY_SCOPE.map(name => `'${name}'::regclass`).join(',')})
 UNION ALL SELECT 'readerGrant',to_jsonb(g) FROM(${readerGrantQuery}) g
 UNION ALL SELECT 'schemaGrant',jsonb_build_object('schema',n.nspname,'privilege',a.privilege_type,'grantable',a.is_grantable)
 FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
 WHERE a.grantee=(SELECT oid FROM pg_roles WHERE rolname='${SSO_SESSION_CUSTODIAN}')
 UNION ALL SELECT 'role',jsonb_build_object('name',rolname,'safe',NOT(rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication),
 'outbound',EXISTS(SELECT FROM pg_auth_members WHERE member=r.oid),'unexpectedInbound',EXISTS(SELECT FROM pg_auth_members m JOIN pg_roles p ON p.oid=m.member WHERE m.roleid=r.oid AND p.rolname<>'ue_v2_owner' AND NOT ${creatorAdminEdgeSql('m')}))
 FROM pg_roles r WHERE rolname IN('${SSO_SESSION_CUSTODIAN}','nzila_auth_lookup','nzila_auth_org_authority_reader')`
const bodyNormal = (value: unknown) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : value
const normal = (value: unknown) => typeof value === 'string' ? value.replace(/\s+/g, ' ').replaceAll('(', '').replaceAll(')', '').trim() : value
export function ssoSessionAuthorityViolations(rows: readonly Record<string, unknown>[]): string[] {
  const problems: string[] = []
  const facet = (kind: string) => rows.filter(r => r.facet === kind).map(r => r.value as Record<string, unknown>)
  const functions = facet('function')
  if (functions.length !== SSO_SESSION_FUNCTIONS.length) problems.push('Complete SSO session function set required')
  for (const expected of SSO_SESSION_FUNCTIONS) {
    const found = functions.filter(f => f.name === expected.name), f = found[0]
    const owner = expected.definer ? SSO_SESSION_CUSTODIAN : 'ue_v2_owner'
    const acl = [owner+':EXECUTE:false', ...expected.callers.map(role => `${role}:EXECUTE:false`)].sort()
    if (found.length !== 1 || !f || f.schema !== expected.schema || bodyNormal(f.body) !== bodyNormal(expected.body) || f.prosecdef !== expected.definer
      || f.provolatile !== 'v' || f.owner !== owner || f.returns !== expected.returns || f.language !== expected.language
      || f.argument_types !== argumentTypes(expected.types) || f.proisstrict !== false || f.proleakproof !== false || f.proretset !== false
      || f.pronargdefaults !== 0 || f.proargmodes !== null || f.proallargtypes !== null
      || JSON.stringify(f.proargnames) !== JSON.stringify(expected.args ? expected.args.split(',').map(arg => arg.trim().split(' ')[0]) : null)
      || JSON.stringify(f.proconfig) !== JSON.stringify(['search_path=pg_catalog']) || JSON.stringify(f.privileges) !== JSON.stringify(acl))
      problems.push(`Exact SSO session function differs: ${expected.name}`)
  }
  const actualPolicies = facet('policy')
  if (actualPolicies.length !== policies.length) problems.push('Complete SSO restrictive/reader policy set required')
  for (const [relation, name, role, expression, restrictive] of policies) {
    const found = actualPolicies.filter(p => p.name === name), p = found[0]
    if (found.length !== 1 || !p || p.relation !== relation || p.polpermissive !== !restrictive || p.polcmd !== 'r'
      || JSON.stringify(p.roles) !== JSON.stringify([role]) || normal(p.expression) !== normal(expression)) problems.push(`Exact SSO session policy differs: ${name}`)
  }
  const triggers = facet('trigger')
  if (triggers.length !== 2) problems.push('Complete SSO session guard set required')
  for (const [relation, name, type, fn] of [
    ['public.ue_sso_session_authorizations','ue_sso_completion_immutable',31,'ue_oidc_session_record_guard'],
    ['user_management.user_sessions','ue_sso_session_tag_immutable',27,'ue_oidc_session_tag_guard'],
  ] as const) {
    const found = triggers.filter(t => t.name === name), t = found[0]
    if (found.length !== 1 || !t || t.relation !== relation || t.type !== type || t.tgenabled !== 'O' || t.tgisinternal !== false
      || t.tgnargs !== 0 || t.columns !== '' || t.no_when !== true || t.function !== `user_management.${fn}`
      || t.tgdeferrable !== false || t.tginitdeferred !== false || t.constraint !== '0') problems.push(`Exact SSO session guard differs: ${name}`)
  }
  const parents = facet('parent')
  if (parents.length !== SSO_SESSION_AUTHORITY_SCOPE.length || SSO_SESSION_AUTHORITY_SCOPE.some(relation => {
    const found = parents.filter(p => p.relation === relation)
    return found.length !== 1 || found[0]?.forced !== true || found[0]?.owner !== 'ue_v2_owner'
  })) problems.push('SSO session restrictive RLS parents differ')
  const grants = facet('readerGrant').map(g => JSON.stringify([g.relation,g.column_name,g.privilege_type,g.is_grantable])).sort()
  if (JSON.stringify(grants) !== JSON.stringify(expectedReaderGrants)) problems.push('SSO session custodian exact column authority differs')
  const schemaGrants = facet('schemaGrant').map(g => JSON.stringify([g.schema,g.privilege,g.grantable])).sort()
  if (JSON.stringify(schemaGrants) !== JSON.stringify([JSON.stringify(['public','USAGE',false]),JSON.stringify(['user_management','USAGE',false])])) problems.push('SSO session custodian exact schema authority differs')
  const roles = facet('role'), custodian = roles.filter(r => r.name === SSO_SESSION_CUSTODIAN)
  if (roles.length !== 3 || roles.some(r => r.safe !== true) || custodian.length !== 1 || custodian[0]?.outbound !== false || custodian[0]?.unexpectedInbound !== false) problems.push('SSO session custodian or consumer closed role differs')
  return problems
}

/** Empty prospective installation only. Every retained completion is a real
 * deny/authorization fact, so used installations require preserving recovery. */
export function compileSsoSessionAuthorityRollbackSql(): string {
  const literal = (value: string) => `'${value.replaceAll("'", "''")}'`
  const functions = SSO_SESSION_FUNCTIONS.map(f => `
 IF NOT EXISTS(SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
 WHERE p.oid=to_regprocedure('${f.schema}.${f.name}(${f.types})') AND n.nspname='${f.schema}'
 AND p.prosrc=${literal(f.body)} AND pg_get_userbyid(p.proowner)='${f.definer ? SSO_SESSION_CUSTODIAN : 'ue_v2_owner'}' AND p.prosecdef=${f.definer}
 AND p.provolatile='v' AND p.proconfig=ARRAY['search_path=pg_catalog'] AND p.prorettype='${f.returns}'::regtype
 AND l.lanname='${f.language}' AND p.proargtypes::text='${argumentTypes(f.types)}'
 AND NOT p.proisstrict AND NOT p.proleakproof AND NOT p.proretset AND p.pronargdefaults=0
 AND p.proargmodes IS NULL AND p.proallargtypes IS NULL
 AND ARRAY(SELECT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END||':'||a.privilege_type||':'||a.is_grantable::text
 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a ORDER BY 1)
 =ARRAY[${[(f.definer ? SSO_SESSION_CUSTODIAN : 'ue_v2_owner')+':EXECUTE:false', ...f.callers.map(role => `${role}:EXECUTE:false`)].sort().map(literal).join(',')}])
 THEN RAISE EXCEPTION 'SSO_SESSION_ROLLBACK_EXACT_FUNCTION_REQUIRED:${f.name}';END IF;`).join('\n')
  const policyChecks = policies.map(([relation, name, role, expression, restrictive]) => `
 IF NOT EXISTS(SELECT FROM pg_policy p WHERE p.polrelid='${relation}'::regclass AND p.polname='${name}'
 AND p.polcmd='r' AND p.polpermissive=${!restrictive} AND p.polroles=ARRAY[(SELECT oid FROM pg_roles WHERE rolname='${role}')]
 AND regexp_replace(pg_get_expr(p.polqual,p.polrelid),'[[:space:]()]','','g')=${literal(expression.replace(/[\s()]/g, ''))})
 THEN RAISE EXCEPTION 'SSO_SESSION_ROLLBACK_EXACT_POLICY_REQUIRED:${name}';END IF;`).join('\n')
  return `DO $sso_session_rollback$ BEGIN
 IF EXISTS(SELECT FROM public.ue_sso_session_authorizations) THEN RAISE EXCEPTION 'SSO_SESSION_ROLLBACK_RETAINED_COMPLETION_REQUIRES_PRESERVING_RECOVERY';END IF;
 IF EXISTS(SELECT FROM user_management.user_sessions WHERE device_info->>'purpose'='${purpose}' OR coalesce(device_info,'{}'::jsonb)?'externalAuthority')
 THEN RAISE EXCEPTION 'SSO_SESSION_ROLLBACK_RETAINED_TAGGED_SESSION_REQUIRES_PRESERVING_RECOVERY';END IF;
 IF EXISTS(SELECT FROM unnest(ARRAY[${SSO_SESSION_AUTHORITY_SCOPE.map(literal).join(',')}]) wanted(name)
 LEFT JOIN pg_class c ON c.oid=to_regclass(wanted.name) WHERE c.oid IS NULL OR c.relkind<>'r'
 OR pg_get_userbyid(c.relowner)<>'ue_v2_owner' OR NOT c.relrowsecurity OR NOT c.relforcerowsecurity)
 THEN RAISE EXCEPTION 'SSO_SESSION_ROLLBACK_EXACT_PARENTS_REQUIRED';END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname IN('${SSO_SESSION_CUSTODIAN}','nzila_auth_lookup','nzila_auth_org_authority_reader')
 AND(rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication))
 THEN RAISE EXCEPTION 'SSO_SESSION_ROLLBACK_CLOSED_ROLES_REQUIRED';END IF;
 IF(SELECT coalesce(jsonb_agg(jsonb_build_array(n.nspname,a.privilege_type,a.is_grantable) ORDER BY n.nspname COLLATE "C",a.privilege_type COLLATE "C"),'[]'::jsonb)
 FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
 WHERE a.grantee=(SELECT oid FROM pg_roles WHERE rolname='${SSO_SESSION_CUSTODIAN}'))<>'[["public","USAGE",false],["user_management","USAGE",false]]'::jsonb
 THEN RAISE EXCEPTION 'SSO_SESSION_ROLLBACK_EXACT_SCHEMA_ACL_REQUIRED';END IF;
 IF(SELECT coalesce(jsonb_agg(jsonb_build_array(relation,column_name,privilege_type,is_grantable) ORDER BY relation COLLATE "C",column_name COLLATE "C",privilege_type COLLATE "C"),'[]'::jsonb)
 FROM(${readerGrantQuery}) g)<>${literal(JSON.stringify(expectedReaderGrants.map(row => JSON.parse(row))))}::jsonb
 THEN RAISE EXCEPTION 'SSO_SESSION_ROLLBACK_EXACT_COLUMN_ACL_REQUIRED';END IF;
${functions}
${policyChecks}
${[['public.ue_sso_session_authorizations','ue_sso_completion_immutable',31,'ue_oidc_session_record_guard'],
    ['user_management.user_sessions','ue_sso_session_tag_immutable',27,'ue_oidc_session_tag_guard']].map(([relation,name,type,fn]) => `
 IF NOT EXISTS(SELECT FROM pg_trigger t WHERE t.tgrelid='${relation}'::regclass AND t.tgname='${name}' AND t.tgtype=${type}
 AND t.tgenabled='O' AND NOT t.tgisinternal AND t.tgnargs=0 AND t.tgattr=''::int2vector AND t.tgqual IS NULL
 AND NOT t.tgdeferrable AND NOT t.tginitdeferred AND t.tgconstraint=0
 AND t.tgfoid='user_management.${fn}()'::regprocedure)
 THEN RAISE EXCEPTION 'SSO_SESSION_ROLLBACK_EXACT_TRIGGER_REQUIRED:${name}';END IF;`).join('\n')}
 END $sso_session_rollback$;
 ${policies.map(([relation,name]) => `DROP POLICY ${name} ON ${relation};`).join('\n')}
 DROP TRIGGER ue_sso_session_tag_immutable ON user_management.user_sessions;
 DROP TRIGGER ue_sso_completion_immutable ON public.ue_sso_session_authorizations;
 ${[...SSO_SESSION_FUNCTIONS].reverse().map(f => `DROP FUNCTION ${f.schema}.${f.name}(${f.types});`).join('\n')}
 DROP TABLE public.ue_sso_session_authorizations;
 REVOKE ALL ON SCHEMA public,user_management FROM ${SSO_SESSION_CUSTODIAN};
 REVOKE ALL ON TABLE public.sso_providers,public.sso_provider_versions,public.sso_oidc_attempts,public.platform_identity_bindings,user_management.user_sessions FROM ${SSO_SESSION_CUSTODIAN};
 REVOKE SELECT(id,organization_id,provider_type,enabled,active_version,approved_by,approved_at,oidc_issuer,oidc_client_id,oidc_client_secret,oidc_scopes,require_groups) ON public.sso_providers FROM ${SSO_SESSION_CUSTODIAN};
 REVOKE SELECT(provider_id,organization_id,version,configuration) ON public.sso_provider_versions FROM ${SSO_SESSION_CUSTODIAN};
 REVOKE SELECT(id,organization_id,provider_id,provider_version,claimed_at,consumed_at) ON public.sso_oidc_attempts FROM ${SSO_SESSION_CUSTODIAN};
 REVOKE SELECT(id,provider,provider_subject,platform_user_id,state,verified_at) ON public.platform_identity_bindings FROM ${SSO_SESSION_CUSTODIAN};
 REVOKE SELECT(session_id,user_id,organization_id,device_info,expires_at) ON user_management.user_sessions FROM ${SSO_SESSION_CUSTODIAN};`
}
