/** Fixed-purpose CR-25 source readers. Never mutate authority or return an envelope.
 * The outer verified runtime context is checked before changing identity settings;
 * worker reads use actual retained actors and restore every scoped setting.
 */
import { creatorAdminEdgeSql } from './closed-role-membership'
import { compileCaseAuthorityReaderSchemaSql } from './case-authority-reader-schema'
import { ACTIVE_RECUSAL_SQL } from '../../lib/authority/common'
import { ROLE_CAPACITIES } from '../../lib/authority/capacity'
import { PLATFORM_ORGANIZATION_ID, PLATFORM_ORGANIZATION_ROLE_CAPACITIES } from '../../lib/authority/platform-organization'

export const PROOF_RECOVERY_READER = 'nzila_auth_org_authority_reader'
const literal = (v: string) => `'${v.replaceAll("'", "''")}'`
const roles = (entries: typeof ROLE_CAPACITIES) => Object.entries(entries).filter(([, caps]) => caps.includes('executive')).map(([role]) => literal(role)).join(',')
const member = (org: string, actor: string, executive = false) => `(SELECT count(*)=1 AND bool_and(u.is_active IS TRUE AND u.lifecycle_state='active' AND ou.is_active IS TRUE${executive
  ? ` AND (CASE WHEN ${org}='${PLATFORM_ORGANIZATION_ID}'::uuid THEN lower(ou.role) IN (${roles(PLATFORM_ORGANIZATION_ROLE_CAPACITIES)}) ELSE lower(ou.role) IN (${roles(ROLE_CAPACITIES)}) END)` : ''})
 FROM user_management.users u JOIN user_management.organization_users ou ON ou.user_id=u.user_id
 WHERE u.user_id=${actor} AND ou.organization_id=${org})`
const recusal = (org: string, decision: string, claim: string, actor: string) => `NOT EXISTS(SELECT FROM public.ue_authority_recusals
 WHERE organization_id=${org} AND principal_user_id=${actor}
 AND ((resource_type='proof_obligation' AND resource_id=${decision}) OR (resource_type='case' AND resource_id=${claim}))
 AND ${ACTIVE_RECUSAL_SQL})`
const liveMandate = (alias: string) => `${alias}.status='active' AND ${alias}.revoked_at IS NULL
 AND isfinite(${alias}.effective_at) AND isfinite(${alias}.expires_at)
 AND ${alias}.effective_at<=clock_timestamp() AND ${alias}.expires_at>clock_timestamp() AND ${alias}.expires_at>${alias}.effective_at
 AND btrim(${alias}.source_instrument)<>'' AND ${alias}.granted_by<>${alias}.principal_user_id`

/** Shared phase-independent source predicate. Mutation state/approval checks belong to the exact recovery transaction. */
export const proofRecoveryActorPredicate = (org: string, decision: string, claim: string, actor: string, mandateId?: string) => `
 ${member(org, actor)} AND ${recusal(org, decision, claim, actor)}
 AND NOT EXISTS(SELECT FROM public.ue_authority_mandates operational WHERE operational.organization_id=${org}
   AND operational.principal_user_id=${actor} AND operational.kind IN ('executive_office','financial') AND ${liveMandate('operational')}
   AND (operational.requires_acceptance IS NOT TRUE OR EXISTS(SELECT FROM public.ue_authority_acceptances a
     WHERE a.organization_id=${org} AND a.instrument_type='mandate' AND a.instrument_id=operational.id
       AND a.accepted_by=${actor} AND isfinite(a.accepted_at) AND a.accepted_at<=clock_timestamp())))
 AND EXISTS(SELECT FROM public.ue_authority_mandates m WHERE m.organization_id=${org} AND m.principal_user_id=${actor}
   AND m.kind='governance_review' AND ${liveMandate('m')} ${mandateId ? `AND m.id=${mandateId}` : ''}
   AND m.powers @> ARRAY['recover_proof']::text[] AND NOT EXISTS(SELECT FROM unnest(m.powers) power WHERE btrim(power)='' OR power<>btrim(power))
   AND jsonb_typeof(m.scope)='object' AND (m.scope-ARRAY['unitIds','territoryIds','resourceIds','accountIds','classificationCeiling'])='{}'::jsonb
   AND jsonb_typeof(m.scope->'resourceIds')='array' AND m.scope->'resourceIds' @> jsonb_build_array(${decision}::text)
   AND NOT EXISTS(SELECT FROM jsonb_each(m.scope) field WHERE
     CASE WHEN field.key='classificationCeiling' THEN field.value NOT IN ('"standard"'::jsonb,'"confidential"'::jsonb)
       WHEN jsonb_typeof(field.value)<>'array' THEN true ELSE EXISTS(SELECT FROM jsonb_array_elements(field.value) element
         WHERE jsonb_typeof(element)<>'string' OR element#>>'{}' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') END)
   AND EXISTS(SELECT FROM public.ue_authority_acceptances a WHERE a.organization_id=${org} AND a.instrument_type='mandate'
     AND a.instrument_id=m.id AND a.accepted_by=${actor} AND isfinite(a.accepted_at) AND a.accepted_at<=clock_timestamp()))`

