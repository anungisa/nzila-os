import { creatorAdminEdgeSql } from './closed-role-membership'
import { RETENTION_PRIMARY_EXECUTOR } from './retention-primary-roles'
/** Private governance projections. These booleans grant no vote, content export, signing or institutional authority. */
import { PLATFORM_ORGANIZATION_ID } from '../../lib/authority/platform-organization'
import type { SqlExecutor } from '../../lib/authority/store/executor'
import policyDeparse from './private-governance-policy-deparse.json'

export const PRIVATE_GOVERNANCE_READER = 'nzila_auth_org_authority_reader'
export const PRIVATE_GOVERNANCE_PREFIXES = ['private-author-transition.', 'private-author-acceptance.', 'privacy-delivery.', 'retention-obligation.', 'privacy-notification.', 'exit-closure-plan.', 'exit-transfer-enrollment.',
  'institutional-intervention.', 'institutional-restoration.', 'institutional-restoration-receipt.', 'nar-signing-identity.'] as const
export const PRIVATE_GOVERNANCE_KEYS = ['information-inventory', 'retention-execution-plan'] as const
export const isPrivateGovernanceKey = (key: string) => PRIVATE_GOVERNANCE_PREFIXES.some(prefix => key.startsWith(prefix)) || (PRIVATE_GOVERNANCE_KEYS as readonly string[]).includes(key)
const literal = (text: string) => `'${text.replaceAll("'", "''")}'`
export const privateKeySql = (key: string, includePortability = true) => `(${[...PRIVATE_GOVERNANCE_PREFIXES, ...(includePortability ? ['exit-portability.'] : [])].map(prefix => `${key} LIKE ${literal(prefix + '%')}`).join(' OR ')} OR ${key} IN (${PRIVATE_GOVERNANCE_KEYS.map(literal).join(',')}))`
const scopeNames = ['org', 'key', 'version', 'request', 'decision', 'event', 'actor'] as const
const saveScope = scopeNames.map(name => `old_${name} text:=current_setting('ue.private_governance_${name}',true);`).join('\n ')
const restoreScope = scopeNames.map(name => `PERFORM set_config('ue.private_governance_${name}',coalesce(old_${name},''),true);`).join('\n ')

const liveOffice = (principal: string, mandate?: string) => `EXISTS(SELECT FROM public.ue_authority_mandates m
 WHERE m.organization_id=row_org AND m.principal_user_id::text=${principal} ${mandate?`AND m.id::text=${mandate}`:''} AND m.kind='executive_office' AND 'approve'=ANY(m.powers)
 AND m.status='active' AND m.revoked_at IS NULL AND isfinite(m.effective_at) AND isfinite(m.expires_at)
 AND m.effective_at<=clock_timestamp() AND m.expires_at>clock_timestamp() AND m.expires_at>m.effective_at
 AND NOT EXISTS(SELECT FROM public.ue_authority_acceptances a WHERE a.organization_id=row_org AND a.instrument_type='mandate' AND a.instrument_id=m.id
  AND(a.accepted_by::text<>m.principal_user_id::text OR NOT isfinite(a.accepted_at) OR a.accepted_at>clock_timestamp()))
 AND(NOT m.requires_acceptance OR EXISTS(SELECT FROM public.ue_authority_acceptances a WHERE a.organization_id=row_org AND a.instrument_type='mandate'
  AND a.instrument_id=m.id AND a.accepted_by::text=m.principal_user_id::text AND isfinite(a.accepted_at) AND a.accepted_at<=clock_timestamp())))`

