/** Closed worker access to retained signing governance. No credential, mutation or provider operation. */
import { creatorAdminEdgeSql } from './closed-role-membership'
import authPolicyDeparse from './nar-signing-auth-policy-deparse.json'
import { ACTIVE_RECUSAL_SQL } from '../../lib/authority/common'
import { ROLE_CAPACITIES } from '../../lib/authority/capacity'
import { PLATFORM_ORGANIZATION_ID, PLATFORM_ORGANIZATION_ROLE_CAPACITIES } from '../../lib/authority/platform-organization'
const reader = 'nzila_auth_org_authority_reader'
const lit = (v: string) => `'${v.replaceAll("'", "''")}'`
const capacities = (map: Readonly<Record<string, readonly string[]>>) => `CASE lower(member.role) ${Object.entries(map).map(([role,caps]) => `WHEN ${lit(role)} THEN ARRAY[${caps.map(lit).join(',')}]::text[]`).join(' ')} ELSE '{}'::text[] END`
export const NAR_SIGNING_CURRENT_BODY = `
DECLARE caller text:=coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user);
 prior_org text:=current_setting('ue.nar_signing_org',true); prior_people text:=current_setting('ue.nar_signing_people',true); selected record; q record; answer jsonb; current_count integer; valid_votes integer;
BEGIN
 IF caller<>'union_eyes_system' OR row_org IS NULL THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ue_nar_signing_org:'||row_org::text,0));
 PERFORM set_config('ue.nar_signing_org',row_org::text,true);
 IF historical_version IS NULL THEN
  SELECT count(*) INTO current_count FROM public.ue_governance_instrument_versions v
   WHERE v.organization_id=row_org AND v.instrument_kind='policy' AND v.instrument_key LIKE 'nar-signing-identity.'||row_org::text||'.%'
    AND v.approved_at IS NOT NULL AND v.version=(SELECT max(n.version) FROM public.ue_governance_instrument_versions n
      WHERE n.organization_id=row_org AND n.instrument_kind='policy' AND n.instrument_key=v.instrument_key AND n.approved_at IS NOT NULL)
    AND v.content->>'state'='activation_approved'
    AND (v.content->'activationWindow'->>'notBefore')::timestamptz<=clock_timestamp()
    AND (v.content->'activationWindow'->>'expiresAt')::timestamptz>clock_timestamp();
  IF current_count<>1 THEN PERFORM set_config('ue.nar_signing_org',coalesce(prior_org,''),true); PERFORM set_config('ue.nar_signing_people',coalesce(prior_people,''),true); RETURN NULL; END IF;
  SELECT v.id,v.instrument_key,v.approved_at,v.version,v.content,v.content_sha256,v.authored_by,v.approval_request_id INTO selected FROM public.ue_governance_instrument_versions v
   WHERE v.organization_id=row_org AND v.instrument_kind='policy' AND v.instrument_key LIKE 'nar-signing-identity.'||row_org::text||'.%'
    AND v.approved_at IS NOT NULL AND v.version=(SELECT max(n.version) FROM public.ue_governance_instrument_versions n
      WHERE n.organization_id=row_org AND n.instrument_kind='policy' AND n.instrument_key=v.instrument_key AND n.approved_at IS NOT NULL)
    AND v.content->>'state'='activation_approved'
    AND (v.content->'activationWindow'->>'notBefore')::timestamptz<=clock_timestamp()
    AND (v.content->'activationWindow'->>'expiresAt')::timestamptz>clock_timestamp();
  SELECT r.id,r.required_approvals,r.named_approver_ids,r.proposed_by,r.subject_author_id,r.adverse_user_ids,r.eligible_capacities INTO q FROM public.ue_authority_approval_requests r WHERE r.organization_id=row_org AND r.id=selected.approval_request_id
    AND r.subject_type='instrument_version' AND r.subject_id=selected.id AND r.status='satisfied' AND r.risk_class='critical'
    AND r.required_approvals>=2 AND r.required_approvals<=10 AND cardinality(r.named_approver_ids) BETWEEN 2 AND 10
    AND r.proposed_by=selected.authored_by AND r.subject_author_id=selected.authored_by;
  IF NOT FOUND THEN PERFORM set_config('ue.nar_signing_org',coalesce(prior_org,''),true); PERFORM set_config('ue.nar_signing_people',coalesce(prior_people,''),true); RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('ue.case-mail.principal:'||person,0)) FROM (SELECT DISTINCT person FROM unnest(q.named_approver_ids::text[]) person ORDER BY person) people;
  PERFORM pg_advisory_xact_lock(hashtextextended('ue.case-mail.resource:'||q.id::text,0));
  PERFORM set_config('ue.nar_signing_people',q.named_approver_ids::text[]::text,true);
  SELECT count(DISTINCT d.authority_line_user_id) INTO valid_votes FROM public.ue_authority_approval_decisions d
   WHERE d.organization_id=row_org AND d.approval_request_id=q.id AND d.decision='approved' AND d.delegation_id IS NULL
    AND d.approver_user_id=d.authority_line_user_id AND d.authority_line_user_id=ANY(q.named_approver_ids)
    AND d.approver_user_id<>q.proposed_by AND d.approver_user_id IS DISTINCT FROM q.subject_author_id
    AND NOT(d.approver_user_id=ANY(q.adverse_user_ids)) AND isfinite(d.decided_at) AND d.decided_at<=clock_timestamp()
    AND (SELECT count(*) FROM user_management.organization_users member JOIN user_management.users principal ON principal.user_id=member.user_id WHERE member.organization_id=row_org AND member.user_id=d.approver_user_id)=1
    AND EXISTS(SELECT FROM user_management.organization_users member JOIN user_management.users principal ON principal.user_id=member.user_id
      WHERE member.user_id=d.approver_user_id AND member.organization_id=row_org AND member.is_active AND principal.is_active AND principal.lifecycle_state='active'
       AND(cardinality(q.eligible_capacities)=0 OR q.eligible_capacities::text[] && CASE WHEN row_org='${PLATFORM_ORGANIZATION_ID}'::uuid THEN ${capacities(PLATFORM_ORGANIZATION_ROLE_CAPACITIES)} ELSE ${capacities(ROLE_CAPACITIES)} END))
    AND NOT EXISTS(SELECT FROM public.ue_authority_recusals r WHERE r.organization_id=row_org AND r.principal_user_id=d.approver_user_id
      AND r.resource_type='approval_request' AND r.resource_id=q.id AND ${ACTIVE_RECUSAL_SQL});
  IF valid_votes<q.required_approvals OR EXISTS(SELECT FROM public.ue_authority_approval_decisions d
    WHERE d.organization_id=row_org AND d.approval_request_id=q.id AND d.decision='rejected') THEN
    PERFORM set_config('ue.nar_signing_org',coalesce(prior_org,''),true); PERFORM set_config('ue.nar_signing_people',coalesce(prior_people,''),true); RETURN NULL;
  END IF;
 ELSE
  SELECT v.id,v.instrument_key,v.approved_at,v.version,v.content,v.content_sha256,v.authored_by,v.approval_request_id INTO selected FROM public.ue_governance_instrument_versions v WHERE v.organization_id=row_org AND v.id=historical_version
   AND v.instrument_kind='policy' AND v.instrument_key LIKE 'nar-signing-identity.'||row_org::text||'.%' AND v.approved_at IS NOT NULL AND v.content->>'state'='activation_approved';
  IF NOT FOUND THEN PERFORM set_config('ue.nar_signing_org',coalesce(prior_org,''),true); PERFORM set_config('ue.nar_signing_people',coalesce(prior_people,''),true); RETURN NULL; END IF;
 END IF;
 -- Historical verification retains the recorded critical quorum. It does not re-authorize its retired reviewers today.
 IF NOT EXISTS(SELECT FROM public.ue_authority_approval_requests r WHERE r.organization_id=row_org AND r.id=selected.approval_request_id
   AND r.subject_type='instrument_version' AND r.subject_id=selected.id AND r.status='satisfied' AND r.risk_class='critical'
   AND r.required_approvals BETWEEN 2 AND 10 AND cardinality(r.named_approver_ids) BETWEEN 2 AND 10
   AND r.proposed_by=selected.authored_by AND r.subject_author_id=selected.authored_by
   AND isfinite(r.decided_at) AND r.decided_at<=selected.approved_at
   AND (SELECT count(DISTINCT d.authority_line_user_id) FROM public.ue_authority_approval_decisions d
    WHERE d.organization_id=row_org AND d.approval_request_id=r.id AND d.decision='approved' AND d.delegation_id IS NULL
     AND d.approver_user_id=d.authority_line_user_id AND d.authority_line_user_id=ANY(r.named_approver_ids)
     AND d.approver_user_id<>r.proposed_by AND d.approver_user_id IS DISTINCT FROM r.subject_author_id
     AND NOT(d.approver_user_id=ANY(r.adverse_user_ids)) AND isfinite(d.decided_at) AND d.decided_at<=selected.approved_at)>=r.required_approvals
   AND NOT EXISTS(SELECT FROM public.ue_authority_approval_decisions d WHERE d.organization_id=row_org AND d.approval_request_id=r.id AND d.decision='rejected')) THEN
  PERFORM set_config('ue.nar_signing_org',coalesce(prior_org,''),true); PERFORM set_config('ue.nar_signing_people',coalesce(prior_people,''),true); RETURN NULL;
 END IF;
 IF selected.approved_at IS NULL OR NOT isfinite(selected.approved_at) OR selected.approved_at>clock_timestamp()
  OR selected.instrument_key IS DISTINCT FROM 'nar-signing-identity.'||row_org::text||'.'||(selected.content->>'identityId') THEN
  PERFORM set_config('ue.nar_signing_org',coalesce(prior_org,''),true); PERFORM set_config('ue.nar_signing_people',coalesce(prior_people,''),true); RETURN NULL;
 END IF;
 SELECT jsonb_build_object('organizationId',row_org,'versionId',selected.id,'contentSha256',selected.content_sha256,
  'executionCurrent',historical_version IS NULL,'versions',jsonb_agg(jsonb_build_object('id',v.id,'content',v.content,'contentSha256',v.content_sha256,
   'authoredBy',v.authored_by,'approvedBy',v.approved_by,'approvedAt',v.approved_at,
   'approvalValid',EXISTS(SELECT FROM public.ue_authority_approval_requests r JOIN public.ue_authority_approval_decisions d ON d.organization_id=r.organization_id AND d.approval_request_id=r.id
    WHERE r.organization_id=row_org AND r.id=v.approval_request_id AND r.subject_type='instrument_version' AND r.subject_id=v.id AND r.status='satisfied'
     AND d.decision='approved' AND d.authority_line_user_id=v.approved_by AND d.approver_user_id<>v.authored_by)) ORDER BY v.version)) INTO answer
 FROM public.ue_governance_instrument_versions v WHERE v.organization_id=row_org AND v.instrument_key=selected.instrument_key
   AND v.instrument_kind='policy' AND v.approved_at IS NOT NULL AND v.version<=selected.version
 HAVING count(*) BETWEEN 1 AND 5;
 PERFORM set_config('ue.nar_signing_org',coalesce(prior_org,''),true); PERFORM set_config('ue.nar_signing_people',coalesce(prior_people,''),true); RETURN answer;
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.nar_signing_org',coalesce(prior_org,''),true); PERFORM set_config('ue.nar_signing_people',coalesce(prior_people,''),true); RAISE;
END;`
export const NAR_SIGNING_CURRENT_READER_COLUMNS = {
 ue_governance_instrument_versions:['id','organization_id','instrument_kind','instrument_key','version','content','content_sha256','authored_by','approved_by','approved_at','approval_request_id'],
 ue_authority_approval_requests:['id','organization_id','subject_type','subject_id','status','risk_class','required_approvals','named_approver_ids','eligible_capacities','adverse_user_ids','proposed_by','subject_author_id','decided_at'],
 ue_authority_approval_decisions:['organization_id','approval_request_id','decision','approver_user_id','authority_line_user_id','delegation_id','decided_at'],
 ue_authority_recusals:['organization_id','principal_user_id','resource_type','resource_id','declared_at','lifted_at','lifted_by'],
} as const
export function compileNarSigningCurrentAuthoritySql(): string {
 const statements=[`DO $nar$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='${reader}' AND NOT(rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication))
  OR EXISTS(SELECT FROM pg_auth_members e JOIN pg_roles m ON m.oid=e.member WHERE(e.roleid=(SELECT oid FROM pg_roles WHERE rolname='${reader}') AND m.rolname<>'ue_v2_owner') OR e.member=(SELECT oid FROM pg_roles WHERE rolname='${reader}'))
  THEN RAISE EXCEPTION 'NAR_SIGNING_CLOSED_READER_REQUIRED'; END IF; END $nar$;`]
 for(const [table,columns] of Object.entries(NAR_SIGNING_CURRENT_READER_COLUMNS))statements.push(`GRANT SELECT(${columns.join(',')}) ON public.${table} TO ${reader};`,
  `CREATE POLICY ue_nar_signing_reader ON public.${table} FOR SELECT TO ${reader} USING(organization_id::text=nullif(current_setting('ue.nar_signing_org',true),'')${table==='ue_governance_instrument_versions'?" AND instrument_kind='policy' AND instrument_key LIKE 'nar-signing-identity.'||organization_id::text||'.%'":''});`)
 statements.push(`GRANT SELECT(user_id,is_active,lifecycle_state) ON user_management.users TO ${reader};`,
  `GRANT SELECT(user_id,organization_id,role,is_active) ON user_management.organization_users TO ${reader};`,
  `CREATE POLICY ue_nar_signing_reader ON user_management.organization_users FOR SELECT TO ${reader} USING(organization_id::text=nullif(current_setting('ue.nar_signing_org',true),'') AND user_id::text=ANY(coalesce(nullif(current_setting('ue.nar_signing_people',true),''),'{}')::text[]));`,
  `CREATE POLICY ue_nar_signing_reader ON user_management.users FOR SELECT TO ${reader} USING(user_id::text=ANY(coalesce(nullif(current_setting('ue.nar_signing_people',true),''),'{}')::text[]) AND EXISTS(SELECT FROM user_management.organization_users member WHERE member.user_id=users.user_id AND member.organization_id::text=nullif(current_setting('ue.nar_signing_org',true),'')));`,
  `GRANT CREATE ON SCHEMA public TO ${reader};`,
  `CREATE FUNCTION public.ue_nar_signing_identity_material(row_org uuid,historical_version uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $nar$${NAR_SIGNING_CURRENT_BODY}$nar$;`,
  `ALTER FUNCTION public.ue_nar_signing_identity_material(uuid,uuid) OWNER TO ${reader};`,
  `REVOKE ALL ON FUNCTION public.ue_nar_signing_identity_material(uuid,uuid) FROM PUBLIC,union_eyes_runtime;`,
  `GRANT EXECUTE ON FUNCTION public.ue_nar_signing_identity_material(uuid,uuid) TO union_eyes_system;`,
  `REVOKE CREATE ON SCHEMA public FROM ${reader};`)
 return statements.join('\n')
}
export const NAR_SIGNING_CURRENT_FUNCTION = {
 schema:'public', name:'ue_nar_signing_identity_material', args:'row_org uuid, historical_version uuid',
 returns:'jsonb', owner:reader, securityDefiner:true, volatility:'v', searchPath:['pg_catalog'],
 callers:['union_eyes_system'], body:NAR_SIGNING_CURRENT_BODY,
} as const
export const NAR_SIGNING_CURRENT_AUTH_COLUMNS = {
 users:['user_id','is_active','lifecycle_state'], organization_users:['user_id','organization_id','role','is_active'],
} as const
export const NAR_SIGNING_CURRENT_CATALOG_QUERY=`SELECT p.prosrc AS body,pg_get_userbyid(p.proowner) AS owner,p.prosecdef,p.provolatile,p.proconfig,
 p.prorettype::regtype::text AS returns,pg_get_function_identity_arguments(p.oid) AS args,
 p.proleakproof,p.proretset,p.proisstrict,p.proparallel,p.prokind,p.procost,p.prorows,p.provariadic::text,p.prosupport::text,p.pronargdefaults,
 pg_get_expr(p.proargdefaults,0) AS defaults,p.proargnames,p.proargmodes,l.lanname AS language,
 EXISTS(SELECT FROM pg_roles r WHERE r.oid=p.proowner AND NOT(r.rolsuper OR r.rolbypassrls OR r.rolcanlogin OR r.rolinherit OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication)
   AND NOT EXISTS(SELECT FROM pg_auth_members edge JOIN pg_roles member ON member.oid=edge.member
     WHERE (edge.roleid=r.oid AND member.rolname<>'ue_v2_owner' AND NOT ${creatorAdminEdgeSql('edge')}) OR edge.member=r.oid)) AS owner_closed,
 has_schema_privilege(p.proowner,'public','USAGE') AS reader_public_usage,
 has_schema_privilege(p.proowner,'public','CREATE') AS reader_public_create,
 has_schema_privilege(p.proowner,'public','USAGE WITH GRANT OPTION') AS reader_public_grant_option,
 has_schema_privilege(p.proowner,'user_management','USAGE') AS reader_auth_usage,
 has_schema_privilege(p.proowner,'user_management','CREATE') AS reader_auth_create,
 has_schema_privilege(p.proowner,'user_management','USAGE WITH GRANT OPTION') AS reader_auth_grant_option,
 coalesce((SELECT jsonb_agg(jsonb_build_object('table',c.relname,'name',ap.polname,'command',ap.polcmd,'permissive',ap.polpermissive,
   'roles',ARRAY(SELECT CASE WHEN role=0 THEN 'PUBLIC' ELSE pg_get_userbyid(role) END::text FROM unnest(ap.polroles) role ORDER BY 1),
   'using',pg_get_expr(ap.polqual,ap.polrelid),'check',pg_get_expr(ap.polwithcheck,ap.polrelid)) ORDER BY c.relname,ap.polname)
  FROM pg_policy ap JOIN pg_class c ON c.oid=ap.polrelid JOIN pg_namespace an ON an.oid=c.relnamespace
  WHERE an.nspname='user_management' AND(ap.polname='ue_nar_signing_reader' OR(c.relname IN('users','organization_users')
    AND(0=ANY(ap.polroles) OR p.proowner=ANY(ap.polroles))))),'[]'::jsonb) AS auth_policies,
 coalesce((SELECT jsonb_agg(jsonb_build_object('name',c.relname,'owner',pg_get_userbyid(c.relowner),'kind',c.relkind,
   'rls',c.relrowsecurity,'force',c.relforcerowsecurity,'readerTableSelect',has_table_privilege(p.proowner,c.oid,'SELECT')) ORDER BY c.relname)
  FROM pg_class c JOIN pg_namespace an ON an.oid=c.relnamespace WHERE an.nspname='user_management' AND c.relname IN('users','organization_users')),'[]'::jsonb) AS auth_tables,
 NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
 WHERE a.privilege_type<>'EXECUTE' OR(a.is_grantable AND a.grantee<>p.proowner)) AS no_grant_options,
 ARRAY(SELECT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END::text FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.privilege_type='EXECUTE' ORDER BY 1) AS callers
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
 WHERE n.nspname='public' AND p.proname='ue_nar_signing_identity_material'`
