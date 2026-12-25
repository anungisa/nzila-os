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
import {
  openMatterIn,
  readMatterIn,
  listMattersIn,
  GovernedMatterError,
  type MatterActor,
} from '../../lib/governed-matters/store'
import { qualifyTenantSourceTable, sourceFamilyTableReportComplete } from './runtime-source-family-common'

export const GOVERNED_MATTER_RUNTIME_TABLES = [
  'ue_governed_matters',
  'ue_governed_matter_parties',
  'ue_governed_matter_acts',
] as const

const HISTORY_TABLES = [...GOVERNED_MATTER_RUNTIME_TABLES, 'audit_logs'] as const
const AUDIT_ACTIONS: Record<(typeof GOVERNED_MATTER_RUNTIME_TABLES)[number], string> = {
  ue_governed_matters: 'governed_matter.opened',
  ue_governed_matter_parties: 'governed_matter.party_granted',
  ue_governed_matter_acts: 'governed_matter.act.opened',
}
type Rows = Partial<Record<(typeof GOVERNED_MATTER_RUNTIME_TABLES)[number], [Record<string, unknown>, Record<string, unknown>]>>

const actorContext = (actor: { userId: string; organizationId: string }): MatterActor => ({
  userId: actor.userId,
  organizationId: actor.organizationId,
})

function openInput(actor: MatterActor, title: string) {
  const day = new Date().toISOString().slice(0, 10)
  return {
    operationId: randomUUID(),
    matterType: 'release_from_duty',
    title,
    subjectMemberUserId: actor.userId,
    opening: {
      fromDay: day,
      toDay: day,
      purpose: 'Synthetic runtime-security qualification fixture',
      policyRef: 'native-runtime-security-fixture',
    },
  }
}

export function governedMatterRuntimeReportComplete(report: ColumnTableReport): boolean {
  return sourceFamilyTableReportComplete(report, GOVERNED_MATTER_RUNTIME_TABLES, [
    'SERVICE_PARTY_AND_CROSS_TENANT_READ_BOUNDARY_VERIFIED',
  ])
}