export const PRIVATE_GOVERNANCE_VISIBLE_BODY = `
DECLARE caller text:=coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user);
 actor text:=nullif(current_setting('app.current_user_id',true),''); target uuid; request_id uuid; v record; r record; e record; plan record; answer boolean:=false;
 ${saveScope}
BEGIN
 IF caller<>'union_eyes_runtime' OR row_org IS NULL OR actor IS NULL
  OR user_management.auth_business_org_authorized(row_org,NULL::text[]) IS NOT TRUE THEN RETURN false; END IF;
 IF resource_kind NOT IN('ue_governance_instrument_versions','ue_authority_approval_requests','ue_authority_approval_decisions','ue_authority_events') THEN RETURN true; END IF;
 IF resource_id IS NULL OR resource_id !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN RETURN false; END IF;
 target:=resource_id::uuid;
 PERFORM set_config('ue.private_governance_org',row_org::text,true);
 PERFORM set_config('ue.private_governance_actor',actor,true);
 IF resource_kind='ue_authority_events' THEN
  PERFORM set_config('ue.private_governance_event',target::text,true);
  SELECT source_table,source_id INTO e FROM public.ue_authority_events WHERE organization_id=row_org AND id=target;
  IF NOT FOUND THEN ${restoreScope} RETURN false; END IF;
  resource_kind:=e.source_table;target:=e.source_id;
 END IF;
 IF resource_kind='ue_authority_approval_decisions' THEN
  PERFORM set_config('ue.private_governance_decision',target::text,true);
  SELECT approval_request_id INTO request_id FROM public.ue_authority_approval_decisions WHERE organization_id=row_org AND id=target;
  IF NOT FOUND THEN ${restoreScope} RETURN false; END IF;
  target:=request_id;resource_kind:='ue_authority_approval_requests';
 END IF;
 IF resource_kind='ue_authority_approval_requests' THEN
  PERFORM set_config('ue.private_governance_request',target::text,true);
  SELECT id,subject_type,subject_id,status,named_approver_ids,proposed_by,subject_author_id,risk_class INTO r
    FROM public.ue_authority_approval_requests WHERE organization_id=row_org AND id=target;
  IF NOT FOUND THEN ${restoreScope} RETURN false; END IF;
  IF r.subject_type<>'instrument_version' THEN ${restoreScope} RETURN true; END IF;
  target:=r.subject_id;resource_kind:='ue_governance_instrument_versions';
 END IF;
 IF resource_kind<>'ue_governance_instrument_versions' THEN ${restoreScope} RETURN true; END IF;
 PERFORM set_config('ue.private_governance_version',target::text,true);
 SELECT id,instrument_kind,instrument_key,content,content_sha256,authored_by,approved_by,approval_request_id INTO v
  FROM public.ue_governance_instrument_versions WHERE organization_id=row_org AND id=target;
 IF NOT FOUND THEN ${restoreScope} RETURN false; END IF;
 IF NOT ${privateKeySql('v.instrument_key')} THEN ${restoreScope} RETURN true; END IF;
 IF v.instrument_kind<>'policy' THEN ${restoreScope} RETURN false; END IF;
 answer:=v.authored_by=actor OR v.approved_by=actor
  OR (v.instrument_key LIKE 'exit-portability.%' AND v.content->>'capturePrincipalId'=actor)
  OR (v.instrument_key LIKE 'institutional-intervention.%' AND v.content->'targetMandate'->>'trusteeUserId'=actor)
  OR (v.instrument_key LIKE 'institutional-restoration.%' AND v.content->>'recorderUserId'=actor)
  OR (v.instrument_key LIKE 'institutional-restoration-receipt.%' AND v.content->>'recorderUserId'=actor);
 IF NOT coalesce(answer,false) AND v.instrument_key LIKE 'private-author-transition.%' THEN
  answer:=v.content->>'newAuthorId'=actor;
 END IF;
 -- A handover participant may read only the receipt bound to their exact adopted plan.
 IF NOT coalesce(answer,false) AND v.instrument_key LIKE 'private-author-acceptance.%'
  AND v.content->>'schema'='ue.private-author-acceptance.v1' AND v.content->>'transitionVersionId'~'^[0-9a-f-]{36}$'
  AND v.instrument_key='private-author-acceptance.'||(v.content->>'transitionVersionId') THEN
  PERFORM set_config('ue.private_governance_version',v.content->>'transitionVersionId',true);
  PERFORM set_config('ue.private_governance_key','private-author-transition.'||encode(sha256(convert_to(v.content->>'instrumentKey','UTF8')),'hex'),true);
  SELECT id,content,content_sha256,authored_by,approved_by,approved_at INTO plan FROM public.ue_governance_instrument_versions
   WHERE organization_id=row_org AND id=(v.content->>'transitionVersionId')::uuid AND instrument_kind='policy'
    AND instrument_key=current_setting('ue.private_governance_key') AND approved_at IS NOT NULL;
  IF FOUND AND plan.content_sha256=v.content->>'transitionContentSha256' AND plan.content->>'newAuthorId'=v.authored_by
   AND v.content->>'newAuthorId'=v.authored_by AND v.content->>'organizationId'=row_org::text AND v.content->'grantsAuthority'='false'::jsonb THEN
   answer:=public.ue_private_governance_visible(row_org,'ue_governance_instrument_versions',plan.id::text);
  END IF;
 END IF;
 IF NOT coalesce(answer,false) AND to_regprocedure('public.ue_private_author_transition_allowed(uuid,text,uuid,text,text)') IS NOT NULL THEN
  answer:=public.ue_private_author_transition_allowed(row_org,v.instrument_key,v.id,v.content_sha256,'read');
 END IF;
 -- Existing operational-administrator floor, only for administrative metadata families.
 -- It never widens exit-portability's narrower requester/author/named-reviewer boundary.
 IF v.instrument_key NOT LIKE 'exit-portability.%' THEN
  answer:=answer OR (row_org<>${literal(PLATFORM_ORGANIZATION_ID)}::uuid AND user_management.auth_business_org_authorized(row_org,ARRAY['admin','president']))
    OR (row_org=${literal(PLATFORM_ORGANIZATION_ID)}::uuid AND user_management.auth_business_org_authorized(row_org,ARRAY['executive']));
 END IF;
 -- A transition recorder may inspect only the predecessor/successor committed by the current independently adopted plan.
 -- No office title, unapproved plan, caller setting or unrelated plan confers this dependency visibility.
 IF NOT coalesce(answer,false) AND v.instrument_key LIKE 'institutional-intervention.%' THEN
  PERFORM set_config('ue.private_governance_key','institutional-restoration.'||row_org::text,true);
  SELECT id,content,authored_by,approved_by,approved_at,approval_request_id INTO plan FROM public.ue_governance_instrument_versions p
    WHERE p.organization_id=row_org AND p.instrument_kind='policy' AND p.instrument_key='institutional-restoration.'||row_org::text
      AND p.approved_at IS NOT NULL ORDER BY p.version DESC LIMIT 1;
  IF FOUND AND plan.content->>'schema'='ue.institutional-restoration.v1' AND plan.content->>'organizationId'=row_org::text
    AND plan.content->>'recorderUserId'=actor AND plan.approved_by IS NOT NULL AND plan.approved_by<>plan.authored_by
    AND plan.approved_by<>actor AND isfinite(plan.approved_at) AND plan.approved_at<=clock_timestamp()
    AND ${liveOffice('actor', "plan.content->>'recorderMandateId'")}
    AND((plan.content->'predecessor'->>'policyVersionId'=v.id::text AND plan.content->'predecessor'->>'policyContentSha256'=v.content_sha256)
      OR(plan.content->'successor'->>'policyVersionId'=v.id::text AND plan.content->'successor'->>'policyContentSha256'=v.content_sha256)) THEN
    PERFORM set_config('ue.private_governance_request',plan.approval_request_id::text,true);
    answer:=EXISTS(SELECT FROM public.ue_authority_approval_requests request WHERE request.organization_id=row_org AND request.id=plan.approval_request_id
      AND request.subject_type='instrument_version' AND request.subject_id=plan.id AND request.status='satisfied'
      AND request.proposed_by::text=plan.authored_by AND request.subject_author_id::text=plan.authored_by
      AND EXISTS(SELECT FROM public.ue_authority_approval_decisions vote WHERE vote.organization_id=row_org AND vote.approval_request_id=request.id
        AND vote.decision='approved' AND vote.authority_line_user_id::text=plan.approved_by
        AND vote.approver_user_id::text<>plan.authored_by AND vote.approver_user_id::text<>actor));
  END IF;
 END IF;
 IF NOT coalesce(answer,false) AND v.approval_request_id IS NOT NULL THEN
  PERFORM set_config('ue.private_governance_request',v.approval_request_id::text,true);
  SELECT id,subject_type,subject_id,status,named_approver_ids,proposed_by,subject_author_id,risk_class INTO r
    FROM public.ue_authority_approval_requests WHERE organization_id=row_org AND id=v.approval_request_id;
  answer:=FOUND AND r.subject_type='instrument_version' AND r.subject_id=v.id AND r.proposed_by::text=v.authored_by
    AND r.subject_author_id::text=v.authored_by AND r.status IN('open','satisfied')
    AND actor<>v.authored_by AND (
     actor=ANY(r.named_approver_ids::text[])
     OR(cardinality(r.named_approver_ids)=0 AND ${liveOffice('actor')})
     OR(r.risk_class NOT IN('high','critical') AND EXISTS(SELECT FROM public.ue_authority_delegations d
       WHERE d.organization_id=row_org AND d.delegate_user_id::text=actor AND d.status='active' AND d.revoked_at IS NULL
       AND 'governance:approve'=ANY(d.actions) AND 'approval_request'=ANY(d.resource_types)
       AND isfinite(d.effective_at) AND isfinite(d.expires_at) AND d.effective_at<=clock_timestamp() AND d.expires_at>clock_timestamp()
       AND d.expires_at>d.effective_at AND d.delegator_user_id::text<>v.authored_by
       AND(cardinality(r.named_approver_ids)=0 OR d.delegator_user_id::text=ANY(r.named_approver_ids::text[]))
       AND EXISTS(SELECT FROM user_management.ue_authority_membership_rows(row_org,ARRAY[d.delegator_user_id::text]) member
         WHERE member.user_id=d.delegator_user_id::text AND member.organization_id=row_org AND member.member_active AND member.user_active AND member.lifecycle_state='active')
       AND ${liveOffice('d.delegator_user_id::text')}
       AND NOT EXISTS(SELECT FROM public.ue_authority_acceptances a WHERE a.organization_id=row_org AND a.instrument_type='delegation' AND a.instrument_id=d.id
         AND(a.accepted_by::text<>actor OR NOT isfinite(a.accepted_at) OR a.accepted_at>clock_timestamp()))
       AND(NOT d.requires_acceptance OR EXISTS(SELECT FROM public.ue_authority_acceptances a WHERE a.organization_id=row_org AND a.instrument_type='delegation'
         AND a.instrument_id=d.id AND a.accepted_by::text=actor AND isfinite(a.accepted_at) AND a.accepted_at<=clock_timestamp())))));
 END IF;
 ${restoreScope} RETURN coalesce(answer,false);
EXCEPTION WHEN OTHERS THEN ${restoreScope} RAISE;
END;`