export function narSigningCurrentAuthorityViolations(rows:Record<string,unknown>[]):string[]{
 const row=rows[0]
 return rows.length===1&&row.body===NAR_SIGNING_CURRENT_BODY&&row.owner===reader&&row.prosecdef===true&&row.provolatile==='v'
  &&row.returns==='jsonb'&&row.args===NAR_SIGNING_CURRENT_FUNCTION.args&&JSON.stringify(row.proconfig)===JSON.stringify(['search_path=pg_catalog'])
  &&row.proleakproof===false&&row.proretset===false&&row.proisstrict===false&&row.proparallel==='u'&&row.prokind==='f'
  &&Number(row.procost)===100&&Number(row.prorows)===0&&row.provariadic==='0'&&row.prosupport==='-'&&row.pronargdefaults===0
  &&row.defaults===null&&row.proargmodes===null&&row.language==='plpgsql'&&JSON.stringify(row.proargnames)===JSON.stringify(['row_org','historical_version'])
  &&row.owner_closed===true&&row.reader_public_usage===true&&row.reader_public_create===false&&row.reader_public_grant_option===false&&row.no_grant_options===true
  &&narSigningAuthPolicyViolations(row).length===0
  &&JSON.stringify(row.callers)===JSON.stringify([reader,'union_eyes_system'])?[]:['NAR signing current reader differs from exact source']
}

