/** Current critical institution-exit consumption; original votes and history remain immutable. */
import { creatorAdminEdgeSql } from './closed-role-membership'
import { ACTIVE_RECUSAL_SQL } from '../../lib/authority/common'
import { MANDATE_SCOPE_VALID_BODY } from './authority-physical-guards'
import { ROLE_CAPACITIES } from '../../lib/authority/capacity'
import { PLATFORM_ORGANIZATION_ID, PLATFORM_ORGANIZATION_ROLE_CAPACITIES } from '../../lib/authority/platform-organization'
export const TENANT_EXIT_AUTHORITY_READER='nzila_auth_org_authority_reader'
const quote=(s:string)=>`'${s.replaceAll("'","''")}'`
const capacities=(mapping:Readonly<Record<string,readonly string[]>>)=>`CASE lower(actor_role) ${Object.entries(mapping).map(([role,caps])=>`WHEN ${quote(role)} THEN ARRAY[${caps.map(quote).join(',')}]::text[]`).join(' ')} ELSE '{}'::text[] END`
const liveMandate=`m.status='active' AND m.revoked_at IS NULL
 AND isfinite(m.effective_at) AND isfinite(m.expires_at) AND m.effective_at<=checked_at AND m.expires_at>checked_at AND m.expires_at>m.effective_at
 AND m.granted_by<>m.principal_user_id AND length(btrim(m.source_instrument))>0
 AND cardinality(m.powers)>0 AND array_position(m.powers,NULL) IS NULL AND NOT EXISTS(SELECT FROM unnest(m.powers) p WHERE p='' OR p<>btrim(p))
 AND (SELECT scope_check.valid FROM (SELECT m.scope AS scope) source_scope CROSS JOIN LATERAL (${MANDATE_SCOPE_VALID_BODY}) scope_check(valid)) IS TRUE
 AND NOT EXISTS(SELECT FROM public.ue_authority_acceptances a WHERE a.organization_id=row_org AND a.instrument_type='mandate' AND a.instrument_id=m.id
   AND(a.accepted_by IS DISTINCT FROM m.principal_user_id OR a.accepted_at IS NULL OR NOT isfinite(a.accepted_at) OR a.accepted_at>checked_at))
 AND(NOT m.requires_acceptance OR EXISTS(SELECT FROM public.ue_authority_acceptances a WHERE a.organization_id=row_org AND a.instrument_type='mandate'
   AND a.instrument_id=m.id AND a.accepted_by=m.principal_user_id AND isfinite(a.accepted_at) AND a.accepted_at<=checked_at))`
