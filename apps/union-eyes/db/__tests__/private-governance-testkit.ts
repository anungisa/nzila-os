import { compileInstrumentApprovalInstallationSql } from '../auth/instrument-approval-authority'
/** Installs genuine source on an already-owned disposable canonical kernel fixture.
 * No missing table, authentication helper or accepted institutional fact is synthesized here.
 */
import { compilePrivateGovernanceAuthoritySql, PRIVATE_GOVERNANCE_CATALOG_QUERY, PRIVATE_GOVERNANCE_SCOPE,
  privateGovernanceAuthorityViolations } from '../auth/private-governance-authority'
interface FixtureDb {
  exec(sql: string): Promise<unknown>
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>
}
export async function installPrivateGovernanceFixture(db: FixtureDb): Promise<void> {
  for (const relation of PRIVATE_GOVERNANCE_SCOPE) {
    const found = await db.query<{ present: boolean }>('SELECT to_regclass($1) IS NOT NULL AS present', [relation])
    if (found.rows[0]?.present !== true) throw Error('Canonical fixture prerequisite absent: ' + relation)
    await db.exec(`ALTER TABLE ${relation} OWNER TO ue_v2_owner;ALTER TABLE ${relation} ENABLE ROW LEVEL SECURITY;ALTER TABLE ${relation} FORCE ROW LEVEL SECURITY`)
  }
  await db.exec(compilePrivateGovernanceAuthoritySql())
  await db.exec(compileInstrumentApprovalInstallationSql())
  const violations = privateGovernanceAuthorityViolations((await db.query(PRIVATE_GOVERNANCE_CATALOG_QUERY)).rows)
  if (violations.length) throw Error('Source-created private governance fixture differs: ' + violations.join('; '))
}