/** Other canonical purpose families retain their own exact-expression inspectors.
 * Only their reviewed names are admitted here; a new permissive reader/PUBLIC policy cannot hide beside NAR's two policies.
 */
const knownAuthReaderPolicies:Record<string,readonly string[]>={
 users:['auth_v2_invite_reader_users','auth_v2_org_reader_users','ue_case_domain_reader','ue_deadline_reader_user','ue_mail_reader_users'],
 organization_users:['auth_v2_invite_reader_memberships','auth_v2_org_reader_memberships','ue_case_domain_reader','ue_deadline_reader_membership','ue_mail_reader_memberships'],
}
export function narSigningAuthPolicyViolations(row:Record<string,unknown>):string[]{
 const invalid=['NAR signing auth table/policy authority differs from exact source']
 if(row.reader_auth_usage!==true||row.reader_auth_create!==false||row.reader_auth_grant_option!==false||!Array.isArray(row.auth_tables)||!Array.isArray(row.auth_policies))return invalid
 const tables=row.auth_tables as Record<string,unknown>[],policies=row.auth_policies as Record<string,unknown>[]
 if(tables.length!==2||new Set(tables.map(t=>t.name)).size!==2||tables.some(t=>!['users','organization_users'].includes(String(t.name))||t.owner!=='ue_v2_owner'||t.kind!=='r'||t.rls!==true||t.force!==true||t.readerTableSelect!==false))return invalid
 const nar=policies.filter(p=>p.name==='ue_nar_signing_reader')
 if(nar.length!==2||new Set(nar.map(p=>p.table)).size!==2)return invalid
 for(const policy of policies){
  if(policy.command!=='r'||policy.permissive!==true||policy.check!==null||JSON.stringify(policy.roles)!==JSON.stringify([reader]))return invalid
  if(policy.name==='ue_nar_signing_reader'){
   const expected=(authPolicyDeparse as Record<string,string[]>)[String(policy.table)]
   if(!expected||typeof policy.using!=='string'||!expected.includes(policy.using))return invalid
  }else if(!knownAuthReaderPolicies[String(policy.table)]?.includes(String(policy.name)))return invalid
 }
 return []
}