export const PRIVATE_GOVERNANCE_CURRENT_BODY = `
DECLARE caller text:=coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user); answer boolean:=false;
 actor text:=nullif(current_setting('app.current_user_id',true),''); plan record;
 ${saveScope}
BEGIN
 IF caller<>'union_eyes_runtime' OR row_org IS NULL OR instrument IS NULL OR operation IS NULL OR NOT ${privateKeySql('instrument',false)}
   OR user_management.auth_business_org_authorized(row_org,NULL::text[]) IS NOT TRUE
   OR operation NOT IN('current','approve','append_visible_history') THEN RETURN false; END IF;
 PERFORM set_config('ue.private_governance_org',row_org::text,true);
 PERFORM set_config('ue.private_governance_actor',actor,true);
 PERFORM set_config('ue.private_governance_key',instrument,true);
 IF (SELECT count(*) FROM public.ue_governance_instrument_versions WHERE organization_id=row_org AND instrument_key=instrument)>1024
   THEN ${restoreScope} RETURN false; END IF;
 IF operation='append_visible_history' THEN
  answer:=candidate IS NULL AND digest IS NULL AND NOT EXISTS(SELECT FROM public.ue_governance_instrument_versions v
    WHERE v.organization_id=row_org AND v.instrument_key=instrument
      AND public.ue_private_governance_visible(row_org,'ue_governance_instrument_versions',v.id::text) IS NOT TRUE);
  IF NOT coalesce(answer,false) THEN
   IF NOT coalesce(answer,false) AND to_regprocedure('public.ue_private_author_transition_allowed(uuid,text,uuid,text,text)') IS NOT NULL THEN
    SELECT public.ue_private_author_transition_allowed(row_org,instrument,latest.id,latest.content_sha256,'append') INTO answer
     FROM public.ue_governance_instrument_versions latest WHERE latest.organization_id=row_org AND latest.instrument_key=instrument ORDER BY latest.version DESC LIMIT 1;
   END IF;
  END IF;
 ELSIF operation='current' AND candidate IS NULL AND digest IS NULL THEN
  IF NOT EXISTS(SELECT FROM public.ue_governance_instrument_versions v WHERE v.organization_id=row_org
    AND v.instrument_key=instrument AND v.approved_at IS NOT NULL) THEN
   -- Unknown and invisible namespaces are indistinguishable to an unrelated member.
   answer:=(row_org<>${literal(PLATFORM_ORGANIZATION_ID)}::uuid AND user_management.auth_business_org_authorized(row_org,ARRAY['admin','president']))
    OR(row_org=${literal(PLATFORM_ORGANIZATION_ID)}::uuid AND user_management.auth_business_org_authorized(row_org,ARRAY['executive']))
    OR EXISTS(SELECT FROM public.ue_governance_instrument_versions pending WHERE pending.organization_id=row_org AND pending.instrument_key=instrument
      AND public.ue_private_governance_visible(row_org,'ue_governance_instrument_versions',pending.id::text));
   IF NOT coalesce(answer,false) AND instrument LIKE 'institutional-restoration-receipt.%' THEN
    PERFORM set_config('ue.private_governance_key','institutional-restoration.'||row_org::text,true);
    SELECT id,content,authored_by,approved_by,approved_at,approval_request_id INTO plan FROM public.ue_governance_instrument_versions p
     WHERE p.organization_id=row_org AND p.instrument_kind='policy' AND p.instrument_key='institutional-restoration.'||row_org::text
      AND p.approved_at IS NOT NULL ORDER BY p.version DESC LIMIT 1;
    IF FOUND AND plan.content->>'schema'='ue.institutional-restoration.v1' AND plan.content->>'organizationId'=row_org::text
     AND plan.content->>'recorderUserId'=actor AND instrument='institutional-restoration-receipt.'||(plan.content->'predecessor'->>'mandateId')
     AND plan.approved_by IS NOT NULL AND plan.approved_by<>plan.authored_by AND plan.approved_by<>actor
     AND isfinite(plan.approved_at) AND plan.approved_at<=clock_timestamp()
     AND ${liveOffice('actor', "plan.content->>'recorderMandateId'")} THEN
     PERFORM set_config('ue.private_governance_request',plan.approval_request_id::text,true);
     answer:=EXISTS(SELECT FROM public.ue_authority_approval_requests request WHERE request.organization_id=row_org AND request.id=plan.approval_request_id
      AND request.subject_type='instrument_version' AND request.subject_id=plan.id AND request.status='satisfied'
      AND request.proposed_by::text=plan.authored_by AND request.subject_author_id::text=plan.authored_by
      AND EXISTS(SELECT FROM public.ue_authority_approval_decisions vote WHERE vote.organization_id=row_org AND vote.approval_request_id=request.id
       AND vote.decision='approved' AND vote.authority_line_user_id::text=plan.approved_by
       AND vote.approver_user_id::text<>plan.authored_by AND vote.approver_user_id::text<>actor));
    END IF;
   END IF;
  END IF;
 ELSIF candidate IS NOT NULL AND digest ~ '^[0-9a-f]{64}$' THEN
  answer:=EXISTS(SELECT FROM public.ue_governance_instrument_versions v WHERE v.organization_id=row_org AND v.instrument_kind='policy'
    AND v.instrument_key=instrument AND v.id=candidate AND v.content_sha256=digest
    AND public.ue_private_governance_visible(row_org,'ue_governance_instrument_versions',v.id::text)
    AND ((operation='current' AND v.approved_at IS NOT NULL AND v.version=(SELECT max(newer.version)
      FROM public.ue_governance_instrument_versions newer WHERE newer.organization_id=row_org AND newer.instrument_key=instrument AND newer.approved_at IS NOT NULL))
      OR(operation='approve' AND v.approved_at IS NULL AND NOT EXISTS(SELECT FROM public.ue_governance_instrument_versions newer
        WHERE newer.organization_id=row_org AND newer.instrument_key=instrument AND newer.approved_at IS NOT NULL AND newer.version>v.version))));
 END IF;
 ${restoreScope} RETURN coalesce(answer,false);
EXCEPTION WHEN OTHERS THEN ${restoreScope} RAISE;
END;`

