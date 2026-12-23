import { creatorAdminEdgeSql } from './closed-role-membership'
import { createHash } from 'node:crypto'
import {
  SCHEDULED_INBOUND_ACTION, SCHEDULED_INBOUND_ACTOR, SCHEDULED_INBOUND_AUDIT_SQL, SCHEDULED_INBOUND_ID_SQL,
  SCHEDULED_INBOUND_MACHINE_SQL, SCHEDULED_INBOUND_OWNER, SCHEDULED_INBOUND_RUN_SQL, SCHEDULED_INBOUND_SIGNATURE,
  SCHEDULED_INBOUND_TABLES, SCHEDULED_INBOUND_PLAN_CANONICAL_SQL,
  SCHEDULED_INBOUND_DUE_FUNCTION, SCHEDULED_INBOUND_DUE_SQL,
} from './scheduled-inbound-expiry-routine'

const owner = SCHEDULED_INBOUND_OWNER
const org = `organization_id=nullif(current_setting('ue.inbound_expiry_org',true),'')::uuid`
const source = `source_id=nullif(current_setting('ue.inbound_expiry_source',true),'')::uuid`
const receipt = `id=nullif(current_setting('ue.inbound_expiry_receipt',true),'')::uuid`
const roleAttributes = `NOT (r.rolsuper OR r.rolinherit OR r.rolcreaterole OR r.rolcreatedb OR r.rolcanlogin OR r.rolreplication OR r.rolbypassrls)`
const ownerEdgeOnly = (tolerated = '') => `NOT EXISTS(SELECT FROM pg_auth_members m WHERE m.member=r.oid
    OR (m.roleid=r.oid AND m.member<>(SELECT o.oid FROM pg_roles o WHERE o.rolname='ue_v2_owner')${tolerated}))`
const roleClosed = `${roleAttributes}
  AND ${ownerEdgeOnly()}`
const installedRoleClosed = `${roleAttributes}
  AND ${ownerEdgeOnly(` AND NOT ${creatorAdminEdgeSql('m')}`)}`
const rules = [
  ['ue_governance_instrument_versions', 'SELECT',
    'id,organization_id,instrument_kind,instrument_key,version,content,content_sha256,authored_by,approved_by,approved_at,approval_request_id'],
  ['ue_authority_approval_requests', 'SELECT', 'id,organization_id,status,subject_type,subject_id,proposed_by,subject_author_id'],
  ['ue_authority_approval_decisions', 'SELECT', 'organization_id,approval_request_id,decision,approver_user_id,authority_line_user_id'],
  ['ue_legal_holds', 'SELECT', 'organization_id,data_classes,resource_ids,released_at'],
  ['ue_integration_inbound_deliveries', 'SELECT', 'id,organization_id,source_id,status,executed_at,payload_expired_at'],
  ['ue_integration_inbound_deliveries', 'UPDATE', 'payload,payload_expired_at,payload_expired_by'],
  ['ue_retention_dispositions', 'SELECT', 'id,organization_id,data_class,policy_source,retain_days,eligible,disposed,held,run_by,run_at,xmin'],
  ['ue_retention_dispositions', 'INSERT', 'id,organization_id,data_class,policy_source,retain_days,eligible,disposed,held,run_by'],
  ['audit_logs', 'SELECT', 'id,organization_id,resource_id,resource_type,action,user_id,details,xmin'],
] as const