const scopes = ['ue.proof_recovery_org', 'ue.proof_recovery_decision', 'ue.proof_recovery_request', 'app.current_org_id', 'app.current_user_id']
const declareScopes = scopes.map((name, index) => `prior_${index} text:=current_setting('${name}',true);`).join('\n ')
const restoreScopes = scopes.map((name, index) => `PERFORM set_config('${name}',coalesce(prior_${index},''),true);`).join('\n ')
export const PROOF_RECOVERY_ACTOR_BODY = `
DECLARE caller text:=coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user);
 ${declareScopes} answer boolean;
BEGIN
 IF caller<>'union_eyes_runtime' OR row_org IS NULL OR decision IS NULL OR claim IS NULL OR actor IS NULL
   OR actor IS DISTINCT FROM nullif(current_setting('app.current_user_id',true),'')
   OR row_org::text IS DISTINCT FROM nullif(current_setting('app.current_org_id',true),'')
   OR user_management.auth_business_org_authorized(row_org,NULL::text[]) IS NOT TRUE THEN RETURN false; END IF;
 PERFORM set_config('ue.proof_recovery_org',row_org::text,true);
 PERFORM set_config('ue.proof_recovery_decision',decision::text,true);
 SELECT (${proofRecoveryActorPredicate('row_org', 'decision', 'claim', 'actor')}) IS TRUE INTO answer;
 ${restoreScopes}
 RETURN coalesce(answer,false);
EXCEPTION WHEN OTHERS THEN ${restoreScopes} RAISE;
END;`

