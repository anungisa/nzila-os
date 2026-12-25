import { EXIT_CATALOGUE_READER, type ExitCatalogueColumns } from './institution-exit-composition'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { decisionProofRecoveryRequests, decisionProofRecoveryAttempts, decisionProofAttemptEvents } from '../schema/decision-proof-recovery-schema'
import { PROOF_RECOVERY_READER, PROOF_RECOVERY_READER_COLUMNS } from './decision-proof-recovery-authority'
import { completePolicySourceViolations } from '../../../../tooling/scripts/lib/union-eyes-policy-source-contract'
import type { SecurityCompanionInspectionContext } from './security-companions'
import type { CurrentPolicyDescriptor } from '../../../../tooling/scripts/lib/union-eyes-current-security-contract'
import { compileBusinessSessionPolicy } from './business-session-policy'

export const PROOF_RECOVERY_TABLES = ['ue_decision_proof_recovery_requests', 'ue_decision_proof_recovery_attempts', 'ue_decision_proof_attempt_events'] as const
export const PROOF_RECOVERY_ORIGINAL_METADATA_COLUMNS = ['decision_id','organization_id','claim_id','envelope_sha256','status','attempts','failure_code','created_at','audit_record_id'] as const
export const PROOF_RECOVERY_ORIGINAL_SYSTEM_COLUMNS = ['failure_code','finished_at'] as const
export const PROOF_RECOVERY_SYSTEM_TRANSITIONS = ['status','attempts','lease_id','lease_expires_at','next_attempt_at','finished_at','audit_record_id','failure_code'] as const
export const PROOF_RECOVERY_STORE_COLUMNS = Object.fromEntries([decisionProofRecoveryRequests,decisionProofRecoveryAttempts,decisionProofAttemptEvents]
  .map(table => { const config = getTableConfig(table); return [config.name, config.columns.map(column => column.name)] }))

export const PROOF_RECOVERY_INVENTORY_SELECT = `SELECT o.decision_id,o.organization_id,o.claim_id,o.envelope_sha256,
  coalesce(a.status,o.status) AS status,coalesce(a.attempts,o.attempts)::integer AS attempts,
  CASE WHEN a.id IS NULL THEN o.failure_code ELSE a.failure_code END AS failure_code,coalesce(a.generation,0)::integer AS recovery_generation,
  (o.attempts+coalesce((SELECT sum(h.attempts) FROM public.ue_decision_proof_recovery_attempts h
    WHERE h.organization_id=o.organization_id AND h.decision_id=o.decision_id),0))::integer AS lifetime_attempts,
  coalesce(a.attempt_budget,12)::integer AS generation_budget,a.id AS active_recovery_id,
  coalesce(a.audit_record_id,o.audit_record_id) AS audit_record_id,o.created_at
 FROM public.ue_decision_proof_obligations o
 LEFT JOIN LATERAL (SELECT r.id,r.status,r.attempts,r.failure_code,r.generation,r.attempt_budget,r.audit_record_id
   FROM public.ue_decision_proof_recovery_attempts r WHERE r.organization_id=o.organization_id AND r.decision_id=o.decision_id
   ORDER BY r.generation DESC LIMIT 1) a ON true`

const grant = (role: string, privilege: string, table: string, columns: readonly string[]) =>
  `GRANT ${privilege} (${columns.map(column => `"${column}"`).join(',')}) ON public.${table} TO ${role};`

/** Literal source programme shared by the current constructor, forward increment and
 * component/native fixtures. No caller envelope or writable success flag grants recovery.
 */