const policies = [
  ['ue_inbound_expiry_policy', 'ue_governance_instrument_versions', 'SELECT',
    `USING (${org} AND instrument_kind='policy' AND instrument_key IN ('retention','retention-execution-plan') AND approved_at IS NOT NULL)`],
  ['ue_inbound_expiry_due', 'ue_governance_instrument_versions', 'SELECT',
    `USING (current_setting('ue.inbound_expiry_due',true)='on' AND instrument_kind='policy'
      AND instrument_key='retention-execution-plan' AND approved_at IS NOT NULL)`],
  ['ue_inbound_expiry_plan_requests', 'ue_authority_approval_requests', 'SELECT',
    `USING (${org} AND subject_type='instrument_version' AND EXISTS(SELECT 1 FROM public.ue_governance_instrument_versions v
      WHERE v.organization_id=ue_authority_approval_requests.organization_id AND v.id=ue_authority_approval_requests.subject_id
        AND v.approval_request_id=ue_authority_approval_requests.id AND v.instrument_kind='policy' AND v.instrument_key='retention-execution-plan' AND v.approved_at IS NOT NULL))`],
  ['ue_inbound_expiry_plan_decisions', 'ue_authority_approval_decisions', 'SELECT',
    `USING (${org} AND EXISTS(SELECT 1 FROM public.ue_authority_approval_requests q
      WHERE q.organization_id=ue_authority_approval_decisions.organization_id AND q.id=ue_authority_approval_decisions.approval_request_id))`],
  ['ue_inbound_expiry_holds', 'ue_legal_holds', 'SELECT', `USING (${org})`],
  ['ue_inbound_expiry_rows', 'ue_integration_inbound_deliveries', 'SELECT', `USING (${org} AND ${source})`],
  ['ue_inbound_expiry_write', 'ue_integration_inbound_deliveries', 'UPDATE',
    `USING (${org} AND ${source} AND status='executed' AND payload_expired_at IS NULL)
     WITH CHECK (${org} AND ${source} AND status='executed' AND payload_expired_at IS NOT NULL AND payload_expired_by='${SCHEDULED_INBOUND_ACTOR}')`],
  ['ue_inbound_expiry_receipt_read', 'ue_retention_dispositions', 'SELECT',
    `USING (${org} AND ${receipt} AND data_class='inbound_payload' AND run_by='${SCHEDULED_INBOUND_ACTOR}')`],
  ['ue_inbound_expiry_receipt_write', 'ue_retention_dispositions', 'INSERT',
    `WITH CHECK (${org} AND ${receipt} AND data_class='inbound_payload' AND run_by='${SCHEDULED_INBOUND_ACTOR}'
      AND retain_days BETWEEN 180 AND 36500 AND eligible BETWEEN 0 AND 100 AND eligible=disposed+held AND (disposed=0 OR held=0))`],
  ['ue_inbound_expiry_audit_read', 'audit_logs', 'SELECT',
    `USING (${org} AND ${receipt} AND resource_id=id::text AND resource_type='ue_retention_dispositions'
      AND action='${SCHEDULED_INBOUND_ACTION}' AND user_id IS NULL)`],
] as const
const signatures = [
  'ue_scheduled_inbound_receipt_id(uuid,uuid,uuid,uuid)', 'ue_scheduled_inbound_machine_guard()',
  'ue_scheduled_inbound_audit_guard()', SCHEDULED_INBOUND_SIGNATURE, 'ue_retention_plan_canonical_json(jsonb)',
  `${SCHEDULED_INBOUND_DUE_FUNCTION}()`,
] as const
const functions = [
  SCHEDULED_INBOUND_ID_SQL, SCHEDULED_INBOUND_MACHINE_SQL, SCHEDULED_INBOUND_AUDIT_SQL, SCHEDULED_INBOUND_RUN_SQL, SCHEDULED_INBOUND_PLAN_CANONICAL_SQL,
  SCHEDULED_INBOUND_DUE_SQL,
] as const
/** The only two entry points of the scheduled job; the helpers and guards stay callable by their owner alone. */
const jobSignatures: readonly string[] = [SCHEDULED_INBOUND_SIGNATURE, `${SCHEDULED_INBOUND_DUE_FUNCTION}()`]
const triggers = [
  ['ue_scheduled_inbound_receipt', 'ue_retention_dispositions', 'ue_scheduled_inbound_machine_guard()', 7, false],
  ['ue_scheduled_inbound_delivery', 'ue_integration_inbound_deliveries', 'ue_scheduled_inbound_machine_guard()', 19, false],
  ['ue_scheduled_inbound_audit', 'audit_logs', 'ue_scheduled_inbound_audit_guard()', 7, false],
  ['ue_scheduled_inbound_audit_update', 'audit_logs', 'ue_scheduled_inbound_machine_guard()', 19, false],
  ['ue_scheduled_inbound_audit_relabel', 'audit_logs', 'ue_scheduled_inbound_machine_guard()', 19, false],
  ['ue_scheduled_inbound_audit_delete', 'audit_logs', 'ue_scheduled_inbound_machine_guard()', 11, false],
  ['ue_scheduled_inbound_require_audit', 'ue_retention_dispositions', 'ue_scheduled_inbound_audit_guard()', 5, true],
] as const

export const SCHEDULED_INBOUND_EXPIRY_POLICY_TABLES = SCHEDULED_INBOUND_TABLES.map(table => `public.${table}`)

/** Privileged role creation is deliberately separate from application and scheduler admission. */
export function compileScheduledInboundExpiryRoleSql(): string {
  return `CREATE ROLE ${owner} NOLOGIN NOINHERIT NOBYPASSRLS;`
}

