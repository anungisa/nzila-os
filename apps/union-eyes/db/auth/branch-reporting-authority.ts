/** Fixed publication boundary. National recipients never receive cross-branch table privileges. */
import { BRANCH_REPORTING_CUSTODIAN as owner } from './branch-reporting-roles'
import { INSTRUMENT_APPROVAL_AUTHORITY_CATALOG_QUERY, instrumentApprovalAuthorityViolations, INSTRUMENT_APPROVAL_BODY, INSTRUMENT_APPROVAL_READER } from './instrument-approval-authority'
import { compileGuardFunction, type PhysicalGuardContract } from './physical-guard-catalog'
export { BRANCH_REPORTING_CUSTODIAN } from './branch-reporting-roles'
export { compileBranchReportingStorageSql } from '../rls-storage-authority/branch-reporting-snapshots'
const policyFields=['schema','organizationId','publisherUserId','recipientNationalOrganizationId','recipientUserId','purpose','metricSet','cohortOrganizationIds','publicationMonth','state','notBefore','expiresAt']
const validPolicy=(v:string,org:string)=>`jsonb_typeof(${v}.content)='object' AND NOT EXISTS(SELECT FROM jsonb_each(${v}.content) field WHERE field.key<>'cohortOrganizationIds' AND jsonb_typeof(field.value)<>'string') AND ${v}.instrument_kind='policy' AND ${v}.instrument_key='branch-reporting-policy'
 AND ${v}.content->>'schema'='ue.branch-reporting-policy.v1' AND ${v}.content->>'organizationId'=${org}::text
 AND ${v}.content->>'publisherUserId'=${v}.authored_by AND length(${v}.content->>'recipientUserId') BETWEEN 1 AND 255
 AND ${v}.content->>'purpose'='national_governance_oversight' AND ${v}.content->>'metricSet'='primary_intake_phase_counts_v1'
 AND ${v}.content->>'state'='active' AND ${v}.content->>'publicationMonth'=to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM')
 AND jsonb_typeof(${v}.content->'cohortOrganizationIds')='array' AND jsonb_array_length(${v}.content->'cohortOrganizationIds')=22
 AND(${v}.content-ARRAY[${policyFields.map(x=>`'${x}'`).join(',')}])='{}'::jsonb
 AND isfinite((${v}.content->>'notBefore')::timestamptz) AND isfinite((${v}.content->>'expiresAt')::timestamptz)
 AND(${v}.content->>'notBefore')::timestamptz<=clock_timestamp() AND(${v}.content->>'expiresAt')::timestamptz>clock_timestamp()
 AND(${v}.content->>'expiresAt')::timestamptz>(${v}.content->>'notBefore')::timestamptz
 AND(${v}.content->>'expiresAt')::timestamptz<=(${v}.content->>'notBefore')::timestamptz+interval '31 days'
 AND to_char((${v}.content->>'notBefore')::timestamptz AT TIME ZONE 'UTC','YYYY-MM')=${v}.content->>'publicationMonth'
 AND to_char(((${v}.content->>'expiresAt')::timestamptz-interval '1 microsecond') AT TIME ZONE 'UTC','YYYY-MM')=${v}.content->>'publicationMonth'
 AND ${v}.approved_at IS NOT NULL AND isfinite(${v}.approved_at) AND ${v}.approved_at<=clock_timestamp() AND ${v}.approved_by<>${v}.authored_by`
const admission=`actor IS NOT NULL AND row_org IS NOT NULL AND current_setting('transaction_isolation')='read committed'
 AND coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user)='union_eyes_runtime'
 AND user_management.auth_business_org_authorized(row_org,NULL::text[]) IS TRUE`