export const PRIVATE_GOVERNANCE_FUNCTIONS = [
  { name: 'ue_private_governance_visible', args: 'row_org uuid, resource_kind text, resource_id text', types: 'uuid,text,text', names: ['row_org','resource_kind','resource_id'], body: PRIVATE_GOVERNANCE_VISIBLE_BODY },
  { name: 'ue_private_governance_current', args: 'row_org uuid, instrument text, candidate uuid, digest text, operation text', types: 'uuid,text,uuid,text,text', names: ['row_org','instrument','candidate','digest','operation'], body: PRIVATE_GOVERNANCE_CURRENT_BODY },
] as const
const orgScope = "organization_id::text=NULLIF(current_setting('ue.private_governance_org',true),'')"
const actorScope = "NULLIF(current_setting('ue.private_governance_actor',true),'')"
const delegatorScope = `SELECT d.delegator_user_id FROM public.ue_authority_delegations d WHERE d.organization_id::text=NULLIF(current_setting('ue.private_governance_org',true),'') AND d.delegate_user_id::text=${actorScope}`
export const PRIVATE_GOVERNANCE_READER_POLICIES = [
  {table:'ue_authority_delegations',name:'ue_private_governance_delegation_reader',expression:`${orgScope} AND delegate_user_id::text=${actorScope}`},
  {table:'ue_authority_mandates',name:'ue_private_governance_office_reader',expression:`${orgScope} AND (principal_user_id::text=${actorScope} OR principal_user_id IN(${delegatorScope}))`},
  {table:'ue_authority_acceptances',name:'ue_private_governance_acceptance_reader',expression:`${orgScope} AND (accepted_by::text=${actorScope} OR accepted_by IN(${delegatorScope}))`},
  { table: 'ue_governance_instrument_versions', name: 'ue_private_governance_version_reader', expression: `${orgScope} AND (id::text=NULLIF(current_setting('ue.private_governance_version',true),'') OR instrument_key=NULLIF(current_setting('ue.private_governance_key',true),''))` },
  ...[['ue_authority_approval_requests','request'],['ue_authority_approval_decisions','decision'],['ue_authority_events','event']].map(([table,part]) => ({table,name:`ue_private_governance_${part}_reader`,expression:`${orgScope} AND (id::text=NULLIF(current_setting('ue.private_governance_${part}',true),'')${part==='decision'?" OR approval_request_id::text=NULLIF(current_setting('ue.private_governance_request',true),'')":''})` })),
] as const
const visible = (kind: string, id: string) => `public.ue_private_governance_visible(organization_id,${literal(kind)},${id}::text)`
export const PRIVATE_GOVERNANCE_RUNTIME_POLICIES = [
  { table: 'ue_governance_instrument_versions', name: 'ue_private_governance_versions', expression: `NOT ${privateKeySql('instrument_key',false)} OR ${visible('ue_governance_instrument_versions','id')}` },
  { table: 'ue_governance_instrument_versions', name: 'ue_private_governance_system', role: 'union_eyes_system', expression: `NOT ${privateKeySql('instrument_key',false)}` },
  { table: 'ue_authority_approval_requests', name: 'ue_private_governance_requests', expression: `subject_type<>'instrument_version' OR ${visible('ue_governance_instrument_versions','subject_id')}` },
  { table: 'ue_authority_approval_decisions', name: 'ue_private_governance_decisions', expression: visible('ue_authority_approval_requests','approval_request_id') },
  { table: 'ue_authority_events', name: 'ue_private_governance_events', expression: `source_table NOT IN('ue_authority_approval_requests','ue_authority_approval_decisions') OR ${visible('ue_authority_events','id')}` },
  { table: 'audit_logs', name: 'ue_private_governance_audit', expression: `${visible('resource_type','resource_id').replace("'resource_type'",'resource_type')}
    AND (details->'authorityEventIds' IS NULL OR (jsonb_typeof(details->'authorityEventIds')='array'
      AND jsonb_array_length(details->'authorityEventIds')<=1024
      AND NOT EXISTS(SELECT FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(details->'authorityEventIds')='array' THEN details->'authorityEventIds' ELSE '[]'::jsonb END) event_id
        WHERE public.ue_private_governance_visible(organization_id,'ue_authority_events',event_id) IS NOT TRUE)))` },
] as const
export const PRIVATE_GOVERNANCE_READER_COLUMNS = {
  ue_governance_instrument_versions: ['id','organization_id','instrument_kind','instrument_key','version','content','content_sha256','authored_by','approved_by','approved_at','approval_request_id'],
  ue_authority_approval_requests: ['id','organization_id','subject_type','subject_id','status','named_approver_ids','proposed_by','subject_author_id','risk_class'],
  ue_authority_mandates: ['id','organization_id','principal_user_id','kind','powers','status','revoked_at','effective_at','expires_at','requires_acceptance'],
  ue_authority_delegations: ['id','organization_id','delegator_user_id','delegate_user_id','status','revoked_at','actions','resource_types','effective_at','expires_at','requires_acceptance'],
  ue_authority_acceptances: ['organization_id','instrument_type','instrument_id','accepted_by','accepted_at'],
  ue_authority_approval_decisions: ['id','organization_id','approval_request_id','decision','authority_line_user_id','approver_user_id'],
  ue_authority_events: ['id','organization_id','source_table','source_id'],
} as const
export const PRIVATE_GOVERNANCE_SCOPE = [...Object.keys(PRIVATE_GOVERNANCE_READER_COLUMNS).map(table => `public.${table}`),'public.audit_logs']