export const PROOF_RECOVERY_LIVE_BODY = `
DECLARE caller text:=coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user);
 ${declareScopes} q record; attempt_row record; p record; v record; policy_request record;
 votes integer:=0; answer boolean; named text[]; configured text[]; voter text;
BEGIN
 IF recovery IS NULL OR caller NOT IN ('union_eyes_runtime','union_eyes_system') THEN RETURN false; END IF;
 -- Internal request-ID scope grants no caller identity. Runtime organization scope is retained until its actual session is verified.
 PERFORM set_config('ue.proof_recovery_request',recovery::text,true);
 SELECT id,organization_id,decision_id,claim_id,envelope_sha256,base_generation,terminal_recovery_id,failure_code,failure_class,purpose,actor_id,authority_mandate_id,policy_version_id,policy_sha256,approval_request_id,created_at,expires_at,recovery_mode,evidence_reference INTO q FROM public.ue_decision_proof_recovery_requests WHERE id=recovery;
 IF NOT FOUND THEN ${restoreScopes} RETURN false; END IF;
 IF caller='union_eyes_runtime' AND (q.actor_id IS DISTINCT FROM nullif(current_setting('app.current_user_id',true),'')
   OR q.organization_id::text IS DISTINCT FROM nullif(current_setting('app.current_org_id',true),'')
   OR user_management.auth_business_org_authorized(q.organization_id,NULL::text[]) IS NOT TRUE) THEN ${restoreScopes} RETURN false; END IF;
 PERFORM set_config('ue.proof_recovery_org',q.organization_id::text,true);
 PERFORM set_config('ue.proof_recovery_decision',q.decision_id::text,true);
 PERFORM set_config('app.current_org_id',q.organization_id::text,true);
 PERFORM set_config('app.current_user_id',q.actor_id,true);
 SELECT (${proofRecoveryActorPredicate('q.organization_id', 'q.decision_id', 'q.claim_id', 'q.actor_id', 'q.authority_mandate_id')}) IS TRUE INTO answer;
 IF NOT coalesce(answer,false) THEN ${restoreScopes} RETURN false; END IF;
 SELECT id,organization_id,decision_id,claim_id,envelope_sha256,generation,attempt_budget,status,recovery_mode INTO attempt_row FROM public.ue_decision_proof_recovery_attempts WHERE id=recovery AND organization_id=q.organization_id
   AND decision_id=q.decision_id AND claim_id=q.claim_id AND envelope_sha256=q.envelope_sha256
   AND generation=q.base_generation+1 AND recovery_mode=q.recovery_mode AND status IN ('pending','processing');
 IF NOT FOUND OR NOT isfinite(q.created_at) OR NOT isfinite(q.expires_at) OR q.created_at>clock_timestamp()
   OR q.expires_at<=clock_timestamp() OR q.expires_at<=q.created_at THEN ${restoreScopes} RETURN false; END IF;
 IF NOT EXISTS(SELECT FROM public.ue_decision_proof_obligations o WHERE o.decision_id=q.decision_id AND o.organization_id=q.organization_id
   AND o.claim_id=q.claim_id AND o.envelope_sha256=q.envelope_sha256 AND o.status='quarantined')
   OR q.base_generation<>(SELECT coalesce(max(generation),0) FROM public.ue_decision_proof_recovery_attempts
     WHERE organization_id=q.organization_id AND decision_id=q.decision_id AND id<>recovery)
   OR q.terminal_recovery_id IS DISTINCT FROM (SELECT id FROM public.ue_decision_proof_recovery_attempts
     WHERE organization_id=q.organization_id AND decision_id=q.decision_id AND id<>recovery ORDER BY generation DESC LIMIT 1)
   OR (q.terminal_recovery_id IS NOT NULL AND NOT EXISTS(SELECT FROM public.ue_decision_proof_recovery_attempts
     WHERE id=q.terminal_recovery_id AND organization_id=q.organization_id AND decision_id=q.decision_id AND status='quarantined'))
   THEN ${restoreScopes} RETURN false; END IF;
 SELECT id,organization_id,instrument_kind,instrument_key,version,content,content_sha256,authored_by,approved_by,approved_at,approval_request_id INTO p FROM public.ue_governance_instrument_versions WHERE organization_id=q.organization_id AND id=q.policy_version_id
   AND instrument_kind='policy' AND instrument_key='proof-recovery' AND approved_at IS NOT NULL AND approved_at<=clock_timestamp()
   AND authored_by<>approved_by AND content_sha256=q.policy_sha256
   AND content_sha256=encode(sha256(convert_to(public.ue_case_decision_compact_json_v1(content),'UTF8')),'hex')
   AND version=(SELECT max(version) FROM public.ue_governance_instrument_versions WHERE organization_id=q.organization_id
     AND instrument_kind='policy' AND instrument_key='proof-recovery' AND approved_at IS NOT NULL);
 IF NOT FOUND THEN ${restoreScopes} RETURN false; END IF;
 SELECT id INTO policy_request FROM public.ue_authority_approval_requests WHERE organization_id=q.organization_id
   AND id=p.approval_request_id AND subject_type='instrument_version' AND subject_id=p.id AND status='satisfied';
 IF NOT FOUND OR NOT EXISTS(SELECT FROM public.ue_authority_approval_decisions d WHERE d.organization_id=q.organization_id
   AND d.approval_request_id=policy_request.id AND d.decision='approved' AND d.delegation_id IS NULL
   AND d.approver_user_id=d.authority_line_user_id AND d.approver_user_id=p.approved_by AND d.approver_user_id<>p.authored_by)
   THEN ${restoreScopes} RETURN false; END IF;
 IF jsonb_typeof(p.content)<>'object' OR (p.content-ARRAY['schema','organizationId','allowedFailureClasses','maxRecoveryGenerations',
   'maxAttemptsPerRecovery','authorizationMinutes','approverIds'])<>'{}'::jsonb
   OR NOT(p.content ?& ARRAY['schema','organizationId','allowedFailureClasses','maxRecoveryGenerations','maxAttemptsPerRecovery','authorizationMinutes','approverIds'])
   OR p.content->>'schema' IS DISTINCT FROM 'ue.proof-recovery-policy.v1' OR p.content->>'organizationId' IS DISTINCT FROM q.organization_id::text
   OR EXISTS(SELECT FROM unnest(ARRAY['maxRecoveryGenerations','maxAttemptsPerRecovery','authorizationMinutes']) key
     WHERE jsonb_typeof(p.content->key)<>'number' OR p.content->>key !~ '^[0-9]+$')
   OR (p.content->>'maxRecoveryGenerations')::integer NOT BETWEEN 1 AND 3
   OR (p.content->>'maxAttemptsPerRecovery')::integer NOT BETWEEN 1 AND 12
   OR (p.content->>'authorizationMinutes')::integer NOT BETWEEN 1 AND 1440
   OR attempt_row.generation>(p.content->>'maxRecoveryGenerations')::integer OR attempt_row.attempt_budget>(p.content->>'maxAttemptsPerRecovery')::integer
   OR attempt_row.attempt_budget<1 OR q.expires_at>q.created_at+make_interval(mins=>(p.content->>'authorizationMinutes')::integer)
   OR jsonb_typeof(p.content->'allowedFailureClasses')<>'array' OR NOT(p.content->'allowedFailureClasses' ? q.failure_class)
   OR EXISTS(SELECT FROM jsonb_array_elements(p.content->'allowedFailureClasses') c WHERE jsonb_typeof(c)<>'string')
   OR EXISTS(SELECT FROM jsonb_array_elements_text(p.content->'allowedFailureClasses') c
      WHERE c NOT IN ('transient_provider','signing_key_unavailable','transient_ledger','unknown_exhausted'))
   OR q.purpose NOT IN ('provider_restored','signing_material_restored','ledger_restored','existing_receipt_reconciliation')
   OR q.recovery_mode NOT IN ('resettle','verify_existing') OR (q.failure_class='unknown_exhausted' AND q.recovery_mode<>'verify_existing')
   OR jsonb_typeof(p.content->'approverIds')<>'array' OR jsonb_array_length(p.content->'approverIds') NOT BETWEEN 2 AND 10
   OR EXISTS(SELECT FROM jsonb_array_elements(p.content->'approverIds') person WHERE jsonb_typeof(person)<>'string')
   THEN ${restoreScopes} RETURN false; END IF;
 SELECT array_agg(value ORDER BY value) INTO configured FROM jsonb_array_elements_text(p.content->'approverIds');
 IF cardinality(configured)<>(SELECT count(DISTINCT value) FROM unnest(configured) value)
   OR EXISTS(SELECT FROM unnest(configured) value WHERE length(value) NOT BETWEEN 1 AND 255 OR value<>btrim(value) OR value~'[[:cntrl:]]')
   THEN ${restoreScopes} RETURN false; END IF;
 SELECT id,named_approver_ids,subject_author_id INTO v FROM public.ue_authority_approval_requests WHERE id=q.approval_request_id AND organization_id=q.organization_id
   AND subject_type='decision_proof_recovery' AND subject_id=q.id AND status='satisfied' AND risk_class='critical'
   AND required_approvals=2 AND proposed_by=q.actor_id;
 IF NOT FOUND THEN ${restoreScopes} RETURN false; END IF;
 SELECT array_agg(value ORDER BY value) INTO named FROM unnest(v.named_approver_ids) value;
 IF named IS DISTINCT FROM configured OR q.actor_id=ANY(configured)
   OR EXISTS(SELECT FROM public.ue_authority_approval_decisions WHERE organization_id=q.organization_id
     AND approval_request_id=v.id AND decision='rejected') THEN ${restoreScopes} RETURN false; END IF;
 FOR voter IN SELECT DISTINCT d.approver_user_id FROM public.ue_authority_approval_decisions d
   WHERE d.organization_id=q.organization_id AND d.approval_request_id=v.id AND d.decision='approved' AND d.delegation_id IS NULL
     AND d.approver_user_id=d.authority_line_user_id AND d.approver_user_id=ANY(configured)
     AND d.approver_user_id<>q.actor_id AND d.approver_user_id IS DISTINCT FROM v.subject_author_id
 LOOP
   PERFORM set_config('app.current_user_id',voter,true);
   SELECT (${member('q.organization_id', 'voter', true)} AND ${recusal('q.organization_id', 'q.decision_id', 'q.claim_id', 'voter')}
     AND NOT EXISTS(SELECT FROM public.ue_authority_recusals WHERE organization_id=q.organization_id AND principal_user_id=voter
       AND resource_type='approval_request' AND resource_id=v.id AND ${ACTIVE_RECUSAL_SQL})) IS TRUE INTO answer;
   IF coalesce(answer,false) THEN votes:=votes+1; END IF;
 END LOOP;
 ${restoreScopes}
 RETURN votes>=2;
EXCEPTION WHEN OTHERS THEN ${restoreScopes} RAISE;
END;`