const keys=['org','programme','request','people','delegations'] as const
const restore=keys.map(key=>`PERFORM set_config('ue.tenant_exit_authority_${key}',COALESCE(prior_${key},''),true);`).join('\n')
export const TENANT_EXIT_AUTHORITY_BODY=`
#variable_conflict use_variable
DECLARE actor text:=NULLIF(current_setting('app.current_user_id',true),''); instrument_row record; r record; vote record;
  line_role text; line_caps text[]; people text[]; resources text[]; checked_at timestamptz; count_votes integer:=0; lines text[]:='{}';
  allowed boolean:=false; version_snapshot jsonb; request_snapshot jsonb;
  ${keys.map(key=>`prior_${key} text:=current_setting('ue.tenant_exit_authority_${key}',true);`).join('\n')}
BEGIN
 <<decision>> BEGIN
  IF actor IS NULL OR row_org IS NULL OR target_programme IS NULL OR current_setting('transaction_isolation')<>'read committed'
    OR coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user)<>'union_eyes_runtime'
    OR user_management.auth_business_org_authorized(row_org,CASE WHEN row_org='${PLATFORM_ORGANIZATION_ID}'::uuid THEN ARRAY['executive'] ELSE ARRAY['admin','president'] END) IS NOT TRUE THEN EXIT decision; END IF;
  PERFORM set_config('ue.tenant_exit_authority_org',row_org::text,true);PERFORM set_config('ue.tenant_exit_authority_programme',target_programme::text,true);
  PERFORM set_config('ue.tenant_exit_authority_request','',true);PERFORM set_config('ue.tenant_exit_authority_people','{}',true);PERFORM set_config('ue.tenant_exit_authority_delegations','{}',true);
  SELECT id,organization_id,proposed_by AS authored_by,approval_request_id,NULL::timestamptz AS approved_at,phase,encode(sha256(convert_to(jsonb_build_array(id,organization_id,operation_id,reason,effective_at,proposed_by,approval_request_id)::text,'UTF8')),'hex') AS content_sha256 INTO instrument_row
    FROM public.ue_tenant_exit_programmes WHERE organization_id=row_org AND id=target_programme AND phase IN('proposed','authorized','exported','delivered');
  IF NOT FOUND OR instrument_row.approved_at IS NOT NULL OR instrument_row.approval_request_id IS NULL THEN EXIT decision; END IF;
  PERFORM set_config('ue.tenant_exit_authority_request',instrument_row.approval_request_id::text,true);
  SELECT id,subject_type,subject_id,status,proposed_by,subject_author_id,named_approver_ids,adverse_user_ids,required_approvals,risk_class,eligible_capacities,decided_at INTO r
    FROM public.ue_authority_approval_requests WHERE organization_id=row_org AND id=instrument_row.approval_request_id;
  IF NOT FOUND OR r.status<>'satisfied' OR r.subject_type<>'tenant_exit' OR r.subject_id<>instrument_row.id
    OR r.proposed_by IS DISTINCT FROM instrument_row.authored_by OR (r.subject_author_id IS NOT NULL AND r.subject_author_id IS DISTINCT FROM instrument_row.authored_by)
    OR r.required_approvals<2 OR r.risk_class<>'critical'
    OR cardinality(r.named_approver_ids)>500 THEN EXIT decision; END IF;
  IF(SELECT count(*) FROM public.ue_authority_approval_decisions WHERE organization_id=row_org AND approval_request_id=r.id)>500 THEN EXIT decision; END IF;
  PERFORM set_config('ue.tenant_exit_authority_delegations',ARRAY(SELECT delegation_id FROM public.ue_authority_approval_decisions
    WHERE organization_id=row_org AND approval_request_id=r.id AND delegation_id IS NOT NULL)::text,true);
  version_snapshot:=to_jsonb(instrument_row);request_snapshot:=to_jsonb(r);
  SELECT array_agg(DISTINCT p ORDER BY p) INTO people FROM unnest(ARRAY[actor,instrument_row.authored_by,r.proposed_by]::text[]
    ||r.named_approver_ids::text[]||ARRAY(SELECT approver_user_id::text FROM public.ue_authority_approval_decisions WHERE organization_id=row_org AND approval_request_id=r.id)
    ||ARRAY(SELECT authority_line_user_id::text FROM public.ue_authority_approval_decisions WHERE organization_id=row_org AND approval_request_id=r.id)) p;
  IF cardinality(people)>500 OR EXISTS(SELECT FROM unnest(people) p WHERE p IS NULL OR length(p) NOT BETWEEN 1 AND 255 OR p~'[[:space:][:cntrl:]]') THEN EXIT decision; END IF;
  resources:=ARRAY[target_programme::text,r.id::text]||COALESCE(NULLIF(current_setting('ue.tenant_exit_authority_delegations',true),''),'{}')::text[];
  PERFORM pg_advisory_xact_lock(hashtextextended(lock_key,0)) FROM(
    SELECT DISTINCT 0 AS tier,'ue.case-mail.principal:'||p AS lock_key FROM unnest(people) p
    UNION SELECT DISTINCT 1,'ue.case-mail.resource:'||value FROM unnest(resources) value) ordered ORDER BY tier,lock_key;
  PERFORM set_config('ue.tenant_exit_authority_people',people::text,true);
  SELECT id,organization_id,proposed_by AS authored_by,approval_request_id,NULL::timestamptz AS approved_at,phase,encode(sha256(convert_to(jsonb_build_array(id,organization_id,operation_id,reason,effective_at,proposed_by,approval_request_id)::text,'UTF8')),'hex') AS content_sha256 INTO instrument_row
    FROM public.ue_tenant_exit_programmes WHERE organization_id=row_org AND id=target_programme AND phase IN('proposed','authorized','exported','delivered');
  SELECT id,subject_type,subject_id,status,proposed_by,subject_author_id,named_approver_ids,adverse_user_ids,required_approvals,risk_class,eligible_capacities,decided_at INTO r
    FROM public.ue_authority_approval_requests WHERE organization_id=row_org AND id=instrument_row.approval_request_id;
  IF to_jsonb(instrument_row) IS DISTINCT FROM version_snapshot OR to_jsonb(r) IS DISTINCT FROM request_snapshot THEN EXIT decision; END IF;
  checked_at:=clock_timestamp();
  IF r.decided_at IS NULL OR NOT isfinite(r.decided_at) OR r.decided_at>checked_at
    OR user_management.auth_business_org_authorized(row_org,CASE WHEN row_org='${PLATFORM_ORGANIZATION_ID}'::uuid THEN ARRAY['executive'] ELSE ARRAY['admin','president'] END) IS NOT TRUE
    OR EXISTS(SELECT FROM public.ue_authority_approval_decisions WHERE organization_id=row_org AND approval_request_id=r.id AND decision='rejected')
    THEN EXIT decision; END IF;
  -- The vote was already recorded by the kernel. Preserve its durable authority line, but recheck both live people and subsequent conflicts.
  FOR vote IN SELECT approver_user_id::text AS voter,authority_line_user_id::text AS line,delegation_id FROM public.ue_authority_approval_decisions
    WHERE organization_id=row_org AND approval_request_id=r.id AND decision='approved' AND isfinite(decided_at) AND decided_at<=checked_at ORDER BY authority_line_user_id,approver_user_id LOOP
    IF vote.delegation_id IS NULL AND vote.voter IS DISTINCT FROM vote.line THEN CONTINUE; END IF;
    IF vote.delegation_id IS NOT NULL AND(r.risk_class IN('high','critical') OR NOT EXISTS(
      SELECT FROM public.ue_authority_delegations d WHERE d.organization_id=row_org AND d.id=vote.delegation_id
        AND d.delegate_user_id=vote.voter AND d.delegator_user_id=vote.line AND d.delegate_user_id<>d.delegator_user_id
        AND d.status='active' AND d.revoked_at IS NULL AND isfinite(d.effective_at) AND isfinite(d.expires_at)
        AND d.effective_at<=checked_at AND d.expires_at>checked_at AND d.expires_at>d.effective_at
        AND 'governance:approve'=ANY(d.actions) AND 'approval_request'=ANY(d.resource_types)
        AND array_position(d.actions,NULL) IS NULL AND array_position(d.resource_types,NULL) IS NULL
        AND NOT EXISTS(SELECT FROM unnest(d.actions||d.resource_types) v WHERE v='' OR v<>btrim(v))
        AND NOT EXISTS(SELECT FROM public.ue_authority_acceptances a WHERE a.organization_id=row_org AND a.instrument_type='delegation' AND a.instrument_id=d.id
          AND(a.accepted_by IS DISTINCT FROM d.delegate_user_id OR a.accepted_at IS NULL OR NOT isfinite(a.accepted_at) OR a.accepted_at>checked_at))
        AND(NOT d.requires_acceptance OR EXISTS(SELECT FROM public.ue_authority_acceptances a WHERE a.organization_id=row_org AND a.instrument_type='delegation'
          AND a.instrument_id=d.id AND a.accepted_by=d.delegate_user_id AND isfinite(a.accepted_at) AND a.accepted_at<=checked_at))
        AND EXISTS(SELECT FROM public.ue_authority_mandates m WHERE m.organization_id=row_org AND m.principal_user_id=vote.line
          AND m.kind='executive_office' AND 'approve'=ANY(m.powers) AND ${liveMandate})
    )) THEN CONTINUE; END IF;
    IF vote.line=ANY(lines) OR vote.line IN(instrument_row.authored_by,r.proposed_by,r.subject_author_id)
      OR vote.voter IN(instrument_row.authored_by,r.proposed_by,r.subject_author_id) OR vote.line=ANY(r.adverse_user_ids::text[]) OR vote.voter=ANY(r.adverse_user_ids::text[]) THEN CONTINUE; END IF;
    IF EXISTS(SELECT FROM unnest(ARRAY[vote.line,vote.voter]) p WHERE
      (SELECT count(*) FROM user_management.ue_authority_membership_rows(row_org,ARRAY[p]))<>1 OR NOT EXISTS(
        SELECT FROM user_management.ue_authority_membership_rows(row_org,ARRAY[p]) m WHERE m.user_id=p AND m.organization_id=row_org AND m.member_active AND m.user_active AND m.lifecycle_state='active')) THEN CONTINUE; END IF;
    IF EXISTS(SELECT FROM public.ue_authority_recusals WHERE organization_id=row_org AND resource_type='approval_request' AND resource_id=r.id
      AND principal_user_id IN(vote.line,vote.voter) AND ${ACTIVE_RECUSAL_SQL.replaceAll('clock_timestamp()','checked_at')}) THEN CONTINUE; END IF;
    IF cardinality(r.named_approver_ids)>0 THEN
      IF NOT(vote.line=ANY(r.named_approver_ids::text[])) THEN CONTINUE; END IF;
    ELSIF NOT EXISTS(SELECT FROM public.ue_authority_mandates m WHERE m.organization_id=row_org AND m.principal_user_id=vote.line
      AND m.kind='executive_office' AND 'approve'=ANY(m.powers) AND ${liveMandate}) THEN CONTINUE; END IF;
    SELECT role INTO line_role FROM user_management.ue_authority_membership_rows(row_org,ARRAY[vote.line]) WHERE user_id=vote.line AND organization_id=row_org;
    line_caps:=CASE WHEN row_org=${quote(PLATFORM_ORGANIZATION_ID)}::uuid THEN ${capacities(PLATFORM_ORGANIZATION_ROLE_CAPACITIES).replaceAll('actor_role','line_role')} ELSE ${capacities(ROLE_CAPACITIES).replaceAll('actor_role','line_role')} END;
    -- Match the kernel's appointment-derived capacities as well as its role mapping.
    IF vote.delegation_id IS NULL AND EXISTS(SELECT FROM public.ue_authority_mandates m WHERE m.organization_id=row_org AND m.principal_user_id=vote.line
      AND m.kind='governance_review' AND ${liveMandate}) THEN line_caps:=array_append(line_caps,'governance_reviewer'); END IF;
    IF vote.delegation_id IS NULL AND EXISTS(SELECT FROM public.ue_authority_mandates m WHERE m.organization_id=row_org AND m.principal_user_id=vote.line
      AND m.kind='financial' AND 'audit'=ANY(m.powers) AND ${liveMandate}) THEN line_caps:=array_append(line_caps,'auditor'); END IF;
    IF cardinality(r.eligible_capacities)>0 AND NOT(line_caps&&r.eligible_capacities::text[]) THEN CONTINUE; END IF;
    lines:=array_append(lines,vote.line);count_votes:=count_votes+1;
  END LOOP;
  allowed:=count_votes>=r.required_approvals AND(authority_line IS NULL OR authority_line=ANY(lines));
 END decision;
 ${restore} RETURN allowed;
EXCEPTION WHEN OTHERS THEN ${restore} RAISE;
END;
`
export const TENANT_EXIT_AUTHORITY_READER_COLUMNS:Record<string,readonly string[]>={
  ue_tenant_exit_programmes:['id','organization_id','operation_id','reason','effective_at','proposed_by','approval_request_id','phase'],
  ue_authority_approval_requests:['id','organization_id','subject_type','subject_id','status','proposed_by','subject_author_id','named_approver_ids','adverse_user_ids','required_approvals','risk_class','eligible_capacities','decided_at'],
  ue_authority_approval_decisions:['organization_id','approval_request_id','decision','approver_user_id','authority_line_user_id','delegation_id','decided_at'],
  ue_authority_recusals:['organization_id','principal_user_id','resource_type','resource_id','declared_at','lifted_at','lifted_by'],
  ue_authority_mandates:['id','organization_id','principal_user_id','kind','powers','status','revoked_at','effective_at','expires_at','granted_by','source_instrument','scope','requires_acceptance'],
  ue_authority_delegations:['id','organization_id','delegator_user_id','delegate_user_id','actions','resource_types','status','revoked_at','effective_at','expires_at','requires_acceptance'],
  ue_authority_acceptances:['organization_id','instrument_type','instrument_id','accepted_by','accepted_at'],
}
export const TENANT_EXIT_AUTHORITY_AUTHORITY_SCOPE=Object.keys(TENANT_EXIT_AUTHORITY_READER_COLUMNS).map(table=>`public.${table}`)
export const TENANT_EXIT_AUTHORITY_FUNCTIONS=[{name:'ue_tenant_exit_current_authority',args:'row_org uuid,target_programme uuid,authority_line text',types:'uuid,uuid,text',names:['row_org','target_programme','authority_line'],body:TENANT_EXIT_AUTHORITY_BODY,callers:['ue_v2_owner','union_eyes_runtime','nzila_auth_exit_catalogue_reader','nzila_auth_exit_closure_executor']}] as const
export function compileTenantExitAuthoritySql():string{
  const owner=TENANT_EXIT_AUTHORITY_READER
  const statements=[`DO $trustee_reader$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='${owner}' AND NOT(rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication))
    OR has_schema_privilege('${owner}','public','CREATE') OR EXISTS(SELECT FROM pg_auth_members edge JOIN pg_roles r ON r.oid=edge.roleid JOIN pg_roles m ON m.oid=edge.member
      WHERE(r.rolname='${owner}' AND m.rolname<>'ue_v2_owner') OR m.rolname='${owner}')
    THEN RAISE EXCEPTION 'UE_TENANT_EXIT_BOUNDED_READER_REQUIRED'; END IF;
    IF to_regprocedure('user_management.auth_business_org_authorized(uuid,text[])') IS NULL OR to_regprocedure('user_management.ue_authority_membership_rows(uuid,text[])') IS NULL
      THEN RAISE EXCEPTION 'UE_TENANT_EXIT_CANONICAL_AUTHORITY_REQUIRED'; END IF; END $trustee_reader$;`]
  for(const [table,columns] of Object.entries(TENANT_EXIT_AUTHORITY_READER_COLUMNS)){
    const org="organization_id::text=NULLIF(current_setting('ue.tenant_exit_authority_org',true),'')"
    const scope=table==='ue_tenant_exit_programmes'?" AND id::text=NULLIF(current_setting('ue.tenant_exit_authority_programme',true),'')":
      table==='ue_authority_approval_requests'?" AND id::text=NULLIF(current_setting('ue.tenant_exit_authority_request',true),'')":
      table==='ue_authority_approval_decisions'?" AND approval_request_id::text=NULLIF(current_setting('ue.tenant_exit_authority_request',true),'')":
      table==='ue_authority_recusals'?" AND principal_user_id::text=ANY(COALESCE(NULLIF(current_setting('ue.tenant_exit_authority_people',true),''),'{}')::text[]) AND resource_type='approval_request' AND resource_id::text=NULLIF(current_setting('ue.tenant_exit_authority_request',true),'')":
      table==='ue_authority_mandates'?" AND principal_user_id::text=ANY(COALESCE(NULLIF(current_setting('ue.tenant_exit_authority_people',true),''),'{}')::text[])":
      table==='ue_authority_delegations'?" AND id=ANY(COALESCE(NULLIF(current_setting('ue.tenant_exit_authority_delegations',true),''),'{}')::uuid[])":
      " AND accepted_by::text=ANY(COALESCE(NULLIF(current_setting('ue.tenant_exit_authority_people',true),''),'{}')::text[]) AND(instrument_type='mandate' OR(instrument_type='delegation' AND instrument_id=ANY(COALESCE(NULLIF(current_setting('ue.tenant_exit_authority_delegations',true),''),'{}')::uuid[])))"
    statements.push(`GRANT SELECT(${columns.join(',')}) ON public.${table} TO ${owner};`,`CREATE POLICY ue_tenant_exit_authority_reader ON public.${table} FOR SELECT TO ${owner} USING(${org}${scope});`)
  }
  statements.push(`GRANT USAGE ON SCHEMA public TO ${owner};GRANT USAGE ON SCHEMA user_management TO ${owner};`,`GRANT CREATE ON SCHEMA public TO ${owner};`)
  for(const fn of TENANT_EXIT_AUTHORITY_FUNCTIONS)statements.push(`CREATE FUNCTION public.${fn.name}(${fn.args}) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $trustee_reader$${fn.body}$trustee_reader$;`,
    `ALTER FUNCTION public.${fn.name}(${fn.types}) OWNER TO ${owner};`,`REVOKE ALL ON FUNCTION public.${fn.name}(${fn.types}) FROM PUBLIC,union_eyes_runtime,union_eyes_system;`,`GRANT EXECUTE ON FUNCTION public.${fn.name}(${fn.types}) TO ${fn.callers.join(',')};`)
  statements.push(`REVOKE CREATE ON SCHEMA public FROM ${owner};`)
  return statements.join('\n')
}
export const TENANT_EXIT_AUTHORITY_AUTHORITY_CATALOG_QUERY = `SELECT p.proname AS name,p.prosrc AS body,
 pg_get_function_identity_arguments(p.oid) AS args,p.prorettype::regtype::text AS returns,
 pg_get_userbyid(p.proowner) AS owner,p.prosecdef,p.provolatile,p.proleakproof,p.proretset,p.proisstrict,
 p.proparallel,p.prokind,p.procost,p.prorows,p.provariadic::text,p.prosupport::text,p.pronargdefaults,
 pg_get_expr(p.proargdefaults,0) AS defaults,p.proargnames,p.proargmodes,l.lanname AS language,p.proconfig,
 EXISTS(SELECT FROM pg_roles r WHERE r.oid=p.proowner AND NOT(r.rolsuper OR r.rolbypassrls OR r.rolcanlogin OR r.rolinherit OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication)
   AND NOT EXISTS(SELECT FROM pg_auth_members edge JOIN pg_roles member ON member.oid=edge.member
     WHERE (edge.roleid=r.oid AND member.rolname<>'ue_v2_owner' AND NOT ${creatorAdminEdgeSql('edge')}) OR edge.member=r.oid)) AS owner_closed,
 has_schema_privilege(p.proowner,'public','USAGE') AS reader_public_usage,
 has_schema_privilege(p.proowner,'public','CREATE') AS reader_public_create,
 has_schema_privilege(p.proowner,'public','USAGE WITH GRANT OPTION') AS reader_public_grant_option,
 ARRAY(SELECT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END::text
 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.privilege_type='EXECUTE' ORDER BY 1) AS callers,
 NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
 WHERE a.privilege_type<>'EXECUTE' OR (a.is_grantable AND a.grantee<>p.proowner)) AS no_grant_options
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
 WHERE n.nspname='public' AND p.proname='ue_tenant_exit_current_authority' ORDER BY p.oid`

