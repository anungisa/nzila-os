import { branchReportingSnapshots } from '../../db/schema/branch-reporting-schema'
import { CANONICAL_BOOTSTRAP_ROLES } from './execution-roles'
import { documentCopyCustody, documentCopyBindings } from '../../db/schema/document-copy-custody-schema'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { is } from 'drizzle-orm'
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core'
import * as schema from '../../db/schema'
import { storageAuthorityManifest } from '../../db/rls-storage-authority'
import { registeredSecurityCompanions } from '../../db/auth/security-companions'
import { assertSecurityCompanionRegistration } from '../../../../tooling/scripts/lib/union-eyes-security-companion-contract'
import { projectCurrentCompilerSecurity } from '../../../../tooling/scripts/lib/union-eyes-current-security-contract'
import { policySourceInputs } from '../../../../tooling/scripts/lib/union-eyes-policy-source-contract'
import { compileInstitutionExitAuthorityForTables } from '../../db/auth/institution-exit-source-contract'
import { EXIT_LIFECYCLE_DECLARATIONS } from '../../db/schema/institution-exit-lifecycle-schema'
import { retentionPrimaryDispositions } from '../../db/schema/retention-primary-disposition-schema'
import { privacyNoticeDeliveries } from '../../db/schema/privacy-notice-delivery-schema'
import { sourceForeignKeyColumns } from './foreign-key-groups'

// This checks source composition and constructor inputs only. It does not
// substitute Drizzle declarations for the full Django/current canonical plan.
const declarations = [...new Set((Object.values(schema) as unknown[]).filter((value): value is PgTable => is(value, PgTable)))]
const declaredTables = declarations.map(table => {
  const config = getTableConfig(table)
  return { name: config.schema && config.schema !== 'public' ? `${config.schema}.${config.name}` : config.name,
    columns: config.columns.map(column => ({ name: column.name, type: column.getSQLType(), notNull: column.notNull })),
    foreignKeys: config.foreignKeys.flatMap(key => {
      const reference = key.reference(), parent = getTableConfig(reference.foreignTable)
      const name = parent.schema && parent.schema !== 'public' ? `${parent.schema}.${parent.name}` : parent.name
      return sourceForeignKeyColumns(reference.columns.map(column => column.name), reference.foreignColumns.map(column => column.name), name)
    }) }
})
// Only unchanged Python-owner geometry is reused as a bounded source fixture.
// Each owning source file must still match its recorded digest. This is not a
// regenerated or admitted canonical plan and is never written back as one.
const repo = fileURLToPath(new URL('../../../../', import.meta.url))
const retained = JSON.parse(readFileSync(repo + 'docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json', 'utf8')) as {
  tables: Array<{name:string;source:string;sourceDigest:string;columns:Array<{name:string;type:string;notNull:boolean}>}>
}
const pythonOwners = retained.tables.filter(table => table.source.endsWith('.py'))
for (const table of pythonOwners) {
  const current = createHash('sha256').update(readFileSync(repo + table.source)).digest('hex')
  if (current !== table.sourceDigest) throw Error('UNCHANGED_PYTHON_GEOMETRY_FIXTURE_REQUIRED:' + table.name)
}
const pythonNames = new Set(pythonOwners.map(table=>table.name))
const tables = [...declaredTables.filter(table=>!pythonNames.has(table.name)),...pythonOwners]
const selected = new Set(['instrument-current-approval', 'adopted-critical-instrument', 'tenant-exit-current', 'private-author-transition', 'nar-signing-current', 'privacy-notice-delivery', 'institution-exit-lifecycle', 'retention-primary-disposition', 'document-copy-custody', 'branch-reporting'])

