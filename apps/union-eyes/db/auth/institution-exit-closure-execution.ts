import { EXIT_BUSINESS_ACCESS_SURFACES,EXIT_DENIAL_ROW_SQL } from '../../lib/tenant-exit/access-surfaces'
import { EXIT_CLOSURE_EXECUTOR } from './institution-exit-closure-capability'
import { organizationSessionDenialSourceSql } from '../../../../packages/platform-auth/src/password/organization-denial'
/** Narrow denial and canonical audit execution remain in the same physical
 * transaction as critical2 consumption. This avoids self-deadlocking the
 * principal locks on a second auth connection. Only current minted scope is
 * executable; the tenant runtime receives no auth-table privilege.
 */
export function compileExitClosureExecutionSql(){const role=EXIT_CLOSURE_EXECUTOR;return `
GRANT UPDATE(is_active) ON user_management.user_sessions TO ${role};
GRANT UPDATE(is_active,updated_at) ON user_management.organization_users TO ${role};
GRANT SELECT(id,organization_id,user_id,status),UPDATE(status,updated_at) ON public.organization_members TO ${role};
CREATE POLICY ue_exit_closure_member_census ON public.organization_members FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),''));
CREATE POLICY ue_exit_closure_local_members ON public.organization_members TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),'') AND user_id=NULLIF(current_setting('ue.exit_closure_target',true),'')) WITH CHECK(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),'') AND user_id=NULLIF(current_setting('ue.exit_closure_target',true),'') AND status='inactive');
GRANT SELECT(organization_id,principal_user_id,resource_type,status,revoked_at,expires_at) ON public.ue_authority_resource_relationships TO ${role};
CREATE POLICY ue_exit_closure_case_count ON public.ue_authority_resource_relationships FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),'') AND principal_user_id=NULLIF(current_setting('ue.exit_closure_target',true),''));
GRANT SELECT(id,created_at,content_hash),INSERT(id,audit_id,created_at,updated_at,organization_id,action,resource_type,resource_id,user_id,ip_address,user_agent,details,changes,content_hash,previous_hash) ON public.audit_logs TO ${role};
CREATE POLICY ue_exit_closure_audit_partition ON public.audit_logs FOR SELECT TO ${role} USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),''));
CREATE POLICY ue_exit_closure_audit_append ON public.audit_logs FOR INSERT TO ${role} WITH CHECK(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),'') AND user_id::text=NULLIF(current_setting('app.current_user_id',true),''));
GRANT CREATE ON SCHEMA public TO ${role};
CREATE FUNCTION public.ue_exit_closure_invocation_valid(row_org uuid,programme uuid,operation uuid,nonce uuid,allow_consumed boolean) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $valid$
BEGIN
 RETURN coalesce(nullif(nullif(current_setting('role',true),'none'),''),session_user)='union_eyes_runtime' AND EXISTS(SELECT FROM public.ue_tenant_exit_closure_capabilities cap
  WHERE cap.organization_id=row_org AND cap.programme_id=programme AND cap.operation_id=operation AND cap.actor_user_id=NULLIF(current_setting('app.current_user_id',true),'')
   AND cap.mint_xid=pg_current_xact_id()::text AND cap.expires_at>clock_timestamp() AND(allow_consumed OR cap.consumed_at IS NULL) AND cap.nonce_sha256=encode(sha256(convert_to(nonce::text,'UTF8')),'hex'));
END;$valid$;
ALTER FUNCTION public.ue_exit_closure_invocation_valid(uuid,uuid,uuid,uuid,boolean) OWNER TO ${role};
REVOKE ALL ON FUNCTION public.ue_exit_closure_invocation_valid(uuid,uuid,uuid,uuid,boolean) FROM PUBLIC,union_eyes_runtime,union_eyes_system;
${['user_sessions','organization_users'].map(table=>`CREATE POLICY ue_exit_closure_auth_deny_boundary ON user_management.${table} AS RESTRICTIVE FOR UPDATE TO ${role}
 USING(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),'') AND user_id=NULLIF(current_setting('ue.exit_closure_target',true),'') AND public.ue_exit_closure_invocation_valid(organization_id,NULLIF(current_setting('ue.exit_closure_programme',true),'')::uuid,NULLIF(current_setting('ue.exit_closure_operation',true),'')::uuid,NULLIF(current_setting('ue.exit_closure_nonce',true),'')::uuid,false))
 WITH CHECK(organization_id::text=NULLIF(current_setting('ue.exit_closure_org',true),'') AND user_id=NULLIF(current_setting('ue.exit_closure_target',true),'') AND is_active IS FALSE);