/** Exact function/role/ACL metadata is source-owned, never learned from an admission target.
 * Complete policy/column geometry is additionally checked by the registered source programme. */
export function tenantExitAuthorityViolations(rows: Record<string, unknown>[]): string[] {
  if(rows.length!==TENANT_EXIT_AUTHORITY_FUNCTIONS.length) return ['exact tenant-exit authority function family required']
  for(const fn of TENANT_EXIT_AUTHORITY_FUNCTIONS) {
    const matches=rows.filter(row=>row.name===fn.name)
    if(matches.length!==1) return ['duplicate or missing tenant-exit authority function']
    const row=matches[0]
    if(row.body!==fn.body || row.args!==fn.args.split(',').map(value=>value.trim()).join(', ') || row.returns!=='boolean'
      || row.owner!==TENANT_EXIT_AUTHORITY_READER || row.prosecdef!==true || row.provolatile!=='v'
      || row.proleakproof!==false || row.proretset!==false || row.proisstrict!==false || row.proparallel!=='u' || row.prokind!=='f'
      || Number(row.procost)!==100 || Number(row.prorows)!==0 || row.provariadic!=='0' || row.prosupport!=='-'
      || row.pronargdefaults!==0 || row.defaults!==null || row.language!=='plpgsql'
      || JSON.stringify(row.proconfig)!==JSON.stringify(['search_path=pg_catalog'])
      || JSON.stringify(row.proargnames)!==JSON.stringify(fn.names) || row.proargmodes!==null
      || row.owner_closed!==true || row.reader_public_usage!==true || row.reader_public_create!==false
      || row.reader_public_grant_option!==false || row.no_grant_options!==true
      || JSON.stringify(row.callers)!==JSON.stringify([TENANT_EXIT_AUTHORITY_READER,...fn.callers].sort()))
      return ['tenant-exit authority differs from exact bounded source/role/ACL']
  }
  return []
}