/** Install once in the same transaction as the prerequisites. Only the system role may call the two job entry points. */
export function compileScheduledInboundExpirySql(): string {
  return `
DO $prerequisites$
BEGIN
  IF NOT EXISTS(SELECT FROM pg_roles r WHERE r.rolname='${owner}' AND ${roleClosed})
    OR has_schema_privilege('${owner}','public','CREATE')
    OR (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity AND c.relforcerowsecurity
      AND c.relname IN (${SCHEDULED_INBOUND_TABLES.map(table => `'${table}'`).join(',')}))<>${SCHEDULED_INBOUND_TABLES.length}
    OR (SELECT count(*) FROM pg_trigger t
      WHERE t.tgname='aa_ue_retention_decision_fence' AND t.tgenabled='O' AND NOT t.tgisinternal
        AND t.tgfoid=to_regprocedure('public.aa_ue_retention_decision_fence()')
        AND t.tgrelid IN ('public.ue_legal_holds'::regclass,'public.ue_governance_instrument_versions'::regclass,
          'public.ue_integration_inbound_deliveries'::regclass))<>3
    OR to_regprocedure('public.ue_canonical_audit_chain_head(uuid)') IS NULL
  THEN RAISE EXCEPTION 'UE_INBOUND_EXPIRY_PREREQUISITES_REQUIRED'; END IF;
  IF EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')
      AND (has_table_privilege('${owner}',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR has_any_column_privilege('${owner}',c.oid,'SELECT,INSERT,UPDATE,REFERENCES')))
  THEN RAISE EXCEPTION 'UE_INBOUND_EXPIRY_OWNER_PRIVILEGES_REQUIRED'; END IF;
END;
$prerequisites$;
GRANT USAGE ON SCHEMA public TO ${owner};
${rules.map(([table, privilege, columns]) => `GRANT ${privilege} (${columns}) ON public.${table} TO ${owner};`).join('\n')}
${policies.map(([name, table, command, clause]) => `CREATE POLICY ${name} ON public.${table} FOR ${command} TO ${owner} ${clause};`).join('\n')}
${functions.join('\n')}
CREATE TRIGGER ue_scheduled_inbound_receipt BEFORE INSERT ON public.ue_retention_dispositions
  FOR EACH ROW WHEN (NEW.run_by='${SCHEDULED_INBOUND_ACTOR}') EXECUTE FUNCTION public.ue_scheduled_inbound_machine_guard();
CREATE TRIGGER ue_scheduled_inbound_delivery BEFORE UPDATE ON public.ue_integration_inbound_deliveries
  FOR EACH ROW WHEN (NEW.payload_expired_by='${SCHEDULED_INBOUND_ACTOR}') EXECUTE FUNCTION public.ue_scheduled_inbound_machine_guard();
CREATE TRIGGER ue_scheduled_inbound_audit BEFORE INSERT ON public.audit_logs
  FOR EACH ROW WHEN (NEW.action='${SCHEDULED_INBOUND_ACTION}') EXECUTE FUNCTION public.ue_scheduled_inbound_audit_guard();
CREATE TRIGGER ue_scheduled_inbound_audit_update BEFORE UPDATE ON public.audit_logs
  FOR EACH ROW WHEN (OLD.action='${SCHEDULED_INBOUND_ACTION}') EXECUTE FUNCTION public.ue_scheduled_inbound_machine_guard();
CREATE TRIGGER ue_scheduled_inbound_audit_relabel BEFORE UPDATE ON public.audit_logs
  FOR EACH ROW WHEN (NEW.action='${SCHEDULED_INBOUND_ACTION}') EXECUTE FUNCTION public.ue_scheduled_inbound_machine_guard();
CREATE TRIGGER ue_scheduled_inbound_audit_delete BEFORE DELETE ON public.audit_logs
  FOR EACH ROW WHEN (OLD.action='${SCHEDULED_INBOUND_ACTION}') EXECUTE FUNCTION public.ue_scheduled_inbound_machine_guard();
CREATE CONSTRAINT TRIGGER ue_scheduled_inbound_require_audit AFTER INSERT ON public.ue_retention_dispositions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.run_by='${SCHEDULED_INBOUND_ACTOR}')
  EXECUTE FUNCTION public.ue_scheduled_inbound_audit_guard();
${signatures.map(signature => `REVOKE ALL ON FUNCTION public.${signature} FROM PUBLIC,union_eyes_runtime,union_eyes_system;`).join('\n')}
GRANT CREATE ON SCHEMA public TO ${owner};
${signatures.map(signature => `ALTER FUNCTION public.${signature} OWNER TO ${owner};`).join('\n')}
REVOKE CREATE ON SCHEMA public FROM ${owner};
${jobSignatures.map(signature => `GRANT EXECUTE ON FUNCTION public.${signature} TO union_eyes_system;`).join('\n')}
`
}

