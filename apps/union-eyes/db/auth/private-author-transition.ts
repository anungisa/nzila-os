/** Fixed-purpose, session-bound private metadata handover. No mutation, content export or kernel authority is granted by this reader. */
import { privateKeySql } from './private-governance-authority'
import { INSTRUMENT_APPROVAL_AUTHORITY_CATALOG_QUERY, INSTRUMENT_APPROVAL_BODY } from './instrument-approval-authority'
import { compileGuardFunction, type PhysicalGuardContract } from './physical-guard-catalog'
export const PRIVATE_AUTHOR_READER='nzila_auth_org_authority_reader'
const scopes=['org','namespace','plan','request'] as const
const restore=scopes.map(k=>`PERFORM set_config('ue.private_author_${k}',coalesce(old_${k},''),true);`).join('\n')
// Reuse canonical quorum locks, finite decisions, capacities, conflicts and live authority checks.
// The only changed admission gate requires an already adopted transition instead of pending adoption.
const adoptedPlanQuorum=INSTRUMENT_APPROVAL_BODY.replace('#variable_conflict use_variable','')
 .replace('DECLARE actor text', 'DECLARE target_version uuid:=plan_row.id; authority_line text:=NULL; actor text')
 .replace('OR instrument_row.approved_at IS NOT NULL', 'OR instrument_row.approved_at IS NULL')
 .replace('RETURN allowed;', 'quorum_current:=allowed;')
