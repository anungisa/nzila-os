import { createHash } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { Database } from '@nzila/db'
import contract from './catalog-authority-contract.json'
import { admissionQueries, catalogContractDigest } from './catalog-admission-core.mjs'
import { assessCurrentCatalogAdmission } from './current-catalog-assessment.mjs'
import { canonicalAdmissionQueriesForMajor, canonicalCatalogContract, inspectCanonicalAuthCatalog } from './canonical-catalog-admission'
import { catalogSnapshotExecutor, compileCatalogSnapshot } from './catalog-admission-batch'
import { canonicalPostgresMajor, type CanonicalPostgresMajor } from '../../../../packages/db/src/auth-storage-authority/membership-semantics'

export const CATALOG_ADMISSION_PUBLIC_ERROR = 'catalog authority admission failed'

type QueryRow = Record<string, unknown>
type Execute = (statement: string) => Promise<QueryRow[]>

export type CatalogAdmissionReport = {
  ok: boolean
  applicationReady: false
  environment: string
  source: string
  violations: string[]
}

type AdmissionContext = { canonical: boolean; environment: string; postgresMajor?: CanonicalPostgresMajor }
type InFlightInspections = Map<string, Promise<CatalogAdmissionReport>>
type AssessedSnapshot = { digest: string; report: CatalogAdmissionReport }

// Next can bundle health and readiness separately. Share their running inspection
// within this process, rather than sending duplicate scans through the same pool.
// The fingerprint also separates independently packaged or corrupted contracts.
const inFlightKey = Symbol.for('nzila.union-eyes.catalog-admission.in-flight.v1')
// The catalogue is read from the database for every inspection. Judging those rows
// is a pure calculation that holds the event loop for seconds, so the verdict on the
// last snapshot is reused only for a byte-identical one. Any difference is judged anew.
const assessedKey = Symbol.for('nzila.union-eyes.catalog-admission.assessed.v1')
const inspectionGlobal = globalThis as typeof globalThis & {
  [inFlightKey]?: InFlightInspections
  [assessedKey]?: AssessedSnapshot
}
const contractFingerprint = catalogContractDigest({ legacy: contract, canonical: canonicalCatalogContract() })
export const CATALOG_POSTGRES_VERSION_QUERY = "SELECT pg_catalog.current_setting('server_version_num') AS server_version_num"

const copyReport = (report: CatalogAdmissionReport): CatalogAdmissionReport => ({ ...report, violations: [...report.violations] })

async function withPostgresMajor(execute: Execute, context: AdmissionContext): Promise<AdmissionContext> {
  if (!context.canonical || context.postgresMajor) return context
  const rows = await execute(CATALOG_POSTGRES_VERSION_QUERY)
  if (rows.length !== 1) throw new Error('Canonical PostgreSQL version inspection is incomplete')
  return { ...context, postgresMajor: canonicalPostgresMajor(rows[0].server_version_num) }
}

function appDatabaseExecutor(db: Database, canonical: boolean): Execute {
  if (canonical) return async statement => db.transaction(async tx => {
    // Purpose logins are NOINHERIT with SET-only membership. Enter only the
    // existing runtime role for these source-owned catalogue reads. SET LOCAL
    // and the read-only transaction prevent role leakage through the pool.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await tx.execute(sql.raw('SET LOCAL ROLE union_eyes_runtime') as any)
    // The complete metadata snapshot crosses PostgreSQL's JIT threshold. Compile-time
    // dominates this read; the transaction-local control preserves every query and row.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await tx.execute(sql.raw('SET LOCAL jit=off') as any)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await tx.execute(sql.raw(statement) as any)
    return Array.from(result as Iterable<QueryRow>)
  }, { accessMode: 'read only' })
  return async statement => {
    // Cast needed: the health pool and this module can resolve different drizzle copies.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await db.execute(sql.raw(statement) as any)
    return Array.from(result as Iterable<QueryRow>)
  }
}

