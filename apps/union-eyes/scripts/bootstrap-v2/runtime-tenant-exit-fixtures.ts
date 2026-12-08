import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import type { WorkflowRuntimeInput } from './runtime-workflow-fixtures'
import type { ColumnTableReport } from './runtime-column-security'
import {
  GUARDED_CASE_ACTOR_CLASSES,
  openGuardedSessionHarness,
  readFixtureHistory,
  assertFixtureHistory,
} from './runtime-guarded-case-fixtures'
import { recordApprovalDecision } from '../../lib/authority/store/mutations'
import { kernelDeps } from '../../lib/authority/store/route-adapter'
import { authorizeTenantExit, exportTenantExit, proposeTenantExit, readTenantExitPart } from '../../lib/tenant-exit/programme'
import { qualifyTenantSourceTable, sourceFamilyTableReportComplete } from './runtime-source-family-common'

export const TENANT_EXIT_RUNTIME_TABLES = [
  'ue_tenant_exit_programmes',
  'ue_tenant_exit_export_parts',
] as const
const HISTORY_TABLES = [
  ...TENANT_EXIT_RUNTIME_TABLES,
  'ue_authority_approval_requests',
  'ue_authority_approval_decisions',
  'ue_authority_events',
  'audit_logs',
] as const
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
    }

    await harness.withinRequest(
      proposer,
      (tx) => authorizeTenantExit(tx, { organizationId: party.party.organizationId, userId: proposer.userId }, proposed.programme.id),
      { actorClass: GUARDED_CASE_ACTOR_CLASSES[1] },
    )
    await harness.withinRequest(
      proposer,
      (tx) => exportTenantExit(tx, { organizationId: party.party.organizationId, userId: proposer.userId }, proposed.programme.id),
      { actorClass: GUARDED_CASE_ACTOR_CLASSES[1] },
    )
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
    const openedPart = await harness.withinRequest(
      proposer,
      (tx) =>
        readTenantExitPart(
          tx,
          { organizationId: party.party.organizationId, userId: proposer.userId },
          proposed.programme.id,
          parts.rows[0]!.sequence,
        ),
      { actorClass: GUARDED_CASE_ACTOR_CLASSES[1] },
    )
    assert.equal(
      createHash('sha256').update(openedPart.bytes).digest('hex'),
      parts.rows[0]!.plaintext_sha256,
      'TENANT_EXIT_SEALED_PART_AUTHENTICATED_READBACK_REQUIRED',
    )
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
        const resourceId = table === 'ue_tenant_exit_export_parts' ? programmeIds[index] : row.id
        const [audit] = (
          await input.operator.query<{ id: string }>(
            `SELECT id::text AS id FROM public.audit_logs WHERE organization_id=$1::uuid AND resource_type='ue_tenant_exit_programmes' AND resource_id::text=$2::text AND action='tenant_exit.exported'`,
            [party.party.organizationId, resourceId],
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
      services: ['proposeTenantExit', 'recordApprovalDecision', 'authorizeTenantExit', 'exportTenantExit'],
      externalDeliveryOrAccessRevocation: 'NOT_PERFORMED',
    },
    qualifyTable,
    end: harness.end,
  }
}