const literal = (value: string) => `'${value.replaceAll("'", "''")}'`
const expectedBodies = functions.map(source => {
  const body = source.match(/AS (\$[a-z]+\$)([\s\S]*)\1;/)
  if (!body) throw new Error('UE_INBOUND_EXPIRY_FUNCTION_BODY_REQUIRED')
  return createHash('sha256').update(body[2]).digest('hex')
})
const expectedPrivileges = rules.flatMap(([table, privilege, columns]) =>
  columns.split(',').map(column => `('${table}','${privilege}','${column}')`))

export const SCHEDULED_INBOUND_EXPIRY_CATALOG_QUERY = `
SELECT installed.* FROM (WITH expected_functions(signature,body,definer,job) AS (VALUES ${signatures.map((signature, index) =>
    `('public.${signature}',${literal(expectedBodies[index])},${[2, 3, 5].includes(index)},${jobSignatures.includes(signature)})`).join(',')}),
expected_triggers(name,relation,signature,kind,deferred) AS (VALUES ${triggers.map(([name, table, signature, kind, deferred]) =>
    `('${name}','public.${table}','public.${signature}',${kind},${deferred})`).join(',')}),
expected_privileges(table_name,privilege,column_name) AS (VALUES ${expectedPrivileges.join(',')}),
owner_role AS (SELECT r.* FROM pg_roles r WHERE r.rolname='${owner}'),
column_privileges AS (
  SELECT c.relname::text AS table_name,a.attname::text AS column_name,x.privilege_type AS privilege,x.is_grantable
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
    CROSS JOIN LATERAL aclexplode(a.attacl) x JOIN owner_role r ON r.oid=x.grantee
  WHERE n.nspname='public' AND NOT a.attisdropped
)
SELECT
  EXISTS(SELECT FROM owner_role r WHERE ${installedRoleClosed}
    AND has_schema_privilege(r.oid,'public','USAGE') AND NOT has_schema_privilege(r.oid,'public','CREATE,USAGE WITH GRANT OPTION')) AS closed_owner,
  NOT EXISTS(SELECT FROM expected_functions e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.signature)
    LEFT JOIN owner_role r ON r.oid=p.proowner WHERE r.oid IS NULL OR encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')<>e.body OR p.prosecdef<>e.definer
    OR EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x
      WHERE x.grantee<>p.proowner AND NOT (e.job AND NOT x.is_grantable AND x.grantee=(SELECT s.oid FROM pg_roles s WHERE s.rolname='union_eyes_system')))
    OR has_function_privilege('union_eyes_system',p.oid,'EXECUTE')<>e.job
    OR NOT (coalesce(p.proconfig,ARRAY[]::text[]) @> ARRAY['search_path=pg_catalog']))
    AND (SELECT count(*) FROM pg_proc p JOIN owner_role r ON r.oid=p.proowner)=${signatures.length} AS closed_functions,
  NOT EXISTS(SELECT FROM expected_triggers e LEFT JOIN pg_trigger t ON t.tgrelid=to_regclass(e.relation) AND t.tgname=e.name
    WHERE t.oid IS NULL OR t.tgfoid IS DISTINCT FROM to_regprocedure(e.signature) OR t.tgenabled<>'O' OR t.tgisinternal
      OR t.tgtype<>e.kind OR t.tgdeferrable<>e.deferred OR t.tginitdeferred<>e.deferred OR t.tgqual IS NULL) AS trigger_geometry,
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relrowsecurity AND c.relforcerowsecurity
    AND c.relname IN (${SCHEDULED_INBOUND_TABLES.map(literal).join(',')}))=${SCHEDULED_INBOUND_TABLES.length} AS forced_rls,
  NOT EXISTS(SELECT table_name,privilege,column_name FROM expected_privileges
    EXCEPT SELECT table_name,privilege,column_name FROM column_privileges WHERE NOT is_grantable)
    AND NOT EXISTS(SELECT table_name,privilege,column_name FROM column_privileges
      EXCEPT SELECT table_name,privilege,column_name FROM expected_privileges)
    AND NOT EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN owner_role r
      WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')
        AND has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) AS bounded_grants
) installed`

export function scheduledInboundExpiryViolations(rows: Record<string, unknown>[]): string[] {
  if (rows.length !== 1) return ['Missing AFP-10 scheduled expiry catalogue']
  return ['closed_owner', 'closed_functions', 'trigger_geometry', 'forced_rls', 'bounded_grants']
    .filter(key => rows[0][key] !== true).map(key => `AFP-10 scheduled expiry installation differs: ${key}`)
}