export function compileProofRecoveryStorageSql(): string {
  const statements: string[] = []
  for (const table of PROOF_RECOVERY_TABLES) {
    const columns = PROOF_RECOVERY_STORE_COLUMNS[table]
    statements.push(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`, `ALTER TABLE public.${table} FORCE ROW LEVEL SECURITY;`,
      `REVOKE ALL ON public.${table} FROM PUBLIC,union_eyes_runtime,union_eyes_system;`)
    for (const privilege of ['SELECT','INSERT','UPDATE','REFERENCES']) statements.push(
      `REVOKE ${privilege} (${columns.map(name => `"${name}"`).join(',')}) ON public.${table} FROM PUBLIC,union_eyes_runtime,union_eyes_system;`)
    statements.push(grant('union_eyes_runtime','SELECT',table,columns), grant('union_eyes_system','SELECT',table,columns),
      `CREATE POLICY ue_proof_recovery_read ON public.${table} FOR SELECT TO union_eyes_runtime USING (
        organization_id::text=nullif(current_setting('app.current_org_id',true),'')
        AND public.ue_decision_proof_recovery_actor(organization_id,decision_id,claim_id,nullif(current_setting('app.current_user_id',true),'')));`,
      `CREATE POLICY ue_proof_recovery_worker_read ON public.${table} FOR SELECT TO union_eyes_system USING (true);`,
      compileBusinessSessionPolicy(table))
    if (table === 'ue_decision_proof_attempt_events') {
      statements.push(grant('union_eyes_runtime','INSERT',table,columns), grant('union_eyes_system','INSERT',table,columns),
        `CREATE POLICY ue_proof_recovery_history_record ON public.${table} FOR INSERT TO union_eyes_runtime
          WITH CHECK (organization_id::text=nullif(current_setting('app.current_org_id',true),'') AND pg_trigger_depth()>0);`,
        `CREATE POLICY ue_proof_recovery_history_worker_record ON public.${table} FOR INSERT TO union_eyes_system WITH CHECK (pg_trigger_depth()>0);`)
    } else {
      statements.push(grant('union_eyes_runtime','INSERT',table,columns),
        `CREATE POLICY ue_proof_recovery_insert ON public.${table} FOR INSERT TO union_eyes_runtime WITH CHECK (
          organization_id::text=nullif(current_setting('app.current_org_id',true),'')
          AND public.ue_decision_proof_recovery_actor(organization_id,decision_id,claim_id,nullif(current_setting('app.current_user_id',true),'')));`)
      if (table === 'ue_decision_proof_recovery_attempts') statements.push(
        grant('union_eyes_system','UPDATE',table,PROOF_RECOVERY_SYSTEM_TRANSITIONS),
        `CREATE POLICY ue_proof_recovery_worker_transition ON public.${table} FOR UPDATE TO union_eyes_system USING (true) WITH CHECK (true);`)
    }
  }
  statements.push(grant('union_eyes_runtime','SELECT','ue_decision_proof_obligations',PROOF_RECOVERY_ORIGINAL_METADATA_COLUMNS),
    grant('union_eyes_system','SELECT','ue_decision_proof_obligations',PROOF_RECOVERY_ORIGINAL_SYSTEM_COLUMNS),
    `CREATE POLICY ue_proof_recovery_original_metadata ON public.ue_decision_proof_obligations FOR SELECT TO union_eyes_runtime USING (
      organization_id::text=nullif(current_setting('app.current_org_id',true),'')
      AND public.ue_decision_proof_recovery_actor(organization_id,decision_id,claim_id,nullif(current_setting('app.current_user_id',true),'')));`,
    `CREATE VIEW public.ue_decision_proof_recovery_inventory WITH (security_invoker=true,security_barrier=true) AS ${PROOF_RECOVERY_INVENTORY_SELECT};`,
    `ALTER VIEW public.ue_decision_proof_recovery_inventory OWNER TO ue_v2_owner;`,
    `REVOKE ALL ON public.ue_decision_proof_recovery_inventory FROM PUBLIC,union_eyes_runtime,union_eyes_system;`,
    `GRANT SELECT ON public.ue_decision_proof_recovery_inventory TO union_eyes_runtime,union_eyes_system;`)
  return statements.join('\n')
}

/** Source-owned PostgreSQL deparse, checked against the literal source programme.
 * No definition or ACL expectation is learned from a target database. */
export const PROOF_RECOVERY_INVENTORY_DEFINITION = " SELECT o.decision_id,\n    o.organization_id,\n    o.claim_id,\n    o.envelope_sha256,\n    COALESCE(a.status, o.status) AS status,\n    COALESCE(a.attempts, o.attempts) AS attempts,\n        CASE\n            WHEN a.id IS NULL THEN o.failure_code\n            ELSE a.failure_code\n        END AS failure_code,\n    COALESCE(a.generation, 0) AS recovery_generation,\n    (o.attempts + COALESCE(( SELECT sum(h.attempts) AS sum\n           FROM ue_decision_proof_recovery_attempts h\n          WHERE h.organization_id = o.organization_id AND h.decision_id = o.decision_id), 0::bigint))::integer AS lifetime_attempts,\n    COALESCE(a.attempt_budget, 12) AS generation_budget,\n    a.id AS active_recovery_id,\n    COALESCE(a.audit_record_id, o.audit_record_id) AS audit_record_id,\n    o.created_at\n   FROM ue_decision_proof_obligations o\n     LEFT JOIN LATERAL ( SELECT r.id,\n            r.status,\n            r.attempts,\n            r.failure_code,\n            r.generation,\n            r.attempt_budget,\n            r.audit_record_id\n           FROM ue_decision_proof_recovery_attempts r\n          WHERE r.organization_id = o.organization_id AND r.decision_id = o.decision_id\n          ORDER BY r.generation DESC\n         LIMIT 1) a ON true;"
const normalizeView = (value: string) => value.replace(/\bpublic\./g,'').replace(/\s+/g,' ').trim()
export const PROOF_RECOVERY_STORAGE_SCOPE = [...PROOF_RECOVERY_TABLES.map(table=>`public.${table}`),'public.ue_decision_proof_obligations']
export const PROOF_RECOVERY_STORAGE_CATALOG_QUERY = `SELECT c.relname,pg_get_userbyid(c.relowner) AS owner,c.relkind,c.reloptions,
  c.relrowsecurity,c.relforcerowsecurity,
  CASE WHEN c.relkind='v' THEN pg_get_viewdef(c.oid,true) ELSE NULL END AS definition,
  coalesce((SELECT jsonb_agg(ARRAY[CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,a.privilege_type,pg_get_userbyid(a.grantor),a.is_grantable::text])
    FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner OR a.grantor<>c.relowner OR a.is_grantable),'[]'::jsonb) AS table_acl,
  coalesce((SELECT jsonb_agg(ARRAY[attr.attname::text,CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,a.privilege_type,pg_get_userbyid(a.grantor),a.is_grantable::text])
    FROM pg_attribute attr CROSS JOIN LATERAL aclexplode(attr.attacl) a WHERE attr.attrelid=c.oid AND NOT attr.attisdropped),'[]'::jsonb) AS column_acl,
  coalesce((SELECT jsonb_agg(jsonb_build_object('schema','public','table',c.relname,'name',p.polname,'command',p.polcmd,'permissive',p.polpermissive,
    'roles',ARRAY(SELECT CASE WHEN r.oid=0 THEN 'PUBLIC' ELSE pg_get_userbyid(r.oid) END FROM unnest(p.polroles) r(oid) ORDER BY 1),
    'using',pg_get_expr(p.polqual,p.polrelid),'check',pg_get_expr(p.polwithcheck,p.polrelid)) ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid),'[]'::jsonb) AS policies
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
  AND c.relname IN ('ue_decision_proof_recovery_requests','ue_decision_proof_recovery_attempts','ue_decision_proof_attempt_events','ue_decision_proof_recovery_inventory') ORDER BY c.relname`
const sortedAcl = (values: unknown[]) => JSON.stringify(values.map(value=>JSON.stringify(value)).sort())
export function proofRecoveryStorageViolations(rows: Record<string,unknown>[], context?: SecurityCompanionInspectionContext, exitColumns?: ExitCatalogueColumns): string[] {
  const names=[...PROOF_RECOVERY_TABLES,'ue_decision_proof_recovery_inventory'],failures:string[]=[],policies:CurrentPolicyDescriptor[]=[]
  if(rows.length!==names.length || new Set(rows.map(row=>row.relname)).size!==names.length || rows.some(row=>!names.includes(row.relname as typeof names[number])))
    return ['exact recovery stores and redacted inventory view required']
  for(const row of rows) {
    const table=String(row.relname),view=table==='ue_decision_proof_recovery_inventory'
    if(row.owner!=='ue_v2_owner' || row.relkind!==(view?'v':'r')) failures.push('recovery owner or relation kind differs: '+table)
    const expectedTable=view?['union_eyes_runtime','union_eyes_system'].map(role=>[role,'SELECT','ue_v2_owner','false']):[]
    if(!Array.isArray(row.table_acl)||sortedAcl(row.table_acl)!==sortedAcl(expectedTable)) failures.push('exact recovery table ACL required: '+table)
    const column=(role:string,privilege:string,columns:readonly string[])=>columns.map(name=>[name,role,privilege,'ue_v2_owner','false'])
    const columns=PROOF_RECOVERY_STORE_COLUMNS[table]
    const expectedColumns=view?[]:[
      ...column('union_eyes_runtime','SELECT',columns),...column('union_eyes_runtime','INSERT',columns),
      ...column('union_eyes_system','SELECT',columns),
      ...(table==='ue_decision_proof_attempt_events'?column('union_eyes_system','INSERT',columns):[]),
      ...(table==='ue_decision_proof_recovery_attempts'?column('union_eyes_system','UPDATE',PROOF_RECOVERY_SYSTEM_TRANSITIONS):[]),
      ...(PROOF_RECOVERY_READER_COLUMNS[table]?column(PROOF_RECOVERY_READER,'SELECT',PROOF_RECOVERY_READER_COLUMNS[table]):[]),
      ...(exitColumns?column(EXIT_CATALOGUE_READER,'SELECT',exitColumns(table)):[]),
    ]
    if(!Array.isArray(row.column_acl)||sortedAcl(row.column_acl)!==sortedAcl(expectedColumns)) failures.push('exact recovery column ACL required: '+table)
    if(view) {
      if(JSON.stringify((row.reloptions as string[]|null)?.slice().sort())!==JSON.stringify(['security_barrier=true','security_invoker=true'])
        || typeof row.definition!=='string' || normalizeView(row.definition)!==normalizeView(PROOF_RECOVERY_INVENTORY_DEFINITION))
        failures.push('exact invoker/barrier redacted recovery view required')
      if(!Array.isArray(row.policies)||row.policies.length!==0) failures.push('unexpected view policy')
    } else {
      if(row.relrowsecurity!==true||row.relforcerowsecurity!==true||row.reloptions!==null||row.definition!==null) failures.push('forced recovery RLS required: '+table)
      if(!Array.isArray(row.policies)) failures.push('recovery policy catalogue required: '+table)
      else policies.push(...row.policies as CurrentPolicyDescriptor[])
    }
  }
  const scope=PROOF_RECOVERY_TABLES.map(table=>`public.${table}`)
  const source=context?.policies?.filter(row=>scope.includes(`${row.schema}.${row.table}`))
  if(source && PROOF_RECOVERY_TABLES.every(table=>source.some(row=>row.table===table))) failures.push(...completePolicySourceViolations(source,policies,scope))
  else failures.push('independently bound complete recovery policy source required')
  return failures
}