/**
 * Read-only admission for the packaged application. The contract is bundled.
 * This does not open a raw driver, spawn a CLI, or change privileges.
 */
async function inspectCatalogAdmission(
  execute: Execute,
  context: AdmissionContext,
): Promise<CatalogAdmissionReport> {
  context = await withPostgresMajor(execute, context)
  const snapshots: Record<string, QueryRow[]> = {}
  for (const query of admissionQueries) {
    snapshots[query.name] = await execute(query.sql)
  }
  const report = assessCurrentCatalogAdmission(
    context.canonical ? canonicalCatalogContract() : contract,
    snapshots,
    context.environment,
  )
  if (context.canonical) {
    report.violations.push(...await inspectCanonicalAuthCatalog(execute, { postgresMajor: context.postgresMajor }))
    report.ok = report.violations.length === 0
  }
  return report
}

async function inspectCatalogAdmissionSnapshot(
  execute: Execute,
  capturedContext: AdmissionContext,
  assessmentIdentity?: string,
): Promise<CatalogAdmissionReport> {
  const context = await withPostgresMajor(execute, capturedContext)
  const statements = [
    ...admissionQueries.map(query => query.sql),
    ...(context.canonical ? canonicalAdmissionQueriesForMajor(context.postgresMajor) : []),
  ]
  const envelope = await execute(compileCatalogSnapshot(statements))
  const assess = () => inspectCatalogAdmission(catalogSnapshotExecutor(statements, envelope), context)
  if (assessmentIdentity === undefined) return assess()
  const digest = createHash('sha256')
    .update(JSON.stringify([assessmentIdentity, context, statements])).update(JSON.stringify(envelope)).digest('hex')
  const last = inspectionGlobal[assessedKey]
  if (last?.digest === digest) return copyReport(last.report)
  const report = await assess()
  inspectionGlobal[assessedKey] = { digest, report: copyReport(report) }
  return report
}

/** The same default snapshot pipeline, on one real caller-owned read transaction. No caller supplies a mode or witness. */
export function evaluateCatalogAdmissionSnapshot(execute: Execute): Promise<CatalogAdmissionReport> {
  return inspectCatalogAdmissionSnapshot(execute, {
    canonical: process.env.UE_CANONICAL_BOOTSTRAP_V2 === '1',
    environment: process.env.UE_ENVIRONMENT || process.env.NODE_ENV || 'unknown',
  })
}

/** Coalesce only an overlapping default inspection. No settled success or
 * failure is served without a new read; the next request inspects current privileges again.
 * Explicit executors can target another connection or transaction and never
 * participate in the process-wide default-database flight.
 */
export async function evaluateCatalogAdmission(execute?: Execute): Promise<CatalogAdmissionReport> {
  const context = {
    canonical: process.env.UE_CANONICAL_BOOTSTRAP_V2 === '1',
    environment: process.env.UE_ENVIRONMENT || process.env.NODE_ENV || 'unknown',
  }
  if (execute) return inspectCatalogAdmission(execute, context)

  const database = createHash('sha256').update(process.env.DATABASE_URL ?? '').digest('hex')
  const key = JSON.stringify([contractFingerprint, context, database, process.env.GITHUB_SHA ?? ''])
  const inspections = inspectionGlobal[inFlightKey] ??= new Map()
  let pending = inspections.get(key)
  if (!pending) {
    pending = import('@nzila/db')
      .then(({ withDisposableDatabase }) => withDisposableDatabase(database =>
        inspectCatalogAdmissionSnapshot(appDatabaseExecutor(database, context.canonical), context, key)))
      .finally(() => {
        if (inspections.get(key) === pending) inspections.delete(key)
      })
    inspections.set(key, pending)
  }
  const report = await pending
  // Keep one caller's diagnostics from mutating another caller's result.
  return copyReport(report)
}
