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
import { recordApprovalDecision } from '../../lib/authority/store/mutations'
import { drizzleExecutor, kernelDeps } from '../../lib/authority/store/route-adapter'
import { persistAtomicAudit } from '../../lib/audit/atomic-audit'
import { appendInstrumentVersion, approveInstrumentVersion } from '../../lib/authority/store/governance-instruments'
import { DATA_CLASSES } from '../../lib/retention/data-classes'
import { INFORMATION_INVENTORY_KEY } from '../../lib/retention/information-inventory-contract'
import { RETENTION_SOURCE_CLASSES } from '../../lib/retention/retention-obligation-contract'
import { readInstitutionCatalogue } from '../../lib/tenant-exit/institution-catalogue'
import { OrganizationExportError } from '../../lib/tenant-exit/organization-export'
import { INSTITUTION_CLASSIFICATION_SCHEMA, type InstitutionClassification } from '../../lib/tenant-exit/institution-catalogue-contract'
import { EXIT_PORTABILITY_PREFIX } from '../../lib/tenant-exit/portability-contract'
import { authorizeTenantExit, exportTenantExit, proposeTenantExit, readTenantExitPart, verifyTenantExit } from '../../lib/tenant-exit/programme'
import { qualifyTenantSourceTable, sourceFamilyTableReportComplete } from './runtime-source-family-common'

export const TENANT_EXIT_RUNTIME_TABLES = [
  'ue_tenant_exit_programmes',
  'ue_tenant_exit_export_parts',
  'ue_tenant_exit_lifecycle_events',
] as const
const HISTORY_TABLES = [
  ...TENANT_EXIT_RUNTIME_TABLES,
  'ue_authority_approval_requests',
  'ue_authority_approval_decisions',
  'ue_authority_events',
  'audit_logs',
] as const
/** The one classified source: this party's preservation order, qualified before the exit freezes it. */
const PORTABLE_RELATION = 'ue_legal_holds'
const PORTABLE_COLUMNS: readonly string[] = ['id', 'reason', 'legal_authority']
const MAX_EXPORT_BATCHES = 10
type Rows = Partial<Record<(typeof TENANT_EXIT_RUNTIME_TABLES)[number], [Record<string, unknown>, Record<string, unknown>]>>

export function tenantExitRuntimeReportComplete(report: ColumnTableReport): boolean {
  return sourceFamilyTableReportComplete(report, TENANT_EXIT_RUNTIME_TABLES, [
    'KERNEL_APPROVAL_AND_SEALED_EXPORT_WORKFLOW_VERIFIED',
    'SEALED_PART_AUTHENTICATED_READBACK_VERIFIED',
  ])
}