/** Every public read is partitioned by the fixed helper's retained organization/decision/request, never by caller predicates. */
export const PROOF_RECOVERY_READER_COLUMNS: Record<string, readonly string[]> = {
  ue_authority_mandates: ['id','organization_id','principal_user_id','kind','powers','scope','source_instrument','granted_by','status','effective_at','expires_at','revoked_at','requires_acceptance'],
  ue_authority_acceptances: ['organization_id','instrument_type','instrument_id','accepted_by','accepted_at'],
  ue_authority_recusals: ['organization_id','principal_user_id','resource_type','resource_id','declared_at','lifted_at','lifted_by'],
  ue_governance_instrument_versions: ['id','organization_id','instrument_kind','instrument_key','version','content','content_sha256','authored_by','approved_by','approved_at','approval_request_id'],
  ue_authority_approval_requests: ['id','organization_id','subject_type','subject_id','status','risk_class','required_approvals','named_approver_ids','proposed_by','subject_author_id'],
  ue_authority_approval_decisions: ['organization_id','approval_request_id','decision','delegation_id','approver_user_id','authority_line_user_id'],
  ue_decision_proof_obligations: ['decision_id','organization_id','claim_id','envelope_sha256','status'],
  ue_decision_proof_recovery_requests: ['id','organization_id','decision_id','claim_id','envelope_sha256','base_generation','terminal_recovery_id','failure_code','failure_class','purpose','actor_id','authority_mandate_id','policy_version_id','policy_sha256','approval_request_id','created_at','expires_at','recovery_mode','evidence_reference'],
  ue_decision_proof_recovery_attempts: ['id','organization_id','decision_id','claim_id','envelope_sha256','generation','attempt_budget','status','recovery_mode'],
}
export const PROOF_RECOVERY_AUTHORITY_TABLES = Object.keys(PROOF_RECOVERY_READER_COLUMNS)
export const PROOF_RECOVERY_AUTHORITY_SCOPE = PROOF_RECOVERY_AUTHORITY_TABLES.map(table => `public.${table}`)
export const PROOF_RECOVERY_FUNCTIONS = [
  { name:'ue_decision_proof_recovery_actor', args:'row_org uuid, decision uuid, claim uuid, actor text', types:'uuid,uuid,uuid,text', names:['row_org','decision','claim','actor'], body:PROOF_RECOVERY_ACTOR_BODY, callers:['ue_v2_owner','union_eyes_runtime'] },
  { name:'ue_decision_proof_recovery_live', args:'recovery uuid', types:'uuid', names:['recovery'], body:PROOF_RECOVERY_LIVE_BODY, callers:['ue_v2_owner','union_eyes_runtime','union_eyes_system'] },
] as const