export function compilePrivateGovernanceAuthoritySql(): string {
  const reader=PRIVATE_GOVERNANCE_READER, allPolicies=[...PRIVATE_GOVERNANCE_READER_POLICIES,...PRIVATE_GOVERNANCE_RUNTIME_POLICIES]
  return `DO $private_governance$ BEGIN
    IF NOT EXISTS(SELECT FROM pg_roles r WHERE r.rolname='${reader}' AND NOT(r.rolsuper OR r.rolbypassrls OR r.rolcanlogin OR r.rolinherit OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication))
      OR has_schema_privilege('${reader}','public','CREATE') OR has_schema_privilege('${reader}','public','USAGE WITH GRANT OPTION')
      OR EXISTS(SELECT FROM pg_auth_members edge JOIN pg_roles r ON r.oid=edge.roleid JOIN pg_roles m ON m.oid=edge.member WHERE(r.rolname='${reader}' AND m.rolname<>'ue_v2_owner') OR m.rolname='${reader}')
      THEN RAISE EXCEPTION 'PRIVATE_GOVERNANCE_CLOSED_READER_REQUIRED'; END IF;
    IF to_regprocedure('user_management.auth_business_org_authorized(uuid,text[])') IS NULL
      OR to_regprocedure('user_management.ue_authority_membership_rows(uuid,text[])') IS NULL
      OR EXISTS(SELECT FROM unnest(ARRAY[${PRIVATE_GOVERNANCE_SCOPE.map(literal).join(',')}]) name
        WHERE NOT EXISTS(SELECT FROM pg_class c WHERE c.oid=to_regclass(name) AND c.relkind='r' AND c.relrowsecurity AND c.relforcerowsecurity AND pg_get_userbyid(c.relowner)='ue_v2_owner'))
      THEN RAISE EXCEPTION 'PRIVATE_GOVERNANCE_CANONICAL_SOURCE_REQUIRED'; END IF;
    IF EXISTS(SELECT FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace WHERE n.nspname='public' AND f.proname IN(${PRIVATE_GOVERNANCE_FUNCTIONS.map(fn=>literal(fn.name)).join(',')}))
      OR EXISTS(SELECT FROM pg_policy p WHERE p.polname IN(${allPolicies.map(p=>literal(p.name)).join(',')}))
      THEN RAISE EXCEPTION 'PRIVATE_GOVERNANCE_EXISTING_SOURCE_REQUIRES_RECONCILIATION'; END IF;
  END $private_governance$;
  GRANT USAGE ON SCHEMA public TO ${reader};
  ${Object.entries(PRIVATE_GOVERNANCE_READER_COLUMNS).map(([table,columns])=>`GRANT SELECT(${columns.join(',')}) ON public.${table} TO ${reader};`).join('\n')}
  ${PRIVATE_GOVERNANCE_READER_POLICIES.map(p=>`CREATE POLICY ${p.name} ON public.${p.table} FOR SELECT TO ${reader} USING(${p.expression});`).join('\n')}
  GRANT CREATE ON SCHEMA public TO ${reader};
  ${PRIVATE_GOVERNANCE_FUNCTIONS.map(fn=>`CREATE FUNCTION public.${fn.name}(${fn.args}) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $private_fn$${fn.body}$private_fn$;
    ALTER FUNCTION public.${fn.name}(${fn.types}) OWNER TO ${reader};REVOKE ALL ON FUNCTION public.${fn.name}(${fn.types}) FROM PUBLIC,union_eyes_runtime,union_eyes_system;
    GRANT EXECUTE ON FUNCTION public.${fn.name}(${fn.types}) TO union_eyes_runtime${fn.name==='ue_private_governance_current'?','+RETENTION_PRIMARY_EXECUTOR:''};`).join('\n')}
  REVOKE CREATE ON SCHEMA public FROM ${reader};
  ${PRIVATE_GOVERNANCE_RUNTIME_POLICIES.map(p=>`CREATE POLICY ${p.name} ON public.${p.table} AS RESTRICTIVE FOR SELECT TO ${'role' in p?p.role:'union_eyes_runtime'} USING(${p.expression});`).join('\n')}`
}