const sortedCohort=`SELECT array_agg(DISTINCT value::uuid ORDER BY value::uuid) FROM jsonb_array_elements_text(v.content->'cohortOrganizationIds') value`
export const BRANCH_REPORTING_PUBLISH_BODY=`
#variable_conflict use_variable
DECLARE actor text:=nullif(current_setting('app.current_user_id',true),'');v record;cohort uuid[];n integer;a integer;r integer;u integer;digest text;report_id uuid;
BEGIN
 IF(${admission}) IS NOT TRUE THEN RAISE EXCEPTION 'BRANCH_PUBLICATION_SESSION_REQUIRED' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ue_instrument:'||row_org::text||':policy:branch-reporting-policy',0));
 SELECT id,organization_id,instrument_kind,instrument_key,version,content,content_sha256,authored_by,approved_by,approved_at,approval_request_id INTO v FROM public.ue_governance_instrument_versions WHERE organization_id=row_org AND instrument_kind='policy' AND instrument_key='branch-reporting-policy' AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1;
 IF NOT FOUND OR(${validPolicy('v','row_org')}) IS NOT TRUE OR v.authored_by<>actor THEN RAISE EXCEPTION 'BRANCH_PUBLICATION_EXACT_POLICY_REQUIRED' USING ERRCODE='42501';END IF;
 cohort:=(${sortedCohort});
 IF cardinality(cohort) IS DISTINCT FROM 22 OR NOT(row_org=ANY(cohort)) OR(v.content->>'recipientNationalOrganizationId')::uuid=ANY(cohort)
  OR to_jsonb(cohort) IS DISTINCT FROM v.content->'cohortOrganizationIds'
  OR public.ue_adopted_critical_instrument_current(row_org,v.id,NULL) IS NOT TRUE THEN RAISE EXCEPTION 'BRANCH_PUBLICATION_CURRENT_CRITICAL_POLICY_REQUIRED' USING ERRCODE='42501';END IF;
 IF EXISTS(SELECT FROM public.ue_branch_reporting_snapshots WHERE organization_id=row_org) THEN RAISE EXCEPTION 'BRANCH_PUBLICATION_PRIVACY_BUDGET_EXHAUSTED' USING ERRCODE='42501';END IF;
 -- Only fixed primary-intake states; no arbitrary fields, filters, dimensions or record links.
 SELECT count(*)::integer,count(*) FILTER(WHERE status::text IN('submitted','under_review','assigned','investigation','pending_documentation'))::integer,
  count(*) FILTER(WHERE status::text IN('resolved','closed','rejected','denied'))::integer,
  count(*) FILTER(WHERE status::text NOT IN('submitted','under_review','assigned','investigation','pending_documentation','resolved','closed','rejected','denied') OR status IS NULL)::integer,
  encode(sha256(convert_to(coalesce(string_agg(claim_id::text||':'||status::text,',' ORDER BY claim_id),''),'UTF8')),'hex')
 INTO n,a,r,u,digest FROM(SELECT claim_id,status FROM public.claims WHERE organization_id=row_org ORDER BY claim_id LIMIT 500001) bounded_source;
 IF n<20 OR n>500000 OR u<>0 OR(a BETWEEN 1 AND 19) OR(r BETWEEN 1 AND 19) THEN RAISE EXCEPTION 'BRANCH_PUBLICATION_UNSAFE_CELLS' USING ERRCODE='42501';END IF;
 IF(v.content->>'expiresAt')::timestamptz<=clock_timestamp() OR user_management.auth_business_org_authorized(row_org,NULL::text[]) IS NOT TRUE THEN RAISE EXCEPTION 'BRANCH_PUBLICATION_EXPIRED_POLICY' USING ERRCODE='42501';END IF;
 INSERT INTO public.ue_branch_reporting_snapshots(organization_id,policy_version_id,policy_content_sha256,publisher_user_id,publication_month,active_count,resolved_count,source_sha256)
 VALUES(row_org,v.id,v.content_sha256,actor,v.content->>'publicationMonth',a,r,digest) RETURNING id INTO report_id;
 RETURN jsonb_build_object('publicationId',report_id,'publicationMonth',v.content->>'publicationMonth','metricSet','primary_intake_phase_counts_v1','immutable',true);
END;`
export const BRANCH_REPORTING_READ_BODY=`
#variable_conflict use_variable
DECLARE actor text:=nullif(current_setting('app.current_user_id',true),'');branch uuid;v record;s record;cohort uuid[];a bigint:=0;r bigint:=0;ak integer:=0;rk integer:=0;earliest_expiry timestamptz:='infinity';
BEGIN
 IF(${admission}) IS NOT TRUE OR cardinality(branch_orgs) IS DISTINCT FROM 22 OR array_position(branch_orgs,NULL) IS NOT NULL
  OR row_org=ANY(branch_orgs) OR branch_orgs IS DISTINCT FROM ARRAY(SELECT DISTINCT x FROM unnest(branch_orgs) x ORDER BY x)
 THEN RAISE EXCEPTION 'NATIONAL_PUBLICATION_UNAVAILABLE' USING ERRCODE='42501';END IF;
 -- Match append/adopt's key-before-principal ordering. No branch actor/session is impersonated.
 PERFORM pg_advisory_xact_lock(hashtextextended('ue_instrument:'||x::text||':policy:branch-reporting-policy',0)) FROM unnest(branch_orgs) x ORDER BY x;
 PERFORM pg_advisory_xact_lock(hashtextextended('ue.case-mail.principal:'||actor,0));
 FOREACH branch IN ARRAY branch_orgs LOOP
  SELECT id,organization_id,instrument_kind,instrument_key,version,content,content_sha256,authored_by,approved_by,approved_at,approval_request_id INTO v FROM public.ue_governance_instrument_versions WHERE organization_id=branch AND instrument_kind='policy' AND instrument_key='branch-reporting-policy' AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1;
  IF NOT FOUND OR(${validPolicy('v','branch')}) IS NOT TRUE OR v.content->>'recipientNationalOrganizationId'<>row_org::text OR v.content->>'recipientUserId'<>actor
   OR NOT EXISTS(SELECT FROM public.ue_authority_approval_requests q WHERE q.organization_id=branch AND q.id=v.approval_request_id
    AND q.subject_type='instrument_version' AND q.subject_id=v.id AND q.proposed_by=v.authored_by AND q.subject_author_id=v.authored_by
    AND q.status='satisfied' AND q.risk_class='critical' AND q.required_approvals>=2 AND cardinality(q.named_approver_ids)>=2
    AND NOT(v.authored_by=ANY(q.named_approver_ids)) AND NOT(actor=ANY(q.named_approver_ids)))
  THEN RAISE EXCEPTION 'NATIONAL_PUBLICATION_UNAVAILABLE' USING ERRCODE='42501';END IF;
  cohort:=(${sortedCohort});
  IF cohort IS DISTINCT FROM branch_orgs OR to_jsonb(cohort) IS DISTINCT FROM v.content->'cohortOrganizationIds' THEN RAISE EXCEPTION 'NATIONAL_PUBLICATION_UNAVAILABLE' USING ERRCODE='42501';END IF;
  SELECT * INTO s FROM public.ue_branch_reporting_snapshots WHERE organization_id=branch;
  IF NOT FOUND OR s.policy_version_id<>v.id OR s.policy_content_sha256<>v.content_sha256 OR s.publisher_user_id<>v.authored_by
   OR s.publication_month<>v.content->>'publicationMonth' OR s.published_at<v.approved_at OR s.published_at>clock_timestamp()
   OR NOT isfinite(s.published_at) OR s.active_count<0 OR s.resolved_count<0 OR(s.active_count BETWEEN 1 AND 19) OR(s.resolved_count BETWEEN 1 AND 19)
  THEN RAISE EXCEPTION 'NATIONAL_PUBLICATION_UNAVAILABLE' USING ERRCODE='42501';END IF;
  earliest_expiry:=least(earliest_expiry,(v.content->>'expiresAt')::timestamptz);a:=a+s.active_count;r:=r+s.resolved_count;IF s.active_count>0 THEN ak:=ak+1;END IF;IF s.resolved_count>0 THEN rk:=rk+1;END IF;
 END LOOP;
 IF ak<5 OR rk<5 OR earliest_expiry<=clock_timestamp() OR user_management.auth_business_org_authorized(row_org,NULL::text[]) IS NOT TRUE THEN RAISE EXCEPTION 'NATIONAL_PUBLICATION_UNAVAILABLE' USING ERRCODE='42501';END IF;
 RETURN jsonb_build_object('schema','ue.national-branch-report.v1','branchCount',22,'publicationMonth',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM'),
 'purpose','national_governance_oversight','metricSet','primary_intake_phase_counts_v1',
 'active',jsonb_build_object('lower',(a/20)*20,'upper',(a/20)*20+19),'resolved',jsonb_build_object('lower',(r/20)*20,'upper',(r/20)*20+19),
 'snapshot',true,'minimumNonzeroBranchCell',20,'contributorFloor',5,'releaseBudget','one_lifetime_publication_per_branch');
END;`
export const BRANCH_REPORTING_FUNCTIONS=[
 {name:'ue_publish_branch_report',args:'row_org uuid',types:'uuid',names:['row_org'],body:BRANCH_REPORTING_PUBLISH_BODY},
 {name:'ue_read_national_branch_report',args:'row_org uuid, branch_orgs uuid[]',types:'uuid,uuid[]',names:['row_org','branch_orgs'],body:BRANCH_REPORTING_READ_BODY},
] as const
export const BRANCH_REPORTING_SCOPE=['public.ue_branch_reporting_snapshots','public.ue_governance_instrument_versions','public.ue_authority_approval_requests','public.claims','public.audit_logs'] as const
export function compileBranchReportingAuthoritySql():string{
 const out=[`DO $role$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='${owner}' AND NOT(rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication)) OR has_schema_privilege('${owner}','public','CREATE') THEN RAISE EXCEPTION 'BRANCH_REPORTING_CLOSED_ROLE_REQUIRED';END IF;END $role$;`,
 `GRANT USAGE ON SCHEMA public TO ${owner};
 GRANT USAGE ON SCHEMA user_management TO ${owner};

 GRANT SELECT ON public.ue_branch_reporting_snapshots TO ${owner};
 GRANT INSERT(organization_id,policy_version_id,policy_content_sha256,publisher_user_id,publication_month,active_count,resolved_count,source_sha256) ON public.ue_branch_reporting_snapshots TO ${owner};
 CREATE POLICY ue_branch_publication_custodian ON public.ue_branch_reporting_snapshots TO ${owner} USING(true) WITH CHECK(organization_id::text=nullif(current_setting('app.current_org_id',true),''));
 GRANT SELECT(id,organization_id,instrument_kind,instrument_key,version,content,content_sha256,authored_by,approved_by,approved_at,approval_request_id) ON public.ue_governance_instrument_versions TO ${owner};
 CREATE POLICY ue_branch_publication_policy_reader ON public.ue_governance_instrument_versions FOR SELECT TO ${owner} USING(instrument_kind='policy' AND instrument_key='branch-reporting-policy');
 GRANT SELECT(id,organization_id,subject_type,subject_id,proposed_by,subject_author_id,status,risk_class,required_approvals,named_approver_ids) ON public.ue_authority_approval_requests TO ${owner};
 CREATE POLICY ue_branch_publication_approval_reader ON public.ue_authority_approval_requests FOR SELECT TO ${owner} USING(subject_type='instrument_version' AND EXISTS(SELECT FROM public.ue_governance_instrument_versions v WHERE v.organization_id=ue_authority_approval_requests.organization_id AND v.id=ue_authority_approval_requests.subject_id AND v.instrument_key='branch-reporting-policy'));
 GRANT SELECT(organization_id,claim_id,status) ON public.claims TO ${owner};
 CREATE POLICY ue_branch_publication_source_reader ON public.claims FOR SELECT TO ${owner} USING(organization_id::text=nullif(current_setting('app.current_org_id',true),'') AND user_management.auth_business_org_authorized(organization_id,NULL::text[]));
 GRANT SELECT(organization_id,action,resource_type,resource_id,user_id,xmin) ON public.audit_logs TO ${owner};
 CREATE POLICY ue_branch_publication_audit_reader ON public.audit_logs FOR SELECT TO ${owner} USING(organization_id::text=nullif(current_setting('app.current_org_id',true),'') AND resource_type='ue_branch_reporting_snapshots' AND action='governance.branch_report.publish');
 GRANT CREATE ON SCHEMA public TO ${owner};`]
 for(const f of BRANCH_REPORTING_FUNCTIONS)out.push(`CREATE FUNCTION public.${f.name}(${f.args}) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $report$${f.body}$report$;
 ALTER FUNCTION public.${f.name}(${f.types}) OWNER TO ${owner};REVOKE ALL ON FUNCTION public.${f.name}(${f.types}) FROM PUBLIC,union_eyes_runtime,union_eyes_system;GRANT EXECUTE ON FUNCTION public.${f.name}(${f.types}) TO union_eyes_runtime,ue_v2_owner;`)
 out.push(`REVOKE CREATE ON SCHEMA public FROM ${owner};`)
 return out.join('\n')
}
const functionCatalogue=INSTRUMENT_APPROVAL_AUTHORITY_CATALOG_QUERY.replace("p.proname='ue_instrument_approval_current'","p.proname IN('ue_publish_branch_report','ue_read_national_branch_report')")
const tableGrants:Record<string,{table?:string[];select?:string[];insert?:string[]}>= {
 ue_branch_reporting_snapshots:{table:['SELECT'],insert:['organization_id','policy_version_id','policy_content_sha256','publisher_user_id','publication_month','active_count','resolved_count','source_sha256']},
 ue_governance_instrument_versions:{select:['id','organization_id','instrument_kind','instrument_key','version','content','content_sha256','authored_by','approved_by','approved_at','approval_request_id']},
 ue_authority_approval_requests:{select:['id','organization_id','subject_type','subject_id','proposed_by','subject_author_id','status','risk_class','required_approvals','named_approver_ids']},
 claims:{select:['organization_id','claim_id','status']},audit_logs:{select:['organization_id','action','resource_type','resource_id','user_id','xmin']},
}
const expectedGrants=Object.entries(tableGrants).flatMap(([table,g])=>[...(g.table??[]).map(privilege=>[table,'',privilege,false]),...(g.select??[]).map(column=>[table,column,'SELECT',false]),...(g.insert??[]).map(column=>[table,column,'INSERT',false])]).map(x=>JSON.stringify(x)).sort()
export const BRANCH_REPORTING_CATALOG_QUERY=`SELECT f.*,
 (SELECT coalesce(jsonb_agg(jsonb_build_array(t.relname,grants.column_name,grants.privilege_type,grants.is_grantable) ORDER BY t.relname,grants.column_name,grants.privilege_type),'[]'::jsonb) FROM pg_class t JOIN pg_namespace ns ON ns.oid=t.relnamespace CROSS JOIN LATERAL(
   SELECT ''::text column_name,a.privilege_type,a.is_grantable FROM aclexplode(coalesce(t.relacl,acldefault('r',t.relowner))) a WHERE a.grantee=(SELECT oid FROM pg_roles WHERE rolname='${owner}')
   UNION ALL SELECT at.attname,a.privilege_type,a.is_grantable FROM pg_attribute at CROSS JOIN LATERAL aclexplode(at.attacl) a WHERE at.attrelid=t.oid AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='${owner}')
 ) grants WHERE ns.nspname IN('public','user_management') AND t.relkind IN('r','p','v','m','f')) AS custodian_grants,
 (SELECT jsonb_build_object('owner',pg_get_userbyid(t.relowner),'rls',t.relrowsecurity,'forced',t.relforcerowsecurity,
 'runtime',has_table_privilege('union_eyes_runtime',t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege('union_eyes_runtime',t.oid,'SELECT,INSERT,UPDATE,REFERENCES'),
 'system',has_table_privilege('union_eyes_system',t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege('union_eyes_system',t.oid,'SELECT,INSERT,UPDATE,REFERENCES')) FROM pg_class t JOIN pg_namespace ns ON ns.oid=t.relnamespace WHERE ns.nspname='public' AND t.relname='ue_branch_reporting_snapshots') AS storage
 FROM (${functionCatalogue}) f`