export function compileDecisionProofRecoveryAuthoritySql(): string {
  const owner=PROOF_RECOVERY_READER
  const statements=[`DO $proof_reader$ BEGIN
    IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='${owner}' AND NOT(rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication))
      OR has_schema_privilege('${owner}','public','CREATE')
      OR EXISTS(SELECT FROM pg_auth_members edge JOIN pg_roles reader ON reader.oid=edge.roleid JOIN pg_roles member ON member.oid=edge.member
        WHERE (reader.rolname='${owner}' AND member.rolname<>'ue_v2_owner') OR member.rolname='${owner}')
      THEN RAISE EXCEPTION 'UE_PROOF_RECOVERY_BOUNDED_READER_REQUIRED'; END IF;
    IF to_regprocedure('user_management.auth_business_org_authorized(uuid,text[])') IS NULL
      OR to_regprocedure('public.ue_case_decision_compact_json_v1(jsonb)') IS NULL
      OR to_regprocedure('public.ue_case_decision_json_key_v1(text)') IS NULL THEN RAISE EXCEPTION 'UE_PROOF_RECOVERY_CANONICAL_AUTHORITY_REQUIRED'; END IF;
    END $proof_reader$;`]
  for(const [table,columns] of Object.entries(PROOF_RECOVERY_READER_COLUMNS)) {
    const scope=table==='ue_decision_proof_recovery_requests'
      ? `id::text=nullif(current_setting('ue.proof_recovery_request',true),'') AND
        (coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user)='union_eyes_system'
        OR organization_id::text=nullif(current_setting('app.current_org_id',true),''))`
      : `organization_id::text=nullif(current_setting('ue.proof_recovery_org',true),'')${table==='ue_decision_proof_obligations'||table==='ue_decision_proof_recovery_attempts'
        ? " AND decision_id::text=nullif(current_setting('ue.proof_recovery_decision',true),'')" : ''}`
    statements.push(`GRANT SELECT (${columns.join(',')}) ON public.${table} TO ${owner};`,
      `CREATE POLICY ue_proof_recovery_reader ON public.${table} FOR SELECT TO ${owner} USING (${scope});`)
  }
  statements.push(compileCaseAuthorityReaderSchemaSql(), `GRANT USAGE ON SCHEMA user_management TO ${owner};`,
    `GRANT EXECUTE ON FUNCTION user_management.auth_business_org_authorized(uuid,text[]),public.ue_case_decision_compact_json_v1(jsonb),public.ue_case_decision_json_key_v1(text) TO ${owner};`,
    `GRANT CREATE ON SCHEMA public TO ${owner};`)
  for(const fn of PROOF_RECOVERY_FUNCTIONS) statements.push(`CREATE FUNCTION public.${fn.name}(${fn.args}) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $proof_reader$${fn.body}$proof_reader$;`,
    `ALTER FUNCTION public.${fn.name}(${fn.types}) OWNER TO ${owner};`,
    `REVOKE ALL ON FUNCTION public.${fn.name}(${fn.types}) FROM PUBLIC,union_eyes_runtime,union_eyes_system;`,
    `GRANT EXECUTE ON FUNCTION public.${fn.name}(${fn.types}) TO ${fn.callers.join(',')};`)
  statements.push(`REVOKE CREATE ON SCHEMA public FROM ${owner};`)
  return statements.join('\n')
}