export const PRIVATE_GOVERNANCE_CATALOG_QUERY = `SELECT 'function' AS facet,to_jsonb(row) AS value FROM (
 SELECT f.proname AS name,f.prosrc AS body,pg_get_function_identity_arguments(f.oid) AS args,
  pg_get_userbyid(f.proowner) AS owner,f.prorettype::regtype::text AS returns,l.lanname AS language,f.prosecdef,f.proconfig,
  f.provolatile,f.proparallel,f.proleakproof,f.proretset,f.proisstrict,f.prokind,f.procost,f.prorows,f.provariadic::text,f.prosupport::text,
  f.pronargdefaults,pg_get_expr(f.proargdefaults,0) AS defaults,f.proargnames,f.proargmodes,
  ARRAY(SELECT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END::text FROM aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a WHERE a.privilege_type='EXECUTE' ORDER BY 1) AS callers,
  NOT EXISTS(SELECT FROM aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a WHERE a.is_grantable AND a.grantee<>f.proowner) AS no_grant_options
 FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace JOIN pg_language l ON l.oid=f.prolang
 WHERE n.nspname='public' AND f.proname IN(${PRIVATE_GOVERNANCE_FUNCTIONS.map(fn=>literal(fn.name)).join(',')})
 ) row UNION ALL SELECT 'policy',to_jsonb(row) FROM (
 SELECT c.relname AS table,p.polname AS name,p.polcmd AS command,p.polpermissive AS permissive,
  ARRAY(SELECT CASE WHEN role=0 THEN 'PUBLIC' ELSE pg_get_userbyid(role) END::text FROM unnest(p.polroles) role ORDER BY 1) AS roles,
  pg_get_expr(p.polqual,p.polrelid) AS using,pg_get_expr(p.polwithcheck,p.polrelid) AS check
 FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND p.polname IN(${[...PRIVATE_GOVERNANCE_READER_POLICIES,...PRIVATE_GOVERNANCE_RUNTIME_POLICIES].map(p=>literal(p.name)).join(',')})
 ) row UNION ALL SELECT 'table',to_jsonb(row) FROM (
 SELECT c.relname AS name,pg_get_userbyid(c.relowner) AS owner,c.relkind,c.relrowsecurity,c.relforcerowsecurity,
  has_table_privilege('${PRIVATE_GOVERNANCE_READER}',c.oid,'SELECT') AS reader_table_select,
  ARRAY(SELECT a.attname::text FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped AND has_column_privilege('${PRIVATE_GOVERNANCE_READER}',c.oid,a.attname,'SELECT') ORDER BY 1) AS reader_columns
 FROM pg_class c WHERE c.oid=ANY(ARRAY[${PRIVATE_GOVERNANCE_SCOPE.map(name=>`${literal(name)}::regclass`).join(',')}])
 ) row UNION ALL SELECT 'reader',to_jsonb(row) FROM (
 SELECT r.rolname AS name,NOT(r.rolsuper OR r.rolbypassrls OR r.rolcanlogin OR r.rolinherit OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication) AS closed,
  NOT EXISTS(SELECT FROM pg_auth_members edge JOIN pg_roles m ON m.oid=edge.member WHERE(edge.roleid=r.oid AND m.rolname<>'ue_v2_owner' AND NOT ${creatorAdminEdgeSql('edge')}) OR edge.member=r.oid) AS closed_edges,
  has_schema_privilege(r.rolname,'public','USAGE') AS usage,has_schema_privilege(r.rolname,'public','CREATE') AS create,
  has_schema_privilege(r.rolname,'public','USAGE WITH GRANT OPTION') AS grant_option
 FROM pg_roles r WHERE r.rolname='${PRIVATE_GOVERNANCE_READER}'
 ) row`