CREATE POLICY ue_exit_closure_auth_deny_allow ON user_management.${table} FOR UPDATE TO ${role} USING(true) WITH CHECK(true);`).join('\n')}
CREATE FUNCTION public.ue_exit_revoke_member_auth(row_org uuid,programme uuid,operation uuid,nonce uuid,target_user text,kind text) RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $deny$
DECLARE answer integer:=0;prior_org text:=current_setting('ue.exit_closure_org',true);prior_target text:=current_setting('ue.exit_closure_target',true);prior_programme text:=current_setting('ue.exit_closure_programme',true);prior_operation text:=current_setting('ue.exit_closure_operation',true);prior_nonce text:=current_setting('ue.exit_closure_nonce',true);
BEGIN
 IF public.ue_exit_closure_invocation_valid(row_org,programme,operation,nonce,false) IS NOT TRUE OR target_user IS NULL OR length(target_user) NOT BETWEEN 1 AND 255 OR kind IS NULL OR kind NOT IN('sessions','membership','local_status','case_count','business_count') THEN RAISE EXCEPTION 'EXIT_PREBOUND_MEMBER_DENIAL_REQUIRED';END IF;
 PERFORM set_config('ue.exit_closure_org',row_org::text,true);PERFORM set_config('ue.exit_closure_target',target_user,true);PERFORM set_config('ue.exit_closure_programme',programme::text,true);PERFORM set_config('ue.exit_closure_operation',operation::text,true);PERFORM set_config('ue.exit_closure_nonce',nonce::text,true);
 IF(SELECT count(*) FROM user_management.organization_users WHERE organization_id=row_org AND user_id=target_user)>1 OR NOT EXISTS(SELECT FROM user_management.organization_users WHERE organization_id=row_org AND user_id=target_user) AND NOT EXISTS(SELECT FROM user_management.user_sessions WHERE organization_id=row_org AND user_id=target_user) AND NOT EXISTS(SELECT FROM public.organization_members WHERE organization_id=row_org AND user_id=target_user) THEN RAISE EXCEPTION 'EXIT_EXACT_ORGANIZATION_BINDING_REQUIRED';END IF;
 IF kind='sessions' THEN ${organizationSessionDenialSourceSql('target_user','row_org')};GET DIAGNOSTICS answer=ROW_COUNT;
 ELSIF kind='membership' THEN UPDATE user_management.organization_users SET is_active=false,updated_at=clock_timestamp() WHERE organization_id=row_org AND user_id=target_user AND is_active IS NOT FALSE;GET DIAGNOSTICS answer=ROW_COUNT;
 ELSIF kind='local_status' THEN UPDATE public.organization_members SET status='inactive',updated_at=clock_timestamp() WHERE organization_id=row_org AND user_id=target_user AND status IS DISTINCT FROM 'inactive';GET DIAGNOSTICS answer=ROW_COUNT;
 ELSIF kind='business_count' THEN SELECT (${EXIT_BUSINESS_ACCESS_SURFACES.map(surface=>`(SELECT count(*) FROM public.${surface.table} WHERE organization_id=row_org AND ${surface.live})`).join('+')})::integer INTO answer;
 ELSE SELECT count(*)::integer INTO answer FROM public.ue_authority_resource_relationships WHERE organization_id=row_org AND principal_user_id=target_user AND resource_type='case' AND status='active' AND revoked_at IS NULL AND(expires_at IS NULL OR expires_at>clock_timestamp());END IF;
 PERFORM set_config('ue.exit_closure_org',coalesce(prior_org,''),true);PERFORM set_config('ue.exit_closure_target',coalesce(prior_target,''),true);PERFORM set_config('ue.exit_closure_programme',coalesce(prior_programme,''),true);PERFORM set_config('ue.exit_closure_operation',coalesce(prior_operation,''),true);PERFORM set_config('ue.exit_closure_nonce',coalesce(prior_nonce,''),true);RETURN answer;
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.exit_closure_org',coalesce(prior_org,''),true);PERFORM set_config('ue.exit_closure_target',coalesce(prior_target,''),true);PERFORM set_config('ue.exit_closure_programme',coalesce(prior_programme,''),true);PERFORM set_config('ue.exit_closure_operation',coalesce(prior_operation,''),true);PERFORM set_config('ue.exit_closure_nonce',coalesce(prior_nonce,''),true);RAISE;
END;$deny$;
ALTER FUNCTION public.ue_exit_revoke_member_auth(uuid,uuid,uuid,uuid,text,text) OWNER TO ${role};
REVOKE ALL ON FUNCTION public.ue_exit_revoke_member_auth(uuid,uuid,uuid,uuid,text,text) FROM PUBLIC,union_eyes_runtime,union_eyes_system;
GRANT EXECUTE ON FUNCTION public.ue_exit_revoke_member_auth(uuid,uuid,uuid,uuid,text,text) TO union_eyes_runtime;
CREATE FUNCTION public.ue_exit_closure_members(row_org uuid,programme uuid,operation uuid,nonce uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $members$
DECLARE answer jsonb;prior_org text:=current_setting('ue.exit_closure_org',true);
BEGIN
 IF public.ue_exit_closure_invocation_valid(row_org,programme,operation,nonce,false) IS NOT TRUE THEN RAISE EXCEPTION 'EXIT_PREBOUND_MEMBER_CENSUS_REQUIRED';END IF;
 PERFORM set_config('ue.exit_closure_org',row_org::text,true);
 SELECT coalesce(jsonb_agg(jsonb_build_object('userId',user_id,'membershipId',(SELECT min(m.id::text) FROM public.organization_members m WHERE m.organization_id=row_org AND m.user_id=source.user_id)) ORDER BY user_id),'[]'::jsonb) INTO answer FROM(
  SELECT user_id FROM user_management.organization_users WHERE organization_id=row_org AND is_active IS NOT FALSE
  UNION SELECT user_id FROM user_management.user_sessions WHERE organization_id=row_org AND is_active IS NOT FALSE
  UNION SELECT user_id FROM public.organization_members WHERE organization_id=row_org AND status IS DISTINCT FROM 'inactive'
  ORDER BY user_id LIMIT 5001) source;
 IF jsonb_array_length(answer)>5000 THEN RAISE EXCEPTION 'EXIT_MEMBER_CENSUS_BOUNDS';END IF;
 PERFORM set_config('ue.exit_closure_org',coalesce(prior_org,''),true);RETURN answer;
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.exit_closure_org',coalesce(prior_org,''),true);RAISE;
END;$members$;
ALTER FUNCTION public.ue_exit_closure_members(uuid,uuid,uuid,uuid) OWNER TO ${role};
REVOKE ALL ON FUNCTION public.ue_exit_closure_members(uuid,uuid,uuid,uuid) FROM PUBLIC,union_eyes_runtime,union_eyes_system;
GRANT EXECUTE ON FUNCTION public.ue_exit_closure_members(uuid,uuid,uuid,uuid) TO union_eyes_runtime;
CREATE FUNCTION public.ue_exit_closure_audit_head(row_org uuid,programme uuid,operation uuid,nonce uuid) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $head$
DECLARE answer text;prior_org text:=current_setting('ue.exit_closure_org',true);
BEGIN
 IF public.ue_exit_closure_invocation_valid(row_org,programme,operation,nonce,true) IS NOT TRUE THEN RAISE EXCEPTION 'EXIT_PREBOUND_AUDIT_REQUIRED';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('audit_logs:'||row_org::text,0));PERFORM set_config('ue.exit_closure_org',row_org::text,true);
 SELECT content_hash INTO answer FROM public.audit_logs WHERE organization_id=row_org ORDER BY created_at DESC,id DESC LIMIT 1;
 PERFORM set_config('ue.exit_closure_org',coalesce(prior_org,''),true);RETURN answer;
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.exit_closure_org',coalesce(prior_org,''),true);RAISE;
END;$head$;
ALTER FUNCTION public.ue_exit_closure_audit_head(uuid,uuid,uuid,uuid) OWNER TO ${role};
REVOKE ALL ON FUNCTION public.ue_exit_closure_audit_head(uuid,uuid,uuid,uuid) FROM PUBLIC,union_eyes_runtime,union_eyes_system;
GRANT EXECUTE ON FUNCTION public.ue_exit_closure_audit_head(uuid,uuid,uuid,uuid) TO union_eyes_runtime;
CREATE FUNCTION public.ue_exit_closure_append_audit(row_org uuid,programme uuid,operation uuid,nonce uuid,record_id uuid,entry_action text,entry_resource uuid,entry_details jsonb,entry_hash text,prior_hash text) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $append$
DECLARE prior_org text:=current_setting('ue.exit_closure_org',true);prior_target text:=current_setting('ue.exit_closure_target',true);actor text:=NULLIF(current_setting('app.current_user_id',true),'');resource_kind text;
BEGIN
 IF public.ue_exit_closure_invocation_valid(row_org,programme,operation,nonce,true) IS NOT TRUE OR record_id IS NULL OR entry_action IS NULL OR entry_resource IS NULL OR entry_details IS NULL OR entry_hash IS NULL OR entry_hash !~ '^[a-f0-9]{64}$' OR jsonb_typeof(entry_details) IS DISTINCT FROM 'object' OR octet_length(entry_details::text)>262144
  OR entry_details->>'programmeId' IS DISTINCT FROM programme::text OR entry_details->>'operationId' IS DISTINCT FROM operation::text OR entry_action NOT IN('member.access.deactivate_attempt','member.access.deactivate','tenant_exit.termination_verified','tenant_exit.closure_verified','tenant_exit.binding_deactivate_attempt','tenant_exit.binding_deactivate') THEN RAISE EXCEPTION 'EXIT_EXACT_PREBOUND_AUDIT_REQUIRED';END IF;
 PERFORM set_config('ue.exit_closure_org',row_org::text,true);
 IF entry_action LIKE 'member.%' THEN resource_kind:='organization_members';
  PERFORM set_config('ue.exit_closure_target',entry_details->>'targetUserId',true);
  IF NOT EXISTS(SELECT FROM public.organization_members WHERE organization_id=row_org AND id=entry_resource AND user_id=entry_details->>'targetUserId') THEN RAISE EXCEPTION 'EXIT_AUDIT_EXACT_MEMBER_REQUIRED';END IF;
 ELSE resource_kind:='ue_tenant_exit_programmes';IF entry_resource IS DISTINCT FROM programme THEN RAISE EXCEPTION 'EXIT_AUDIT_EXACT_PROGRAMME_REQUIRED';END IF;END IF;
 IF public.ue_exit_closure_audit_head(row_org,programme,operation,nonce) IS DISTINCT FROM prior_hash THEN RAISE EXCEPTION 'EXIT_AUDIT_CURRENT_PREDECESSOR_REQUIRED';END IF;
 PERFORM set_config('ue.exit_closure_org',row_org::text,true);
 INSERT INTO public.audit_logs(id,audit_id,created_at,updated_at,organization_id,action,resource_type,resource_id,user_id,ip_address,user_agent,details,changes,content_hash,previous_hash)
 VALUES(record_id,gen_random_uuid(),clock_timestamp(),clock_timestamp(),row_org,entry_action,resource_kind,entry_resource::text,actor,NULL,NULL,entry_details,'{}'::jsonb,entry_hash,prior_hash);
 PERFORM set_config('ue.exit_closure_org',coalesce(prior_org,''),true);PERFORM set_config('ue.exit_closure_target',coalesce(prior_target,''),true);RETURN true;
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.exit_closure_org',coalesce(prior_org,''),true);PERFORM set_config('ue.exit_closure_target',coalesce(prior_target,''),true);RAISE;
END;$append$;
ALTER FUNCTION public.ue_exit_closure_append_audit(uuid,uuid,uuid,uuid,uuid,text,uuid,jsonb,text,text) OWNER TO ${role};
REVOKE ALL ON FUNCTION public.ue_exit_closure_append_audit(uuid,uuid,uuid,uuid,uuid,text,uuid,jsonb,text,text) FROM PUBLIC,union_eyes_runtime,union_eyes_system;
GRANT EXECUTE ON FUNCTION public.ue_exit_closure_append_audit(uuid,uuid,uuid,uuid,uuid,text,uuid,jsonb,text,text) TO union_eyes_runtime;
CREATE FUNCTION public.ue_exit_closed_scope_write_guard() RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $scope$
DECLARE row_org uuid:=(to_jsonb(NEW)->>'organization_id')::uuid;old_org uuid;lock_key text;prior_scope text:=current_setting('ue.exit_closure_org',true);
BEGIN
 IF TG_TABLE_SCHEMA<>'user_management' OR TG_TABLE_NAME NOT IN('organization_users','user_sessions') OR TG_NAME<>'aa_ue_exit_closed_scope' THEN RAISE EXCEPTION 'EXIT_REAL_AUTH_SCOPE_WRITE_REQUIRED';END IF;
 IF TG_OP='UPDATE' THEN old_org:=(to_jsonb(OLD)->>'organization_id')::uuid;END IF;
 IF (row_org IS NOT NULL OR old_org IS NOT NULL) AND current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN RAISE EXCEPTION 'EXIT_ORGANIZATION_SCOPE_READ_COMMITTED_REQUIRED' USING ERRCODE='40001';END IF;
 FOR lock_key IN SELECT DISTINCT 'ue.exit.org-auth:'||value::text FROM unnest(ARRAY[row_org,old_org]) value WHERE value IS NOT NULL ORDER BY 1 LOOP
  IF pg_try_advisory_xact_lock_shared(hashtextextended(lock_key,0)) IS NOT TRUE THEN RAISE EXCEPTION 'EXIT_ORG_AUTH_GATE_BUSY' USING ERRCODE='40001';END IF;
 END LOOP;
 IF row_org IS NOT NULL AND to_jsonb(NEW)->>'is_active' IS DISTINCT FROM 'false' THEN
  PERFORM set_config('ue.exit_closure_org',row_org::text,true);
  IF EXISTS(SELECT FROM public.ue_tenant_exit_programmes WHERE organization_id=row_org AND phase='access_revoked') THEN RAISE EXCEPTION 'EXIT_ORGANIZATION_SCOPE_CLOSED' USING ERRCODE='42501';END IF;
 END IF;
 PERFORM set_config('ue.exit_closure_org',coalesce(prior_scope,''),true);RETURN NEW;
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.exit_closure_org',coalesce(prior_scope,''),true);RAISE;
END;$scope$;
ALTER FUNCTION public.ue_exit_closed_scope_write_guard() OWNER TO ${role};
REVOKE ALL ON FUNCTION public.ue_exit_closed_scope_write_guard() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
CREATE TRIGGER aa_ue_exit_closed_scope BEFORE INSERT OR UPDATE ON user_management.organization_users FOR EACH ROW EXECUTE FUNCTION public.ue_exit_closed_scope_write_guard();
CREATE TRIGGER aa_ue_exit_closed_scope BEFORE INSERT OR UPDATE ON user_management.user_sessions FOR EACH ROW EXECUTE FUNCTION public.ue_exit_closed_scope_write_guard();
CREATE FUNCTION public.ue_exit_closed_business_scope_guard() RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $business_scope$
DECLARE row_org uuid:=(to_jsonb(NEW)->>'organization_id')::uuid;old_org uuid;prior_scope text:=current_setting('ue.exit_closure_org',true);
BEGIN
 IF TG_TABLE_SCHEMA<>'public' OR TG_NAME<>'aa_ue_exit_closed_business_scope' THEN RAISE EXCEPTION 'EXIT_REAL_BUSINESS_SCOPE_WRITE_REQUIRED';END IF;
 IF TG_OP='UPDATE' THEN old_org:=(to_jsonb(OLD)->>'organization_id')::uuid;END IF;
 IF (row_org IS NOT NULL OR old_org IS NOT NULL) AND current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN RAISE EXCEPTION 'EXIT_ORGANIZATION_SCOPE_READ_COMMITTED_REQUIRED' USING ERRCODE='40001';END IF;
 IF row_org IS NULL THEN RETURN NEW;END IF;
 IF pg_try_advisory_xact_lock_shared(hashtextextended('ue.exit.org-auth:'||row_org::text,0)) IS NOT TRUE THEN RAISE EXCEPTION 'EXIT_ORG_AUTH_GATE_BUSY' USING ERRCODE='40001';END IF;
 PERFORM set_config('ue.exit_closure_org',row_org::text,true);
 IF EXISTS(SELECT FROM public.ue_tenant_exit_programmes WHERE organization_id=row_org AND phase='access_revoked') THEN
  IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'EXIT_ORGANIZATION_SCOPE_CLOSED' USING ERRCODE='42501';END IF;
  IF (${EXIT_DENIAL_ROW_SQL}) IS NOT TRUE THEN RAISE EXCEPTION 'EXIT_ORGANIZATION_SCOPE_CLOSED' USING ERRCODE='42501';END IF;
 END IF;
 PERFORM set_config('ue.exit_closure_org',coalesce(prior_scope,''),true);RETURN NEW;
EXCEPTION WHEN OTHERS THEN PERFORM set_config('ue.exit_closure_org',coalesce(prior_scope,''),true);RAISE;
END;$business_scope$;
ALTER FUNCTION public.ue_exit_closed_business_scope_guard() OWNER TO ${role};
REVOKE ALL ON FUNCTION public.ue_exit_closed_business_scope_guard() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
${['organization_members',...EXIT_BUSINESS_ACCESS_SURFACES.map(surface=>surface.table)].map(table=>`CREATE TRIGGER aa_ue_exit_closed_business_scope BEFORE INSERT OR UPDATE ON public.${table} FOR EACH ROW EXECUTE FUNCTION public.ue_exit_closed_business_scope_guard();`).join('\n')}
REVOKE CREATE ON SCHEMA public FROM ${role};
`}