export async function prepareTenantExitRuntimeFixtures(input: WorkflowRuntimeInput) {
  const harness = openGuardedSessionHarness(input)
  const parties = input.guarded.parties
  assert(parties && parties.length === 2, 'TENANT_EXIT_GENUINE_PARTIES_REQUIRED')
  const programmeIds: [string, string] = ['', '']
  const approvalRequestIds: [string, string] = ['', '']
  const partIds: [string, string] = ['', '']
  const checkpointIds: [string, string] = ['', '']
  const rollbackProved = new Set<(typeof TENANT_EXIT_RUNTIME_TABLES)[number]>()

  const propose = async (index: number, rollback = false) => {
    const party = parties[index]!
    const proposer = party.party.classes[1]
    return harness.withinRequest(
      proposer,
      (tx) =>
        proposeTenantExit(tx, { organizationId: party.party.organizationId, userId: proposer.userId }, {
          operationId: randomUUID(),
          reason: 'Synthetic tenant-exit qualification programme only.',
          effectiveAt: new Date().toISOString(),
          namedApproverIds: party.party.executives.slice(1).map((actor) => actor.userId),
        }),
      { actorClass: GUARDED_CASE_ACTOR_CLASSES[1], rollback },
    )
  }

  /** Real kernel adoption: the author drafts, other officers approve, and only then does the version bind. An exit
   *  classification needs two of them; an ordinary policy is settled by one. */
  const adopt = async (index: number, key: string, content: unknown, approverCount: 1 | 2) => {
    const { organizationId, executives } = parties[index]!.party
    const author = executives[0]
    const approvers = executives.slice(1, 1 + approverCount)
    assert.equal(approvers.length, approverCount, 'TENANT_EXIT_INDEPENDENT_APPROVERS_REQUIRED')
    const version = await harness.withinRequest(author, (tx) =>
      appendInstrumentVersion(drizzleExecutor(tx), kernelDeps, {
        organizationId, authorUserId: author.userId, kind: 'policy', key, content, approval: 'kernel',
        namedApproverIds: approvers.map((actor) => actor.userId),
        sourceInstrument: 'Synthetic native fixture instrument; no institution adopted it.',
      }, (entry) => persistAtomicAudit(tx, entry)))
    assert(version.approvalRequestId, 'TENANT_EXIT_INSTRUMENT_KERNEL_APPROVAL_REQUIRED')
    for (const approver of approvers)
      await harness.withinRequest(approver, (tx) =>
        recordApprovalDecision(drizzleExecutor(tx), kernelDeps, {
          organizationId, approvalRequestId: version.approvalRequestId!, approverUserId: approver.userId, decision: 'approved',
        }))
    await harness.withinRequest(author, (tx) =>
      approveInstrumentVersion(drizzleExecutor(tx), kernelDeps, {
        organizationId, actorUserId: author.userId, kind: 'policy', key, versionId: version.versionId, approval: 'kernel',
      }, (entry) => persistAtomicAudit(tx, entry)))
    return version
  }

  /** The export reads only what an adopted classification names, so every relation and column is accounted for. */
  const adoptClassification = async (index: number, programmeId: string) => {
    const party = parties[index]!
    const { organizationId } = party.party
    const proposer = party.party.classes[1]
    const inventory = await adopt(index, INFORMATION_INVENTORY_KEY, {
      schema: 'ue.information-inventory.v1', organizationId, basis: 'Synthetic native fixture continuity inventory',
      controllerReference: 'fixture-controller',
      classes: DATA_CLASSES.map((entry) => ({
        dataClass: entry.id, purposes: ['Institutional continuity'], retentionBasis: 'Synthetic fixture; no disposal or provider verification',
        copies: [{ copyId: randomUUID(), systemId: 'synthetic-primary', locatorReference: `fixture:${entry.id}`, kind: 'primary',
          classification: 'restricted', custody: 'institution', obligationReference: 'fixture:retention',
          evidenceReference: 'fixture:inventory', evidenceSha256: 'a'.repeat(64) }],
      })),
    }, 1)
    const catalogue = await harness.withinRequest(proposer, (tx) => readInstitutionCatalogue(drizzleExecutor(tx)), {
      actorClass: GUARDED_CASE_ACTOR_CLASSES[1],
    })
    const now = Date.now()
    const plan: InstitutionClassification = {
      schema: INSTITUTION_CLASSIFICATION_SCHEMA, state: 'active', organizationId, programmeId, capturePrincipalId: proposer.userId,
      purpose: 'institutional_successor', recipientId: 'synthetic-recipient', destinationId: 'synthetic-destination',
      transferOperationId: randomUUID(), recipientEncryption: { algorithm: 'RSA-OAEP-256', sha256: 'a'.repeat(64) },
      informationInventory: { versionId: inventory.versionId, contentSha256: inventory.contentSha256 },
      catalogueSha256: catalogue.catalogueSha256, validFrom: now - 1000, expiresAt: now + 3_600_000, documents: [],
      relations: catalogue.relations.map((relation) => {
        const portable = relation.relation === PORTABLE_RELATION
        return {
          relation: relation.relation, shapeSha256: relation.shapeSha256,
          dataClass: RETENTION_SOURCE_CLASSES[relation.relation] ?? 'governance_shared',
          disposition: portable ? 'portable' as const : 'retained' as const,
          authorityReference: 'Synthetic native fixture disclosure and retention authority',
          organizationColumn: portable ? 'organization_id' : null, keyColumn: portable ? 'id' : null,
          ...(portable ? { keyColumns: ['id'], ownershipPath: [...(relation.ownershipPath ?? [])] } : {}),
          columns: relation.columns.map((column) => ({
            column: column.name,
            handling: portable && PORTABLE_COLUMNS.includes(column.name) ? 'scalar' as const : 'withhold' as const,
          })),
        }
      }),
      sourceInstrument: 'Synthetic native fixture institution catalogue classification',
    }
    await adopt(index, EXIT_PORTABILITY_PREFIX + programmeId, plan, 2)
  }

  for (const [index, party] of parties.entries()) {
    if (index === 0) {
      const beforeProposal = await readFixtureHistory(input.operator, HISTORY_TABLES)
      await propose(index, true)
      await assertFixtureHistory(
        input.operator,
        HISTORY_TABLES,
        beforeProposal,
        'TENANT_EXIT_PROPOSAL_AND_AUDIT_ROLLBACK_CHANGED',
      )
      rollbackProved.add('ue_tenant_exit_programmes')
    }

    const proposed = await propose(index)
    assert.equal(proposed.replayed, false, 'TENANT_EXIT_FRESH_PROPOSAL_REQUIRED')
    programmeIds[index] = proposed.programme.id
    approvalRequestIds[index] = proposed.programme.approval_request_id
    for (const approver of party.party.executives.slice(1)) {
      await harness.within(approver, (_tx, exec) =>
        recordApprovalDecision(exec, kernelDeps, {
          organizationId: party.party.organizationId,
          approvalRequestId: proposed.programme.approval_request_id,
          approverUserId: approver.userId,
          decision: 'approved',
          rationale: 'Synthetic native fixture approval; no production tenant decision.',
        }),
      )
    }

    const proposer = party.party.classes[1]
    const actor = { organizationId: party.party.organizationId, userId: proposer.userId }
    if (index === 0) {
      // Approval of the programme alone never releases content.
      const beforeUnclassified = await readFixtureHistory(input.operator, HISTORY_TABLES)
      await assert.rejects(
        harness.withinRequest(proposer, async (tx) => {
          await authorizeTenantExit(tx, actor, proposed.programme.id)
          await exportTenantExit(tx, actor, proposed.programme.id)
        }, { actorClass: GUARDED_CASE_ACTOR_CLASSES[1], rollback: true }),
        (error: unknown) => error instanceof OrganizationExportError && error.code === 'export_classification_unavailable',
      )
      await assertFixtureHistory(input.operator, HISTORY_TABLES, beforeUnclassified, 'TENANT_EXIT_UNCLASSIFIED_EXPORT_CHANGED_SOURCE')
    }
    await adoptClassification(index, proposed.programme.id)
    if (index === 0) {
      const beforeExport = await readFixtureHistory(input.operator, HISTORY_TABLES)
      await harness.withinRequest(
        proposer,
        async (tx) => {
          await authorizeTenantExit(tx, { organizationId: party.party.organizationId, userId: proposer.userId }, proposed.programme.id)
          await exportTenantExit(tx, { organizationId: party.party.organizationId, userId: proposer.userId }, proposed.programme.id)
        },
        { actorClass: GUARDED_CASE_ACTOR_CLASSES[1], rollback: true },
      )
      await assertFixtureHistory(
        input.operator,
        HISTORY_TABLES,
        beforeExport,
        'TENANT_EXIT_EXPORT_PARTS_AND_AUDIT_ROLLBACK_CHANGED',
      )
      rollbackProved.add('ue_tenant_exit_export_parts')
      rollbackProved.add('ue_tenant_exit_lifecycle_events')
    }

    await harness.withinRequest(
      proposer,
      (tx) => authorizeTenantExit(tx, { organizationId: party.party.organizationId, userId: proposer.userId }, proposed.programme.id),
      { actorClass: GUARDED_CASE_ACTOR_CLASSES[1] },
    )
    let phase = 'authorized'
    for (let batch = 0; phase === 'authorized' && batch < MAX_EXPORT_BATCHES; batch++)
      phase = (await harness.withinRequest(proposer, (tx) => exportTenantExit(tx, actor, proposed.programme.id), {
        actorClass: GUARDED_CASE_ACTOR_CLASSES[1],
      })).phase
    const programme = await input.operator.query<{ id: string; phase: string; export_parts: number }>(
      'SELECT id::text AS id,phase,export_parts FROM public.ue_tenant_exit_programmes WHERE organization_id=$1::uuid AND id=$2::uuid',
      [party.party.organizationId, proposed.programme.id],
    )
    assert.equal(programme.rows.length, 1, 'TENANT_EXIT_PROGRAMME_SOURCE_REQUIRED')
    assert.equal(programme.rows[0]?.phase, 'exported', 'TENANT_EXIT_EXPORT_PHASE_REQUIRED')
    const parts = await input.operator.query<{ id: string; sequence: number; plaintext_sha256: string }>(
      'SELECT id::text AS id,sequence,plaintext_sha256 FROM public.ue_tenant_exit_export_parts WHERE organization_id=$1::uuid AND programme_id=$2::uuid ORDER BY sequence,id',
      [party.party.organizationId, proposed.programme.id],
    )
    assert(parts.rows.length > 0, 'TENANT_EXIT_EXPORT_PART_SOURCE_REQUIRED')
    assert.equal(programme.rows[0]?.export_parts, parts.rows.length, 'TENANT_EXIT_EXPORT_PART_COUNT_MISMATCH')
    partIds[index] = parts.rows[0]!.id
    // One row per tenant is the subject; every other checkpoint stays in the byte-exact history.
    const [checkpoint] = (await input.operator.query<{ id: string }>(
      `SELECT id::text AS id FROM public.ue_tenant_exit_lifecycle_events WHERE organization_id=$1::uuid AND programme_id=$2::uuid AND event_type='capture_checkpoint' ORDER BY created_at,id LIMIT 1`,
      [party.party.organizationId, proposed.programme.id],
    )).rows
    assert(checkpoint, 'TENANT_EXIT_CAPTURE_CHECKPOINT_REQUIRED')
    checkpointIds[index] = checkpoint.id
    // Administering the programme never releases a part's content; only the sealed set as a whole can be reconciled.
    await assert.rejects(
      harness.withinRequest(proposer, (tx) => readTenantExitPart(tx, actor, proposed.programme.id, parts.rows[0]!.sequence), {
        actorClass: GUARDED_CASE_ACTOR_CLASSES[1],
      }),
      (error: unknown) => error instanceof OrganizationExportError && error.code === 'export_classification_unavailable',
    )
    const verified = await harness.withinRequest(proposer, (tx) => verifyTenantExit(tx, actor, proposed.programme.id), {
      actorClass: GUARDED_CASE_ACTOR_CLASSES[1],
    })
    assert.deepEqual(
      verified.export && { parts: verified.export.parts, partsVerified: verified.export.partsVerified,
        manifestBound: verified.export.manifestBound, manifestMatchesParts: verified.export.manifestMatchesParts,
        contentBound: verified.export.contentBound },
      { parts: parts.rows.length, partsVerified: parts.rows.length, manifestBound: true, manifestMatchesParts: true, contentBound: true },
      'TENANT_EXIT_SEALED_PART_AUTHENTICATED_READBACK_REQUIRED',
    )
    assert.equal(verified.disposalAuthorizedNow, false, 'TENANT_EXIT_DISPOSAL_NEVER_IMPLIED')
  }

  assert.equal(rollbackProved.size, TENANT_EXIT_RUNTIME_TABLES.length, 'TENANT_EXIT_ALL_SOURCE_ROLLBACKS_REQUIRED')
  const seedRows: Rows = {
    ue_tenant_exit_programmes: [
      { id: programmeIds[0], organization_id: parties[0].party.organizationId },
      { id: programmeIds[1], organization_id: parties[1].party.organizationId },
    ],
    ue_tenant_exit_export_parts: [
      { id: partIds[0], organization_id: parties[0].party.organizationId },
      { id: partIds[1], organization_id: parties[1].party.organizationId },
    ],
    ue_tenant_exit_lifecycle_events: [
      { id: checkpointIds[0], organization_id: parties[0].party.organizationId },
      { id: checkpointIds[1], organization_id: parties[1].party.organizationId },
    ],
  }

  const qualifyTable = async (
    table: (typeof TENANT_EXIT_RUNTIME_TABLES)[number],
  ): Promise<ColumnTableReport> => {
    const cases: string[] = []
    try {
      for (const [index, party] of parties.entries()) {
        const [row] = (
          await input.operator.query<{ id: string }>(
            `SELECT id::text AS id FROM public."${table}" WHERE organization_id=$1::uuid AND id=$2::uuid`,
            [party.party.organizationId, seedRows[table]![index]!.id],
          )
        ).rows
        assert(row, 'TENANT_EXIT_SOURCE_ROW_REQUIRED')
        // The sealed export is recorded against its capture checkpoint, never as an unqualified programme export.
        const [audit] = (
          await input.operator.query<{ id: string }>(
            `SELECT id::text AS id FROM public.audit_logs WHERE organization_id=$1::uuid AND resource_type='ue_tenant_exit_lifecycle_events' AND resource_id::text=$2::text AND action='tenant_exit.capture_checkpoint'`,
            [party.party.organizationId, checkpointIds[index]],
          )
        ).rows
        assert(audit, 'TENANT_EXIT_EXPORT_AUDIT_REQUIRED')
        const [approval] = (
          await input.operator.query<{ id: string }>(
            'SELECT id::text AS id FROM public.ue_authority_approval_requests WHERE organization_id=$1::uuid AND id=$2::uuid AND subject_type=$3 AND subject_id::text=$4::text',
            [party.party.organizationId, approvalRequestIds[index], 'tenant_exit', programmeIds[index]],
          )
        ).rows
        assert(approval, 'TENANT_EXIT_KERNEL_APPROVAL_REQUEST_REQUIRED')
      }
      cases.push(`${table}:SOURCE_ROWS_AND_PARENT_SHAPE_VERIFIED`)
      cases.push(`${table}:SOURCE_AUDIT_RECORD_VERIFIED`)
      cases.push(`${table}:KERNEL_APPROVAL_AND_SEALED_EXPORT_WORKFLOW_VERIFIED`)
      cases.push(`${table}:SEALED_PART_AUTHENTICATED_READBACK_VERIFIED`)
      assert(rollbackProved.has(table), 'TENANT_EXIT_SOURCE_OPERATION_ROLLBACK_REQUIRED')
      cases.push(`${table}:SOURCE_OPERATION_AND_AUDIT_ROLLED_BACK`)
      cases.push(`${table}:ORIGINAL_HISTORY_BYTES_PRESERVED`)

      cases.push(
        ...(await qualifyTenantSourceTable({
          workflow: input,
          harness,
          table,
          key: 'id',
          ids: seedRows[table]!.map((row) => String(row.id)) as [string, string],
          historyTables: HISTORY_TABLES,
          historyChanged: 'TENANT_EXIT_RAW_ACCESS_HISTORY_CHANGED',
        })),
      )
      const report = { table, status: 'PASS' as const, cases }
      assert(tenantExitRuntimeReportComplete(report), 'TENANT_EXIT_REPORT_INCOMPLETE')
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
      programmeIds,
      approvalRequestIds,
      exportPartIds: partIds,
      services: ['proposeTenantExit', 'recordApprovalDecision', 'appendInstrumentVersion', 'approveInstrumentVersion', 'authorizeTenantExit', 'exportTenantExit', 'verifyTenantExit'],
      externalDeliveryOrAccessRevocation: 'NOT_PERFORMED',
    },
    qualifyTable,
    end: harness.end,
  }
}