const normalized = (value: unknown) => typeof value==='string'?value.replace(/\s+/g,' ').trim():value
export function privateGovernanceAuthorityViolations(rows: readonly Record<string,unknown>[]): string[] {
 const facets=(kind:string)=>rows.filter(row=>row.facet===kind).map(row=>row.value as Record<string,unknown>)
 if(rows.some(row=>!['function','policy','table','reader'].includes(String(row.facet))||!row.value||typeof row.value!=='object'||Array.isArray(row.value)))return ['Private governance catalog transport differs']
 const functions=facets('function'),policies=facets('policy'),tables=facets('table'),readers=facets('reader')
 if(functions.length!==2||policies.length!==PRIVATE_GOVERNANCE_READER_POLICIES.length+PRIVATE_GOVERNANCE_RUNTIME_POLICIES.length||tables.length!==PRIVATE_GOVERNANCE_SCOPE.length||readers.length!==1)return ['Private governance source family is incomplete']
 for(const fn of PRIVATE_GOVERNANCE_FUNCTIONS){const row=functions.find(r=>r.name===fn.name)
  if(!row||row.body!==fn.body||row.args!==fn.args||row.owner!==PRIVATE_GOVERNANCE_READER||row.returns!=='boolean'||row.language!=='plpgsql'||row.prosecdef!==true
   ||JSON.stringify(row.proconfig)!==JSON.stringify(['search_path=pg_catalog'])||row.provolatile!=='v'||row.proparallel!=='u'||row.proleakproof!==false||row.proretset!==false||row.proisstrict!==false
   ||row.prokind!=='f'||Number(row.procost)!==100||Number(row.prorows)!==0||row.provariadic!=='0'||row.prosupport!=='-'||row.pronargdefaults!==0||row.defaults!==null||row.proargmodes!==null
   ||JSON.stringify(row.proargnames)!==JSON.stringify(fn.names)||JSON.stringify(row.callers)!==JSON.stringify([PRIVATE_GOVERNANCE_READER,'union_eyes_runtime',...(fn.name==='ue_private_governance_current'?[RETENTION_PRIMARY_EXECUTOR]:[])].sort())||row.no_grant_options!==true)return ['Private governance boolean execution differs']
 }
 for(const policy of [...PRIVATE_GOVERNANCE_READER_POLICIES,...PRIVATE_GOVERNANCE_RUNTIME_POLICIES]){const row=policies.find(r=>r.table===policy.table&&r.name===policy.name),expected=(policyDeparse as Record<string,string|string[]>)[policy.name]
  if(!row||!expected||!(Array.isArray(expected)?expected:[expected]).some(value=>normalized(row.using)===normalized(value))||row.check!==null||row.command!=='r'||row.permissive!==PRIVATE_GOVERNANCE_READER_POLICIES.some(p=>p.name===policy.name)
   ||JSON.stringify(row.roles)!==JSON.stringify(['role'in policy?policy.role:PRIVATE_GOVERNANCE_READER_POLICIES.some(p=>p.name===policy.name)?PRIVATE_GOVERNANCE_READER:'union_eyes_runtime']))return ['Private governance exact policy differs']
 }
 for(const name of PRIVATE_GOVERNANCE_SCOPE){const table=name.slice(7),row=tables.find(r=>r.name===table)
  if(!row||row.owner!=='ue_v2_owner'||row.relkind!=='r'||row.relrowsecurity!==true||row.relforcerowsecurity!==true||row.reader_table_select!==false)return ['Private governance table/reader authority differs']
  if(table in PRIVATE_GOVERNANCE_READER_COLUMNS){const columns=PRIVATE_GOVERNANCE_READER_COLUMNS[table as keyof typeof PRIVATE_GOVERNANCE_READER_COLUMNS];if(!Array.isArray(row.reader_columns)||columns.some(c=>!(row.reader_columns as string[]).includes(c)))return ['Private governance exact reader columns absent']}
 }
 const reader=readers[0];return reader.name===PRIVATE_GOVERNANCE_READER&&reader.closed===true&&reader.closed_edges===true&&reader.usage===true&&reader.create===false&&reader.grant_option===false?[]:['Private governance reader is not closed']
}
export async function assertPrivateGovernanceIn(exec: SqlExecutor,key:string) {
 if(!isPrivateGovernanceKey(key))return
 if(privateGovernanceAuthorityViolations((await exec.query(PRIVATE_GOVERNANCE_CATALOG_QUERY)).rows).length)throw Error('PRIVATE_GOVERNANCE_EXACT_STORAGE_REQUIRED')
}
export async function privateGovernanceCurrentIn(exec: SqlExecutor,org:string,key:string,candidate:{id:string;contentSha256:string}|null,operation:'current'|'approve'|'append_visible_history') {
 if(!isPrivateGovernanceKey(key))return true
 await assertPrivateGovernanceIn(exec,key)
 return (await exec.query<{allowed:boolean}>('SELECT public.ue_private_governance_current($1,$2,$3,$4,$5) AS allowed',[org,key,candidate?.id??null,candidate?.contentSha256??null,operation])).rows[0]?.allowed===true
}