describe('implementation package canonical source integration', () => {
  it('exports each new declared store once with a canonical storage disposition and real parent foreign keys', () => {
    for (const declaration of [...EXIT_LIFECYCLE_DECLARATIONS, privacyNoticeDeliveries, retentionPrimaryDispositions, documentCopyCustody, documentCopyBindings, branchReportingSnapshots]) {
      const config = getTableConfig(declaration)
      expect(tables.filter(table => table.name === config.name)).toHaveLength(1)
      expect(storageAuthorityManifest.filter(entry => entry.table === config.name)).toHaveLength(1)
      expect(config.foreignKeys.length).toBeGreaterThan(0)
    }
  })
  it('registers all ten integrated source producers with distinct verified function families', async () => {
    const registry = registeredSecurityCompanions(tables).filter(entry => selected.has(entry.id))
    expect(registry.map(entry => entry.id).sort()).toEqual([...selected].sort())
    const projection = await assertSecurityCompanionRegistration(tables, registry.map(entry => entry.compile()), registry)
    expect(projection.every(entry => entry.functions.length > 0)).toBe(true)
    for (const {functions} of projection) for (const fn of functions) {
      expect(CANONICAL_BOOTSTRAP_ROLES, `constructor provisions owner of ${fn.signature}`).toContain(fn.owner)
      expect(fn.executeAcl.some(grant=>grant.role === 'PUBLIC'), `no public execute on ${fn.signature}`).toBe(false)
      expect(fn.executeAcl.some(grant=>grant.grantable), `no delegated execute on ${fn.signature}`).toBe(false)
    }
  })
  it('projects static source-bound policies including the institution scope without target-driven nested policy DDL', async () => {
    const registry = registeredSecurityCompanions(tables).filter(entry => selected.has(entry.id))
    const scope = [...new Set(registry.flatMap(entry => entry.policyTables ?? []))].sort()
    const inputs = await policySourceInputs(registry.map(entry => entry.compile()), scope, tables)
    expect(inputs.scope).toEqual(scope)
    expect(inputs.policies.some(policy => policy.name === 'ue_exit_catalogue_scope')).toBe(true)
    expect(inputs.policies.some(policy => policy.table === 'ue_privacy_notice_deliveries')).toBe(true)
  })
  it('leaves new table geometry to canonical declarations and grants no whole-table capture SELECT', async () => {
    const program = compileInstitutionExitAuthorityForTables(tables)
    expect(program).not.toMatch(/CREATE TABLE public\.ue_tenant_exit_/)
    const prerequisites = registeredSecurityCompanions(tables).filter(entry=>['instrument-current-approval','tenant-exit-current'].includes(entry.id)).map(entry=>entry.compile())
    const projection = await projectCurrentCompilerSecurity([...prerequisites,program])
    expect(projection.tableGrants.filter(grant => grant.role === 'nzila_auth_exit_catalogue_reader' && grant.privileges.includes('SELECT') && grant.table !== 'ue_tenant_exit_source_freezes')).toEqual([])
    expect(projection.columnGrants.some(grant => grant.role === 'nzila_auth_exit_catalogue_reader')).toBe(true)
    const auditColumns = projection.columnGrants.find(grant=>grant.schema==='public' && grant.table==='audit_logs' && grant.role==='nzila_auth_exit_closure_executor' && grant.privilege==='SELECT')
    expect(auditColumns?.columns, 'exact MVCC attribute needed for transaction-coupled closure audit').toContain('xmin')
    expect(projection.tableGrants.some(grant=>grant.schema==='public' && grant.table==='audit_logs' && grant.role==='nzila_auth_exit_closure_executor' && grant.privileges.includes('SELECT'))).toBe(false)
  })
  it('refuses source descriptor ambiguity and scopes nullable organization partitions by exact organization', () => {
    const nullable = [{ name: 'synthetic_nullable', columns: [{ name: 'organization_id', type: 'uuid', notNull: false }, { name: 'id', type: 'uuid', notNull: true }] }]
    const program = compileInstitutionExitAuthorityForTables(nullable)
    const policy = program.split('\n').find(line => line.startsWith('CREATE POLICY ue_exit_catalogue_scope ON public.synthetic_nullable '))
    expect(policy).toContain("synthetic_nullable.organization_id=NULLIF(current_setting('ue.exit_catalogue_org',true),'')::uuid")
    expect(policy).not.toContain('organization_id IS NULL')
    expect(() => compileInstitutionExitAuthorityForTables([...nullable, ...nullable])).toThrow('EXIT_CANONICAL_SOURCE_RELATION_REQUIRED')
    expect(() => compileInstitutionExitAuthorityForTables([{ name: 'synthetic; SELECT 1', columns: nullable[0].columns }])).toThrow('EXIT_CANONICAL_SOURCE_RELATION_REQUIRED')
  })
  it('preserves canonical ownership FK descriptors through the registered companion adapter', () => {
    const input = [...tables,
      { name: 'synthetic_parent', columns: [{ name: 'id', type: 'uuid', notNull: true }, { name: 'organization_id', type: 'uuid', notNull: true }], foreignKeys: [] },
      { name: 'synthetic_child', columns: [{ name: 'id', type: 'uuid', notNull: true }, { name: 'parent_id', type: 'uuid', notNull: true }], foreignKeys: [{ column: 'parent_id', table: 'synthetic_parent', referencedColumn: 'id' }] },
    ]
    const companion = registeredSecurityCompanions(input).find(entry => entry.id === 'institution-exit-lifecycle')!
    expect(companion.compile()).toBe(compileInstitutionExitAuthorityForTables(input))
    expect(companion.policyTables).toContain('public.synthetic_child')
    expect(companion.compile()).toContain('exit_parent_0.id=source.parent_id')
  })
})
