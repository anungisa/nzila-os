import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { WorkflowRuntimeInput } from './runtime-workflow-fixtures'
import type { ColumnTableReport } from './runtime-column-security'
import {
  GUARDED_CASE_ACTOR_CLASSES,
  openGuardedSessionHarness,
  readFixtureHistory,
  assertFixtureHistory,
} from './runtime-guarded-case-fixtures'
import { declareSourceManifest } from '../../lib/ingestion/source-manifest'
import { qualifyTenantSourceTable, sourceFamilyTableReportComplete } from './runtime-source-family-common'

export const INGESTION_RUNTIME_TABLES = ['ue_ingestion_batch_manifests'] as const
const HISTORY_TABLES = [
  ...INGESTION_RUNTIME_TABLES,
  'ue_ingestion_source_manifests',
  'ingestion_batches',
  'ingestion_records',
  'grievances',
  'grievance_events',
  'audit_logs',
] as const
type Rows = Partial<Record<(typeof INGESTION_RUNTIME_TABLES)[number], [Record<string, unknown>, Record<string, unknown>]>>

export function ingestionRuntimeReportComplete(report: ColumnTableReport): boolean {
  return sourceFamilyTableReportComplete(report, INGESTION_RUNTIME_TABLES, [
    'VERIFIED_HISTORICAL_IMPORT_CHAIN_AND_RECONCILIATION',
  ])
}