export async function prepareGovernedMatterRuntimeFixtures(input: WorkflowRuntimeInput) {
  const harness = openGuardedSessionHarness(input)
  const parties = input.guarded.parties
  assert(parties && parties.length === 2, 'GOVERNED_MATTER_GENUINE_PARTIES_REQUIRED')
  const matterIds: [string, string] = ['', '']
  const rowIds = Object.fromEntries(GOVERNED_MATTER_RUNTIME_TABLES.map((table) => [table, ['', '']])) as Record<
    (typeof GOVERNED_MATTER_RUNTIME_TABLES)[number],
    [string, string]
  >

  for (const [index, party] of parties.entries()) {
    const actor = party.party.classes[0]
    const context = actorContext(actor)
    const opened = await harness.withinRequest(
      actor,
      (tx) => openMatterIn(tx, context, openInput(context, `Native source matter ${index + 1}`)),
      { actorClass: GUARDED_CASE_ACTOR_CLASSES[0] },
    )
    assert.equal(opened.myRole, 'subject', 'GOVERNED_MATTER_SELF_REQUEST_REQUIRED')
    assert.equal(opened.subjectMemberUserId, actor.userId, 'GOVERNED_MATTER_SUBJECT_REQUIRED')
    matterIds[index] = opened.id

    const matter = await input.operator.query<{ id: string }>(
      'SELECT id::text AS id FROM public.ue_governed_matters WHERE organization_id=$1::uuid AND id=$2::uuid',
      [party.party.organizationId, opened.id],
    )
    const roster = await input.operator.query<{ id: string }>(
      'SELECT id::text AS id FROM public.ue_governed_matter_parties WHERE organization_id=$1::uuid AND matter_id=$2::uuid ORDER BY id',
      [party.party.organizationId, opened.id],
    )
    const acts = await input.operator.query<{ id: string }>(
      'SELECT id::text AS id FROM public.ue_governed_matter_acts WHERE organization_id=$1::uuid AND matter_id=$2::uuid ORDER BY revision,id',
      [party.party.organizationId, opened.id],
    )
    assert.equal(matter.rows.length, 1, 'GOVERNED_MATTER_SOURCE_ROW_REQUIRED')
    assert.equal(roster.rows.length, 1, 'GOVERNED_MATTER_PARTY_SOURCE_ROW_REQUIRED')
    assert.equal(acts.rows.length, 1, 'GOVERNED_MATTER_ACT_SOURCE_ROW_REQUIRED')
    rowIds.ue_governed_matters[index] = matter.rows[0]!.id
    rowIds.ue_governed_matter_parties[index] = roster.rows[0]!.id
    rowIds.ue_governed_matter_acts[index] = acts.rows[0]!.id
  }

  const seedRows: Rows = {
    ue_governed_matters: [
      { id: rowIds.ue_governed_matters[0], organization_id: parties[0].party.organizationId },
      { id: rowIds.ue_governed_matters[1], organization_id: parties[1].party.organizationId },
    ],
    ue_governed_matter_parties: [
      { id: rowIds.ue_governed_matter_parties[0], organization_id: parties[0].party.organizationId },
      { id: rowIds.ue_governed_matter_parties[1], organization_id: parties[1].party.organizationId },
    ],
    ue_governed_matter_acts: [
      { id: rowIds.ue_governed_matter_acts[0], organization_id: parties[0].party.organizationId },
      { id: rowIds.ue_governed_matter_acts[1], organization_id: parties[1].party.organizationId },
    ],
  }

  const qualifyTable = async (table: (typeof GOVERNED_MATTER_RUNTIME_TABLES)[number]): Promise<ColumnTableReport> => {
    const cases: string[] = []
    try {
      const before = await readFixtureHistory(input.operator, HISTORY_TABLES)
      const rowPair = seedRows[table]
      assert(rowPair, 'GOVERNED_MATTER_ROW_PAIR_REQUIRED')
      for (let index = 0; index < parties.length; index++) {
        const [audit] = (
          await input.operator.query<{ id: string }>(
            `SELECT id::text AS id FROM public.audit_logs WHERE organization_id=$1::uuid AND resource_type='governed_matter' AND resource_id::text=$2::text AND action=$3`,
            [parties[index]!.party.organizationId, rowIds[table][index], AUDIT_ACTIONS[table]],
          )
        ).rows
        assert(audit, 'GOVERNED_MATTER_ATOMIC_AUDIT_REQUIRED')
      }
      cases.push(`${table}:SOURCE_ROWS_AND_PARENT_SHAPE_VERIFIED`)
      cases.push(`${table}:SOURCE_AUDIT_RECORD_VERIFIED`)

      for (const [index, party] of parties.entries()) {
        const opener = party.party.classes[0]
        const actual = await harness.withinRequest(
          opener,
          (tx) => readMatterIn(tx, actorContext(opener), matterIds[index]),
          { actorClass: GUARDED_CASE_ACTOR_CLASSES[0] },
        )
        assert.equal(actual.id, matterIds[index], 'GOVERNED_MATTER_PARTY_READ_REQUIRED')
        assert(actual.acts.some((act) => act.act === 'opened'), 'GOVERNED_MATTER_ACT_READ_REQUIRED')
        for (const [classIndex, outsider] of party.party.classes.entries()) {
          if (classIndex === 0) continue
          const actorClass = GUARDED_CASE_ACTOR_CLASSES[classIndex]
          assert(actorClass, 'GOVERNED_MATTER_ACTOR_CLASS_REQUIRED')
          await assert.rejects(
            harness.withinRequest(
              outsider,
              (tx) => readMatterIn(tx, actorContext(outsider), matterIds[index]),
              { actorClass },
            ),
            (error: unknown) => error instanceof GovernedMatterError && error.status === 404,
          )
          const listed = await harness.withinRequest(
            outsider,
            (tx) => listMattersIn(tx, actorContext(outsider)),
            { actorClass },
          )
          assert(!listed.some((matter) => matter.id === matterIds[index]), 'GOVERNED_MATTER_NONPARTY_LIST_REFUSED')
        }
        const otherParty = parties[1 - index]!
        const foreignActor = otherParty.party.classes[0]
        await assert.rejects(
          harness.withinRequest(
            foreignActor,
            (tx) => readMatterIn(tx, actorContext(foreignActor), matterIds[index]),
            { actorClass: GUARDED_CASE_ACTOR_CLASSES[0] },
          ),
          (error: unknown) => error instanceof GovernedMatterError && error.status === 404,
        )
      }
      cases.push(`${table}:SERVICE_PARTY_AND_CROSS_TENANT_READ_BOUNDARY_VERIFIED`)

      const rollbackActor = parties[0]!.party.classes[0]
      await harness.withinRequest(
        rollbackActor,
        (tx) =>
          openMatterIn(
            tx,
            actorContext(rollbackActor),
            openInput(actorContext(rollbackActor), `Rollback matter ${randomUUID()}`),
          ),
        { actorClass: GUARDED_CASE_ACTOR_CLASSES[0], rollback: true },
      )
      await assertFixtureHistory(
        input.operator,
        HISTORY_TABLES,
        before,
        'GOVERNED_MATTER_SOURCE_AND_AUDIT_ROLLBACK_CHANGED',
      )
      cases.push(`${table}:SOURCE_OPERATION_AND_AUDIT_ROLLED_BACK`)
      cases.push(`${table}:ORIGINAL_HISTORY_BYTES_PRESERVED`)

      const tableCases = await qualifyTenantSourceTable({
        workflow: input,
        harness,
        table,
        key: 'id',
        ids: rowIds[table],
        historyTables: HISTORY_TABLES,
        historyChanged: 'GOVERNED_MATTER_RAW_ACCESS_HISTORY_CHANGED',
        canRead: (_partyIndex, actorClassIndex) => actorClassIndex === 0,
      })
      cases.push(...tableCases)
      const report = { table, status: 'PASS' as const, cases }
      assert(governedMatterRuntimeReportComplete(report), 'GOVERNED_MATTER_REPORT_INCOMPLETE')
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
      matterIds,
      service: 'openMatterIn',
      sourceType: 'member_self_request',
      note: 'Native fixture rows are created through the production governed-matter service.',
    },
    qualifyTable,
    end: harness.end,
  }
}
