import { DECISION_PROOF_OBLIGATION_COLUMNS as columns, DECISION_PROOF_OBLIGATION_TABLE as table } from '../rls-storage-authority/decision-proof-obligations'
import { EXIT_CATALOGUE_READER, EXIT_CLOSURE_EXECUTOR, EXIT_CLOSURE_PROOF_CENSUS_COLUMNS, type ExitCatalogueColumns } from './institution-exit-composition'
import { compileBusinessSessionPolicy } from './business-session-policy'
import { PROOF_RECOVERY_ORIGINAL_METADATA_COLUMNS, PROOF_RECOVERY_ORIGINAL_SYSTEM_COLUMNS } from './decision-proof-recovery-storage'
import { PROOF_RECOVERY_READER, PROOF_RECOVERY_READER_COLUMNS } from './decision-proof-recovery-authority'

const relation = `public.${table}`
export const DECISION_PROOF_OBLIGATION_SCOPE = [relation]

export const DECISION_PROOF_OBLIGATION_PRODUCER_PREDICATE = `
    organization_id::text = nullif(current_setting('app.current_org_id', true), '')
    AND actor_id = nullif(current_setting('app.current_user_id', true), '')
    AND EXISTS (SELECT 1 FROM public.claims c WHERE c.claim_id = ${table}.claim_id
      AND c.organization_id = ${table}.organization_id
      AND public.ue_case_domain_row_current(c.xmin)
      AND CASE ${table}.operation
        WHEN 'intake' THEN c.status::text = 'submitted' AND c.metadata->'decision_proof' = ${table}.envelope
        WHEN 'escalation' THEN c.status::text = 'resolved' AND c.resolution_outcome = 'escalated_to_grievance'
          AND c.metadata->'escalationDecisionProof' = ${table}.envelope
        ELSE false END)`

/** Install after case-domain declares the same-transaction parent predicate. */
export function compileDecisionProofObligationPolicies(): string {
  return [
    `CREATE POLICY ue_decision_proof_obligation_producer ON ${relation}
  FOR INSERT TO union_eyes_runtime WITH CHECK (${DECISION_PROOF_OBLIGATION_PRODUCER_PREDICATE});`,
    `CREATE POLICY ue_decision_proof_obligation_worker_read ON ${relation}
  FOR SELECT TO union_eyes_system USING (true);`,
    `CREATE POLICY ue_decision_proof_obligation_worker_transition ON ${relation}
  FOR UPDATE TO union_eyes_system USING (true) WITH CHECK (true);`,
    compileBusinessSessionPolicy(table),
  ].join('\n')
}

export const DECISION_PROOF_OBLIGATION_CATALOG_QUERY = `SELECT
  pg_get_userbyid(c.relowner) AS owner, c.relrowsecurity AND c.relforcerowsecurity AS forced,
  COALESCE((SELECT jsonb_agg(ARRAY[pg_get_userbyid(a.grantee),a.privilege_type])
    FROM aclexplode(COALESCE(c.relacl,acldefault('r',c.relowner))) a
    WHERE a.grantee<>c.relowner OR a.grantor<>c.relowner OR a.is_grantable),'[]'::jsonb) AS table_acl,
  COALESCE((SELECT jsonb_agg(ARRAY[attr.attname::text,pg_get_userbyid(a.grantee),a.privilege_type,pg_get_userbyid(a.grantor),a.is_grantable::text])
    FROM pg_attribute attr CROSS JOIN LATERAL aclexplode(attr.attacl) a
    WHERE attr.attrelid=c.oid AND NOT attr.attisdropped),'[]'::jsonb) AS column_acl
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname='${table}' AND c.relkind='r'`

export function decisionProofObligationStorageViolations(rows: Record<string, unknown>[], recovery = false, exitColumns?: ExitCatalogueColumns): string[] {
  const row = rows[0]
  if (rows.length !== 1 || row.owner !== 'ue_v2_owner' || row.forced !== true)
    return ['Bounded decision proof store and forced RLS required']
  const grant = (role: string, privilege: string, names: readonly string[]) =>
    names.map(column => [column, role, privilege, 'ue_v2_owner', 'false'])
  const expected = [
    ...grant('union_eyes_runtime', 'INSERT', columns.runtimeInsert),
    ...grant('union_eyes_system', 'SELECT', columns.systemSelect),
    ...grant('union_eyes_system', 'UPDATE', columns.systemUpdate),
    ...(recovery ? [
      ...grant('union_eyes_runtime', 'SELECT', PROOF_RECOVERY_ORIGINAL_METADATA_COLUMNS),
      ...grant('union_eyes_system', 'SELECT', PROOF_RECOVERY_ORIGINAL_SYSTEM_COLUMNS),
      ...grant(PROOF_RECOVERY_READER, 'SELECT', PROOF_RECOVERY_READER_COLUMNS[table]),
    ] : []),
    ...(exitColumns ? [
      ...grant(EXIT_CATALOGUE_READER, 'SELECT', exitColumns(table)),
      ...grant(EXIT_CLOSURE_EXECUTOR, 'SELECT', EXIT_CLOSURE_PROOF_CENSUS_COLUMNS),
    ] : []),
  ]
  const sorted = (values: unknown[]) => values.map(value => JSON.stringify(value)).sort()
  return Array.isArray(row.table_acl) && row.table_acl.length === 0 && Array.isArray(row.column_acl)
    && JSON.stringify(sorted(row.column_acl)) === JSON.stringify(sorted(expected))
    ? [] : ['Exact decision proof column grants required; table grants refused']
}