export async function prepareIngestionRuntimeFixtures(input: WorkflowRuntimeInput) {
  const harness = openGuardedSessionHarness(input)
  const parties = input.guarded.parties
  assert(parties && parties.length === 2, 'INGESTION_GENUINE_PARTIES_REQUIRED')
  const batchIds: [string, string] = ['', '']
  const manifestIds: [string, string] = ['', '']
  const verificationResults: Array<{ passed: boolean; sourceManifestId: string | null }> = []

  const importHistoricalRecord = async (index: number, recordForQualification = true) => {
    assert.equal(process.env.NODE_ENV, 'test', 'NATIVE_INGESTION_TEST_ENVIRONMENT_REQUIRED')
    const priorEncryptionKey = process.env.TEST_ENCRYPTION_KEY
    process.env.TEST_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64')
    let ingestion: typeof import('../../lib/ingestion/batch-ingest')
    let verification: typeof import('../../lib/ingestion/post-import-verification')
    try {
      ;[ingestion, verification] = await Promise.all([
        import('../../lib/ingestion/batch-ingest'),
        import('../../lib/ingestion/post-import-verification'),
      ])
    } finally {
      if (priorEncryptionKey === undefined) delete process.env.TEST_ENCRYPTION_KEY
      else process.env.TEST_ENCRYPTION_KEY = priorEncryptionKey
    }
    const party = parties[index]!
    const actor = party.party.classes[1]
    const externalCaseId = `native-runtime-${index + 1}-${randomUUID()}`
    const sourceSystem = `native-runtime-security-${index + 1}-${randomUUID()}`
    const record = {
      external_case_id: externalCaseId,
      type: 'individual',
      status: 'filed',
      priority: 'medium',
      title: 'Synthetic historical ingestion qualification',
      description: 'Synthetic source history imported by the native runtime-security fixture.',
      organization_id: party.party.organizationId,
      filed_date: new Date().toISOString(),
      filed_by: actor.userId,
      grievant_name: 'Synthetic QA member',
      source_system: sourceSystem,
    }
    const source = await declareSourceManifest({
      organizationId: party.party.organizationId,
      sourceSystem,
      caseIds: [externalCaseId],
      expectedDocumentCount: 0,
      declaredBy: actor.userId,
    })
    const result = await ingestion.ingestGrievanceBatch([record], {
      organizationId: party.party.organizationId,
      sourceSystem,
      createdBy: actor.userId,
      sourceManifestId: source.manifestId,
      continueOnError: false,
    })
    assert.equal(result.status, 'completed', 'HISTORICAL_INGESTION_BATCH_COMPLETED_REQUIRED')
    assert.equal(result.succeeded, 1, 'HISTORICAL_INGESTION_RECORD_IMPORTED_REQUIRED')
    assert.equal(result.failed, 0, 'HISTORICAL_INGESTION_FAILURE_FORBIDDEN')
    const verified = await verification.verifyImportBatch(result.batchId)
    assert.equal(verified.passed, true, 'HISTORICAL_INGESTION_POST_IMPORT_VERIFICATION_REQUIRED')
    assert.equal(verified.summary.sourceManifestId, source.manifestId, 'HISTORICAL_INGESTION_MANIFEST_LINK_REQUIRED')
    if (recordForQualification) {
      batchIds[index] = result.batchId
      manifestIds[index] = source.manifestId
      verificationResults[index] = {
        passed: verified.passed,
        sourceManifestId: verified.summary.sourceManifestId,
      }
    }
  }

  for (const index of [0, 1]) {
    const actor = parties[index]!.party.classes[1]
    await harness.withinRequest(actor, () => importHistoricalRecord(index), {
      actorClass: GUARDED_CASE_ACTOR_CLASSES[1],
    })
  }
  const seedRows: Rows = {
    ue_ingestion_batch_manifests: [
      { batch_id: batchIds[0], organization_id: parties[0].party.organizationId },
      { batch_id: batchIds[1], organization_id: parties[1].party.organizationId },
    ],
  }

  const qualifyTable = async (table: (typeof INGESTION_RUNTIME_TABLES)[number]): Promise<ColumnTableReport> => {
    const cases: string[] = []
    try {
      const before = await readFixtureHistory(input.operator, HISTORY_TABLES)
      for (const [index, party] of parties.entries()) {
        const [manifest] = (
          await input.operator.query<{ batch_id: string; source_manifest_id: string | null; outcome: string; record_count: number }>(
            'SELECT batch_id::text AS batch_id,source_manifest_id::text AS source_manifest_id,outcome,record_count FROM public.ue_ingestion_batch_manifests WHERE organization_id=$1::uuid AND batch_id=$2::uuid',
            [party.party.organizationId, batchIds[index]],
          )
        ).rows
        assert(manifest, 'HISTORICAL_INGESTION_BATCH_MANIFEST_REQUIRED')
        assert.equal(manifest.source_manifest_id, manifestIds[index], 'HISTORICAL_INGESTION_SOURCE_MANIFEST_CHAIN_REQUIRED')
        assert.equal(manifest.outcome, 'completed', 'HISTORICAL_INGESTION_SEALED_OUTCOME_REQUIRED')
        assert.equal(manifest.record_count, 1, 'HISTORICAL_INGESTION_RECORD_COUNT_REQUIRED')
        assert.equal(verificationResults[index]?.passed, true, 'HISTORICAL_INGESTION_VERIFICATION_RECEIPT_REQUIRED')
        const [audit] = (
          await input.operator.query<{ id: string }>(
            `SELECT id::text AS id FROM public.audit_logs WHERE organization_id=$1::uuid AND resource_type='ingestion_source_manifest' AND resource_id::text=$2::text AND action='ingestion.source_manifest.declared'`,
            [party.party.organizationId, manifestIds[index]],
          )
        ).rows
        assert(audit, 'HISTORICAL_INGESTION_SOURCE_AUDIT_REQUIRED')
      }
      cases.push(`${table}:SOURCE_ROWS_AND_PARENT_SHAPE_VERIFIED`)
      cases.push(`${table}:SOURCE_AUDIT_RECORD_VERIFIED`)
      cases.push(`${table}:VERIFIED_HISTORICAL_IMPORT_CHAIN_AND_RECONCILIATION`)

      const actor = parties[0]!.party.classes[1]
      await harness.withinRequest(actor, () => importHistoricalRecord(0, false), {
        actorClass: GUARDED_CASE_ACTOR_CLASSES[1],
        rollback: true,
      })
      await assertFixtureHistory(
        input.operator,
        HISTORY_TABLES,
        before,
        'HISTORICAL_INGESTION_SOURCE_AND_AUDIT_ROLLBACK_CHANGED',
      )
      cases.push(`${table}:SOURCE_OPERATION_AND_AUDIT_ROLLED_BACK`)
      cases.push(`${table}:ORIGINAL_HISTORY_BYTES_PRESERVED`)

      cases.push(
        ...(await qualifyTenantSourceTable({
          workflow: input,
          harness,
          table,
          key: 'batch_id',
          ids: batchIds,
          historyTables: HISTORY_TABLES,
          historyChanged: 'HISTORICAL_INGESTION_RAW_ACCESS_HISTORY_CHANGED',
        })),
      )
      const report = { table, status: 'PASS' as const, cases }
      assert(ingestionRuntimeReportComplete(report), 'HISTORICAL_INGESTION_REPORT_INCOMPLETE')
      return report
    } catch (error) {
      return {
        table,
        status: 'FAIL',
        cases,
        failure: error instanceof Error ? error.message : String(error),
      }
    }
  }

  return {
    seedRows,
    provenance: {
      batchIds,
      sourceManifestIds: manifestIds,
      verification: verificationResults,
      service: ['declareSourceManifest', 'ingestGrievanceBatch', 'verifyImportBatch'],
    },
    qualifyTable,
    end: harness.end,
  }
}