export function branchReportingAuthorityViolations(rows:Record<string,unknown>[]):string[]{
 if(rows.length!==BRANCH_REPORTING_FUNCTIONS.length)return ['Complete branch publication closed helper catalogue required']
 for(const row of rows){
  if(!Array.isArray(row.custodian_grants)||JSON.stringify(row.custodian_grants.map(x=>JSON.stringify(x)).sort())!==JSON.stringify(expectedGrants))return ['Exact branch publication closed column/table grants differ']
  if(JSON.stringify(row.storage)!==JSON.stringify({rls:true,owner:'ue_v2_owner',forced:true,system:false,runtime:false})){
   const x=row.storage as Record<string,unknown>|null
   if(!x||x.owner!=='ue_v2_owner'||x.rls!==true||x.forced!==true||x.runtime!==false||x.system!==false||Object.keys(x).length!==5)return ['Exact branch publication forced tenant storage required']
  }
 }
 return BRANCH_REPORTING_FUNCTIONS.flatMap(f=>{
  const row=rows.find(r=>r.name===f.name)
  if(!row||row.body!==f.body||row.owner!==owner||row.args!==f.args||row.returns!=='jsonb'||JSON.stringify(row.proargnames)!==JSON.stringify(f.names)||JSON.stringify(row.callers)!==JSON.stringify([owner,'ue_v2_owner','union_eyes_runtime'].sort()))return ['Exact branch publication helper differs: '+f.name]
  return instrumentApprovalAuthorityViolations([{...row,name:'ue_instrument_approval_current',body:INSTRUMENT_APPROVAL_BODY,owner:INSTRUMENT_APPROVAL_READER,args:'row_org uuid, target_version uuid, authority_line text',returns:'boolean',proargnames:['row_org','target_version','authority_line'],callers:[INSTRUMENT_APPROVAL_READER,'ue_v2_owner','union_eyes_runtime'].sort()}])
 })
}
export const BRANCH_REPORTING_GUARD:PhysicalGuardContract={
 source:'apps/union-eyes/db/auth/branch-reporting-authority.ts',references:[],tables:['ue_branch_reporting_snapshots','ue_governance_instrument_versions'],constraints:[],functions:[
 {name:'ue_branch_publication_policy_guard',args:'',returns:'trigger',language:'plpgsql',volatility:'v',path:'pg_catalog',callable:false,body:`
 BEGIN
 IF NEW.instrument_key<>'branch-reporting-policy' OR OLD.approved_at IS NOT NULL OR NEW.approved_at IS NULL THEN RETURN NEW;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ue_instrument:'||NEW.organization_id::text||':policy:branch-reporting-policy',0));
 IF NEW.instrument_kind<>'policy' OR NEW.content->>'schema' IS DISTINCT FROM 'ue.branch-reporting-policy.v1' OR NEW.content->>'organizationId' IS DISTINCT FROM NEW.organization_id::text
  OR NEW.content->>'publisherUserId' IS DISTINCT FROM NEW.authored_by OR NEW.approved_by IS NOT DISTINCT FROM NEW.content->>'recipientUserId'
  OR NOT EXISTS(SELECT FROM public.ue_authority_approval_requests q WHERE q.organization_id=OLD.organization_id AND q.id=OLD.approval_request_id
   AND q.subject_type='instrument_version' AND q.subject_id=OLD.id AND q.proposed_by=OLD.authored_by AND q.subject_author_id=OLD.authored_by
   AND q.status='satisfied' AND q.risk_class='critical' AND q.required_approvals>=2
   AND(SELECT count(DISTINCT x) FROM unnest(q.named_approver_ids) x)>=2 AND NOT(OLD.authored_by=ANY(q.named_approver_ids)) AND NOT(NEW.content->>'recipientUserId'=ANY(q.named_approver_ids)))
 THEN RAISE EXCEPTION 'BRANCH_PUBLICATION_CRITICAL_POLICY_REQUIRED' USING ERRCODE='42501';END IF;
 RETURN NEW;END;`},
 {name:'ue_branch_publication_immutable',args:'',returns:'trigger',language:'plpgsql',volatility:'v',path:'pg_catalog',callable:false,body:`BEGIN RAISE EXCEPTION 'BRANCH_PUBLICATION_IMMUTABLE' USING ERRCODE='42501';END;`},
 {name:'ue_branch_publication_audit_required',args:'',returns:'trigger',language:'plpgsql',volatility:'v',path:'pg_catalog',callable:false,body:`BEGIN
 IF NOT EXISTS(SELECT FROM public.audit_logs a WHERE a.organization_id=NEW.organization_id AND a.action='governance.branch_report.publish' AND a.resource_type='ue_branch_reporting_snapshots'
  AND a.resource_id=NEW.id::text AND a.user_id=NEW.publisher_user_id AND a.xmin::text=(pg_current_xact_id()::text::numeric%4294967296)::text)
 THEN RAISE EXCEPTION 'BRANCH_PUBLICATION_ATOMIC_AUDIT_REQUIRED' USING ERRCODE='42501';END IF;RETURN NULL;END;`},
 ],triggers:[
 {table_name:'ue_governance_instrument_versions',name:'ue_branch_publication_policy_guard',function_name:'ue_branch_publication_policy_guard',tgtype:19,tgdeferrable:false,tginitdeferred:false,args_hex:'',definition:'CREATE TRIGGER ue_branch_publication_policy_guard BEFORE UPDATE ON public.ue_governance_instrument_versions FOR EACH ROW EXECUTE FUNCTION public.ue_branch_publication_policy_guard();'},
 {table_name:'ue_branch_reporting_snapshots',name:'ue_branch_publication_immutable',function_name:'ue_branch_publication_immutable',tgtype:27,tgdeferrable:false,tginitdeferred:false,args_hex:'',definition:'CREATE TRIGGER ue_branch_publication_immutable BEFORE UPDATE OR DELETE ON public.ue_branch_reporting_snapshots FOR EACH ROW EXECUTE FUNCTION public.ue_branch_publication_immutable();'},
 {table_name:'ue_branch_reporting_snapshots',name:'ue_branch_publication_audit_required',function_name:'ue_branch_publication_audit_required',tgtype:5,tgdeferrable:true,tginitdeferred:true,args_hex:'',definition:'CREATE CONSTRAINT TRIGGER ue_branch_publication_audit_required AFTER INSERT ON public.ue_branch_reporting_snapshots DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.ue_branch_publication_audit_required();'},
 ]}
export function compileBranchReportingGuardSql():string{
 return [...BRANCH_REPORTING_GUARD.functions.flatMap(f=>compileGuardFunction(f)),
  ...BRANCH_REPORTING_GUARD.functions.map(f=>`ALTER FUNCTION public.${f.name}() OWNER TO ue_v2_owner;`),
  ...BRANCH_REPORTING_GUARD.triggers.map(t=>t.definition)].join('\n')
}