export const PROOF_RECOVERY_AUTHORITY_CATALOG_QUERY = `SELECT p.proname AS name,p.prosrc AS body,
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
 WHERE n.nspname='public' AND p.proname IN ('ue_decision_proof_recovery_actor','ue_decision_proof_recovery_live') ORDER BY p.proname,p.oid`

export function decisionProofRecoveryAuthorityViolations(rows: Record<string, unknown>[]): string[] {
  if(rows.length!==PROOF_RECOVERY_FUNCTIONS.length) return ['exact proof recovery authority function family required']
  for(const fn of PROOF_RECOVERY_FUNCTIONS) {
    const matches=rows.filter(row=>row.name===fn.name)
    if(matches.length!==1) return ['duplicate or missing proof recovery authority function']
    const row=matches[0]
    if(row.body!==fn.body || row.args!==fn.args || row.returns!=='boolean' || row.owner!==PROOF_RECOVERY_READER
      || row.prosecdef!==true || row.provolatile!=='v' || row.proleakproof!==false || row.proretset!==false || row.proisstrict!==false
      || row.proparallel!=='u' || row.prokind!=='f' || Number(row.procost)!==100 || Number(row.prorows)!==0
      || row.provariadic!=='0' || row.prosupport!=='-' || row.pronargdefaults!==0 || row.defaults!==null
      || row.language!=='plpgsql' || JSON.stringify(row.proconfig)!==JSON.stringify(['search_path=pg_catalog'])
      || JSON.stringify(row.proargnames)!==JSON.stringify(fn.names) || row.proargmodes!==null
      || row.owner_closed!==true || row.reader_public_usage!==true || row.reader_public_create!==false
      || row.reader_public_grant_option!==false || row.no_grant_options!==true
      || JSON.stringify(row.callers)!==JSON.stringify([PROOF_RECOVERY_READER,...fn.callers].sort()))
      return ['proof recovery authority differs from exact bounded source/role/ACL']
  }
  return []
}