export const PRIVATE_AUTHOR_BODY=`
#variable_conflict use_variable
DECLARE actor text:=nullif(current_setting('app.current_user_id',true),''); plan_row record; predecessor record; q record; receipt record;
 current_author text; current_version integer; current_id uuid; current_digest text; quorum_current boolean:=false; consumed boolean:=false; answer boolean:=false;
 ${scopes.map(k=>`old_${k} text:=current_setting('ue.private_author_${k}',true);`).join('\n')}
BEGIN
 <<decision>> BEGIN
 IF row_org IS NULL OR namespace IS NULL OR candidate IS NULL OR digest IS NULL OR digest!~'^[0-9a-f]{64}$'
  OR operation IS NULL OR operation NOT IN('propose','accept','append','read') OR actor IS NULL
  OR coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user)<>'union_eyes_runtime'
  OR user_management.auth_business_org_authorized(row_org,NULL::text[]) IS NOT TRUE
  OR namespace LIKE 'private-author-%' OR ${privateKeySql('namespace')} IS NOT TRUE THEN EXIT decision; END IF;
 PERFORM set_config('ue.private_author_org',row_org::text,true);PERFORM set_config('ue.private_author_namespace',namespace,true);
 PERFORM set_config('ue.private_author_plan','private-author-transition.'||encode(sha256(convert_to(namespace,'UTF8')),'hex'),true);
 IF(SELECT count(*) FROM public.ue_governance_instrument_versions WHERE organization_id=row_org AND instrument_key=namespace)>1024 THEN EXIT decision; END IF;
 SELECT authored_by,version,id,content_sha256 INTO current_author,current_version,current_id,current_digest FROM public.ue_governance_instrument_versions
  WHERE organization_id=row_org AND instrument_kind='policy' AND instrument_key=namespace ORDER BY version DESC LIMIT 1;
 IF NOT FOUND THEN EXIT decision; END IF;
 IF operation='propose' THEN
  SELECT id INTO predecessor FROM public.ue_governance_instrument_versions WHERE organization_id=row_org AND instrument_kind='policy'
   AND instrument_key=namespace AND id=candidate AND content_sha256=digest AND version=current_version AND authored_by=actor AND approved_at IS NOT NULL;
  answer:=FOUND;EXIT decision;
 END IF;
 SELECT id,content,content_sha256,authored_by,approved_by,approved_at,approval_request_id INTO plan_row FROM public.ue_governance_instrument_versions
  WHERE organization_id=row_org AND instrument_kind='policy' AND instrument_key=current_setting('ue.private_author_plan') AND approved_at IS NOT NULL AND content->>'newAuthorId'=actor
  ORDER BY version DESC LIMIT 1;
 IF NOT FOUND OR plan_row.approved_by IS NULL OR plan_row.approved_by=plan_row.authored_by OR NOT isfinite(plan_row.approved_at) OR plan_row.approved_at>clock_timestamp()
  OR jsonb_typeof(plan_row.content) IS DISTINCT FROM 'object'
  OR plan_row.content->>'schema' IS DISTINCT FROM 'ue.private-author-transition.v1' OR plan_row.content->>'organizationId' IS DISTINCT FROM row_org::text
  OR plan_row.content->>'instrumentKey' IS DISTINCT FROM namespace OR plan_row.content->>'newAuthorId' IS DISTINCT FROM actor
  OR plan_row.content->>'disclosure' IS DISTINCT FROM 'exact_predecessor_and_declared_history'
  OR(plan_row.content-ARRAY['schema','organizationId','instrumentKey','newAuthorId','predecessor','historicalReferences','purpose','disclosure','notBefore','expiresAt'])<>'{}'::jsonb
  OR jsonb_typeof(plan_row.content->'predecessor') IS DISTINCT FROM 'object' OR jsonb_typeof(plan_row.content->'historicalReferences') IS DISTINCT FROM 'array'
  OR length(btrim(coalesce(plan_row.content->>'purpose','')))<10 OR NOT(isfinite((plan_row.content->>'notBefore')::timestamptz) AND isfinite((plan_row.content->>'expiresAt')::timestamptz)) IS TRUE
  OR jsonb_array_length(plan_row.content->'historicalReferences')>16 OR plan_row.authored_by=actor OR plan_row.approved_by=actor THEN EXIT decision; END IF;
 SELECT id,version,content_sha256,authored_by INTO predecessor FROM public.ue_governance_instrument_versions WHERE organization_id=row_org
  AND instrument_kind='policy' AND instrument_key=namespace AND id=(plan_row.content->'predecessor'->>'versionId')::uuid
  AND version=(plan_row.content->'predecessor'->>'version')::integer AND content_sha256=plan_row.content->'predecessor'->>'contentSha256'
  AND authored_by=plan_row.authored_by AND approved_at IS NOT NULL;
 IF NOT FOUND OR EXISTS(SELECT FROM jsonb_array_elements(plan_row.content->'historicalReferences') r WHERE NOT EXISTS(
   SELECT FROM public.ue_governance_instrument_versions v WHERE v.organization_id=row_org AND v.instrument_kind='policy' AND v.instrument_key=namespace
    AND v.id::text=r->>'versionId' AND v.content_sha256=r->>'contentSha256' AND v.approved_at IS NOT NULL)) THEN EXIT decision; END IF;
 consumed:=current_version>predecessor.version AND current_author=actor;
 PERFORM set_config('ue.private_author_request',plan_row.approval_request_id::text,true);
 SELECT id,named_approver_ids INTO q FROM public.ue_authority_approval_requests WHERE organization_id=row_org AND id=plan_row.approval_request_id
  AND subject_type='instrument_version' AND subject_id=plan_row.id AND status='satisfied' AND risk_class='critical' AND required_approvals=2
  AND proposed_by=plan_row.authored_by AND subject_author_id=plan_row.authored_by;
 IF NOT FOUND OR actor=ANY(q.named_approver_ids) OR plan_row.authored_by=ANY(q.named_approver_ids)
  OR(SELECT count(DISTINCT d.authority_line_user_id) FROM public.ue_authority_approval_decisions d WHERE d.organization_id=row_org
    AND d.approval_request_id=q.id AND d.decision='approved' AND d.delegation_id IS NULL AND d.approver_user_id=d.authority_line_user_id
    AND d.approver_user_id=ANY(q.named_approver_ids) AND d.approver_user_id NOT IN(actor,plan_row.authored_by))<2 THEN EXIT decision; END IF;
 IF NOT consumed THEN
  IF plan_row.id IS DISTINCT FROM(SELECT id FROM public.ue_governance_instrument_versions latest_plan WHERE organization_id=row_org AND instrument_key=current_setting('ue.private_author_plan') AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1) THEN EXIT decision;END IF;
  IF current_version<>predecessor.version OR(plan_row.content->>'notBefore')::timestamptz>clock_timestamp()
   OR(plan_row.content->>'expiresAt')::timestamptz<=clock_timestamp() OR(plan_row.content->>'expiresAt')::timestamptz<=(plan_row.content->>'notBefore')::timestamptz
   OR(plan_row.content->>'expiresAt')::timestamptz>(plan_row.content->>'notBefore')::timestamptz+interval '24 hours' THEN EXIT decision; END IF;
${adoptedPlanQuorum}
  IF quorum_current IS NOT TRUE THEN EXIT decision; END IF;
 END IF;
 IF operation='accept' THEN answer:=candidate=plan_row.id AND digest=plan_row.content_sha256;EXIT decision;END IF;
 PERFORM set_config('ue.private_author_plan','private-author-acceptance.'||plan_row.id::text,true);
 SELECT id,content,authored_by,approved_at,approval_request_id INTO receipt FROM public.ue_governance_instrument_versions
  WHERE organization_id=row_org AND instrument_kind='policy' AND instrument_key=current_setting('ue.private_author_plan');
 IF NOT FOUND OR receipt.authored_by<>actor OR receipt.approved_at IS NOT NULL OR receipt.approval_request_id IS NOT NULL
  OR receipt.content->>'schema' IS DISTINCT FROM 'ue.private-author-acceptance.v1' OR receipt.content->>'organizationId' IS DISTINCT FROM row_org::text
  OR receipt.content->>'instrumentKey' IS DISTINCT FROM namespace OR receipt.content->>'transitionVersionId' IS DISTINCT FROM plan_row.id::text
  OR receipt.content->>'transitionContentSha256' IS DISTINCT FROM plan_row.content_sha256 OR receipt.content->>'newAuthorId' IS DISTINCT FROM actor
  OR receipt.content->'grantsAuthority' IS DISTINCT FROM 'false'::jsonb
  OR jsonb_typeof(receipt.content) IS DISTINCT FROM 'object' OR NOT isfinite((receipt.content->>'acceptedAt')::timestamptz) IS TRUE
  OR(receipt.content->>'acceptedAt')::timestamptz<plan_row.approved_at OR(receipt.content->>'acceptedAt')::timestamptz<(plan_row.content->>'notBefore')::timestamptz
  OR(receipt.content->>'acceptedAt')::timestamptz>=(plan_row.content->>'expiresAt')::timestamptz THEN EXIT decision; END IF;
 IF operation='append' THEN answer:=(candidate=predecessor.id AND digest=predecessor.content_sha256 AND NOT consumed) OR(consumed AND candidate=current_id AND digest=current_digest);
 ELSE answer:=(candidate=predecessor.id AND digest=predecessor.content_sha256) OR EXISTS(
   SELECT FROM jsonb_array_elements(plan_row.content->'historicalReferences') r WHERE r->>'versionId'=candidate::text AND r->>'contentSha256'=digest);END IF;
 END decision;
 ${restore} RETURN coalesce(answer,false);
EXCEPTION WHEN OTHERS THEN ${restore} RAISE;
END;`
export const PRIVATE_AUTHOR_FUNCTION={name:'ue_private_author_transition_allowed',args:'row_org uuid, namespace text, candidate uuid, digest text, operation text',types:'uuid,text,uuid,text,text',names:['row_org','namespace','candidate','digest','operation'],body:PRIVATE_AUTHOR_BODY}
const columns:Record<string,string[]>={
 ue_governance_instrument_versions:['id','organization_id','instrument_kind','instrument_key','version','content','content_sha256','authored_by','approved_by','approved_at','approval_request_id'],
 ue_authority_approval_requests:['id','organization_id','subject_type','subject_id','status','risk_class','required_approvals','named_approver_ids','proposed_by','subject_author_id'],
 ue_authority_approval_decisions:['organization_id','approval_request_id','decision','delegation_id','approver_user_id','authority_line_user_id'],
 ue_authority_recusals:['organization_id','resource_type','resource_id','principal_user_id','declared_at','lifted_at','lifted_by'],
}
export const PRIVATE_AUTHOR_SCOPE=Object.keys(columns).map(t=>'public.'+t)
export function compilePrivateAuthorTransitionSql():string{
 const fn=PRIVATE_AUTHOR_FUNCTION,owner=PRIVATE_AUTHOR_READER
 const sql=[`DO $handoff$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='${owner}' AND NOT(rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication))
  OR has_schema_privilege('${owner}','public','CREATE') THEN RAISE EXCEPTION 'PRIVATE_AUTHOR_CLOSED_READER_REQUIRED';END IF;END $handoff$;`]
 for(const [table,cols] of Object.entries(columns))sql.push(`GRANT SELECT(${cols.join(',')}) ON public.${table} TO ${owner};`,
  `CREATE POLICY ue_private_author_reader ON public.${table} FOR SELECT TO ${owner} USING(organization_id::text=nullif(current_setting('ue.private_author_org',true),'') AND ${table==='ue_governance_instrument_versions'?"(instrument_key=nullif(current_setting('ue.private_author_namespace',true),'') OR instrument_key=nullif(current_setting('ue.private_author_plan',true),''))":table==='ue_authority_approval_requests'?"id::text=nullif(current_setting('ue.private_author_request',true),'')":table==='ue_authority_approval_decisions'?"approval_request_id::text=nullif(current_setting('ue.private_author_request',true),'')":"resource_type='approval_request' AND resource_id::text=nullif(current_setting('ue.private_author_request',true),'')"});`)
 sql.push(`GRANT CREATE ON SCHEMA public TO ${owner};`,`CREATE FUNCTION public.${fn.name}(${fn.args}) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $author$${fn.body}$author$;`,
  `ALTER FUNCTION public.${fn.name}(${fn.types}) OWNER TO ${owner};`,`REVOKE ALL ON FUNCTION public.${fn.name}(${fn.types}) FROM PUBLIC,union_eyes_system,union_eyes_runtime;`,`GRANT EXECUTE ON FUNCTION public.${fn.name}(${fn.types}) TO union_eyes_runtime,ue_v2_owner;`,`REVOKE CREATE ON SCHEMA public FROM ${owner};`)
 return sql.join('\n')
}
export const PRIVATE_AUTHOR_CATALOG_QUERY=INSTRUMENT_APPROVAL_AUTHORITY_CATALOG_QUERY.replace("p.proname='ue_instrument_approval_current'","p.proname='ue_private_author_transition_allowed'")
export function privateAuthorTransitionViolations(rows:Record<string,unknown>[]):string[]{
 const r=rows[0],f=PRIVATE_AUTHOR_FUNCTION
 return rows.length===1&&r.name===f.name&&r.body===f.body&&r.args===f.args.split(',').map(v=>v.trim()).join(', ')&&r.owner===PRIVATE_AUTHOR_READER&&r.returns==='boolean'&&r.prosecdef===true&&r.provolatile==='v'&&r.proleakproof===false&&r.proisstrict===false&&r.proretset===false&&r.proparallel==='u'&&r.prokind==='f'&&r.language==='plpgsql'&&Number(r.procost)===100&&Number(r.prorows)===0&&r.provariadic==='0'&&r.prosupport==='-'&&r.proargmodes===null&&r.reader_public_grant_option===false&&r.pronargdefaults===0&&r.defaults===null&&r.owner_closed===true&&r.reader_public_create===false&&r.reader_public_usage===true&&r.no_grant_options===true&&JSON.stringify(r.proconfig)===JSON.stringify(['search_path=pg_catalog'])&&JSON.stringify(r.proargnames)===JSON.stringify(f.names)&&JSON.stringify(r.callers)===JSON.stringify([PRIVATE_AUTHOR_READER,'ue_v2_owner','union_eyes_runtime'].sort())?[]:['Private author transition differs from exact bounded source']
}
export const PRIVATE_AUTHOR_GUARD:PhysicalGuardContract={source:'apps/union-eyes/db/auth/private-author-transition.ts',references:[],tables:['ue_governance_instrument_versions'],constraints:[],functions:[{name:'ue_private_author_transition_guard',args:'',returns:'trigger',language:'plpgsql',volatility:'v',path:'pg_catalog',callable:false,body:`
BEGIN
 IF NEW.instrument_key LIKE 'nar-signing-identity.%' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('ue_nar_signing_org:'||NEW.organization_id::text,0));
 END IF;
 IF TG_OP='INSERT' AND(NEW.instrument_key LIKE 'private-author-transition.%' OR NEW.instrument_key LIKE 'private-author-acceptance.%') THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('ue_instrument:'||NEW.organization_id::text||':policy:'||lock_name,0))
   FROM unnest(ARRAY[NEW.content->>'instrumentKey','private-author-transition.'||encode(sha256(convert_to(NEW.content->>'instrumentKey','UTF8')),'hex')]) lock_name ORDER BY lock_name;
 ELSIF ${privateKeySql('NEW.instrument_key')} THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('ue_instrument:'||NEW.organization_id::text||':policy:'||NEW.instrument_key,0));
 END IF;
 IF NEW.instrument_key LIKE 'private-author-acceptance.%' THEN
  IF TG_OP<>'INSERT' OR NEW.instrument_kind<>'policy' OR NEW.content->>'schema' IS DISTINCT FROM 'ue.private-author-acceptance.v1' OR NEW.content->>'organizationId' IS DISTINCT FROM NEW.organization_id::text
   OR NEW.authored_by IS DISTINCT FROM nullif(current_setting('app.current_user_id',true),'') OR NEW.approval_request_id IS NOT NULL OR NEW.approved_at IS NOT NULL
   OR NEW.content->>'newAuthorId' IS DISTINCT FROM NEW.authored_by OR NEW.version<>1
   OR NEW.instrument_key IS DISTINCT FROM 'private-author-acceptance.'||(NEW.content->>'transitionVersionId')
   OR NOT isfinite((NEW.content->>'acceptedAt')::timestamptz) IS TRUE OR NEW.content->'grantsAuthority' IS DISTINCT FROM 'false'::jsonb
   OR(NEW.content->>'acceptedAt')::timestamptz<transaction_timestamp() OR(NEW.content->>'acceptedAt')::timestamptz>clock_timestamp()
   OR public.ue_private_author_transition_allowed(NEW.organization_id,NEW.content->>'instrumentKey',(NEW.content->>'transitionVersionId')::uuid,NEW.content->>'transitionContentSha256','accept') IS NOT TRUE
   THEN RAISE EXCEPTION 'PRIVATE_AUTHOR_EXACT_NOMINEE_ACCEPTANCE_REQUIRED' USING ERRCODE='42501'; END IF;
 ELSIF NEW.instrument_key LIKE 'private-author-transition.%' AND TG_OP='INSERT' THEN
  IF NEW.instrument_kind<>'policy' OR NEW.content->>'schema' IS DISTINCT FROM 'ue.private-author-transition.v1' OR NEW.content->>'organizationId' IS DISTINCT FROM NEW.organization_id::text
   OR NEW.authored_by IS DISTINCT FROM nullif(current_setting('app.current_user_id',true),'')
   OR NEW.instrument_key IS DISTINCT FROM 'private-author-transition.'||encode(sha256(convert_to(NEW.content->>'instrumentKey','UTF8')),'hex')
   OR public.ue_private_author_transition_allowed(NEW.organization_id,NEW.content->>'instrumentKey',(NEW.content->'predecessor'->>'versionId')::uuid,NEW.content->'predecessor'->>'contentSha256','propose') IS NOT TRUE
   THEN RAISE EXCEPTION 'PRIVATE_AUTHOR_EXACT_PREDECESSOR_AUTHOR_REQUIRED' USING ERRCODE='42501';END IF;
  IF EXISTS(SELECT FROM jsonb_array_elements(NEW.content->'historicalReferences') ref
    WHERE public.ue_private_governance_visible(NEW.organization_id,'ue_governance_instrument_versions',ref->>'versionId') IS NOT TRUE) THEN
   RAISE EXCEPTION 'PRIVATE_AUTHOR_VISIBLE_HISTORY_REFERENCE_REQUIRED' USING ERRCODE='42501'; END IF;
 ELSIF TG_OP='INSERT' AND ${privateKeySql('NEW.instrument_key')} AND coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user)='union_eyes_runtime' THEN
  IF NEW.authored_by IS DISTINCT FROM nullif(current_setting('app.current_user_id',true),'') THEN
   RAISE EXCEPTION 'PRIVATE_AUTHOR_GOVERNED_APPEND_REQUIRED' USING ERRCODE='42501'; END IF;
  IF NEW.instrument_key LIKE 'exit-portability.%' THEN
   IF public.ue_exit_portability_version_guard(NEW.organization_id,split_part(NEW.instrument_key,'.',2)::uuid,NULL,NULL,'append_visible_history') IS NOT TRUE THEN
    RAISE EXCEPTION 'PRIVATE_AUTHOR_GOVERNED_APPEND_REQUIRED' USING ERRCODE='42501'; END IF;
  ELSIF public.ue_private_governance_current(NEW.organization_id,NEW.instrument_key,NULL,NULL,'append_visible_history') IS NOT TRUE THEN
   RAISE EXCEPTION 'PRIVATE_AUTHOR_GOVERNED_APPEND_REQUIRED' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NEW;
END;`}],triggers:[{table_name:'ue_governance_instrument_versions',name:'ue_private_author_transition_guard',function_name:'ue_private_author_transition_guard',tgtype:23,tgdeferrable:false,tginitdeferred:false,args_hex:'',definition:'CREATE TRIGGER ue_private_author_transition_guard BEFORE INSERT OR UPDATE ON public.ue_governance_instrument_versions FOR EACH ROW EXECUTE FUNCTION public.ue_private_author_transition_guard();'}]}
export function compilePrivateAuthorTransitionInstallationSql():string{return [compilePrivateAuthorTransitionSql(),...PRIVATE_AUTHOR_GUARD.functions.flatMap(compileGuardFunction),'ALTER FUNCTION public.ue_private_author_transition_guard() OWNER TO ue_v2_owner;',...PRIVATE_AUTHOR_GUARD.triggers.map(t=>t.definition)].join('\n')}

export async function privateAuthorTransitionAllowedIn(exec:import('../../lib/authority/store/executor').SqlExecutor,org:string,namespace:string,candidate:string,digest:string,operation:'propose'|'accept'|'append'){
 if(privateAuthorTransitionViolations((await exec.query(PRIVATE_AUTHOR_CATALOG_QUERY)).rows).length)throw Error('PRIVATE_AUTHOR_EXACT_STORAGE_REQUIRED')
 return(await exec.query<{allowed:boolean}>('SELECT public.ue_private_author_transition_allowed($1,$2,$3,$4,$5) AS allowed',[org,namespace,candidate,digest,operation])).rows[0]?.allowed===true
}
