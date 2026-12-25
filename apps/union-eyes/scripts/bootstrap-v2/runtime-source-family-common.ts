import assert from 'node:assert/strict'
import type { WorkflowRuntimeInput } from './runtime-workflow-fixtures'
import type { ColumnTableReport } from './runtime-column-security'
import {
  assertFixtureHistory,
  exactDenied,
  GUARDED_CASE_ACTOR_CLASSES,
  GUARDED_CASE_PARTIES,
  openGuardedSessionHarness,
  readFixtureHistory,
} from './runtime-guarded-case-fixtures'
import type { SqlExecutor } from '../../lib/authority/store/executor'

type Harness = ReturnType<typeof openGuardedSessionHarness>
type History = Awaited<ReturnType<typeof readFixtureHistory>>

export function sourceFamilyRequiredCases(table: string, extra: readonly string[] = []) {
  return [
    `${table}:SOURCE_ROWS_AND_PARENT_SHAPE_VERIFIED`,
    `${table}:SOURCE_AUDIT_RECORD_VERIFIED`,
    `${table}:SOURCE_OPERATION_AND_AUDIT_ROLLED_BACK`,
    `${table}:ORIGINAL_HISTORY_BYTES_PRESERVED`,
    ...extra.map((name) => `${table}:${name}`),
    ...GUARDED_CASE_ACTOR_CLASSES.flatMap((actor) =>
      GUARDED_CASE_PARTIES.flatMap((party) => [
        `${table}:${actor}:${party}:LIVE_AUTHORIZED_ROW_VISIBILITY_AND_FOREIGN_ISOLATION_VERIFIED`,
        `${table}:${actor}:${party}:MISSING_AND_FORGED_CONTEXT_DENIED`,
        `${table}:${actor}:${party}:RLS_OWNER_AND_SYSTEM_BYPASS_DENIED`,
        `${table}:${actor}:${party}:RAW_PARENT_AND_IDENTITY_MUTATIONS_DENIED`,
      ]),
    ),
  ]
}

export function sourceFamilyTableReportComplete(
  report: ColumnTableReport,
  tables: readonly string[],
  extra: readonly string[] = [],
): boolean {
  if (
    report.status !== 'PASS' ||
    !tables.some((table) => table === report.table) ||
    Object.hasOwn(report, 'failure') ||
    Object.hasOwn(report, 'failedProof')
  )
    return false
  const required = sourceFamilyRequiredCases(report.table, extra)
  return (
    report.cases.length === required.length &&
    required.every((name) => report.cases.filter((value) => value === name).length === 1)
  )
}

export async function qualifyTenantSourceTable(input: {
  workflow: WorkflowRuntimeInput
  harness: Harness
  table: string
  key: string
  ids: readonly [string, string]
  historyTables: readonly string[]
  historyChanged: string
  canRead?: (partyIndex: number, actorClassIndex: number) => boolean
  writeDenied?: (error: unknown) => boolean
}) {
  const {
    workflow,
    harness,
    table,
    key,
    ids,
    historyTables,
    historyChanged,
    canRead = () => true,
    writeDenied = exactDenied,
  } = input
  const parties = workflow.guarded.parties
  assert(parties && parties.length === 2, 'SOURCE_FAMILY_GENUINE_PARTIES_REQUIRED')
  const relation = `public."${table.replaceAll('"', '""')}"`
  const column = `"${key.replaceAll('"', '""')}"`
  const history = () => readFixtureHistory(workflow.operator, historyTables)
  const unchanged = (before: History) =>
    assertFixtureHistory(workflow.operator, historyTables, before, historyChanged)
  const visible = async (exec: SqlExecutor) =>
    (
      await exec.query<{ id: string }>(
        `SELECT ${column}::text AS id FROM ${relation} WHERE ${column}=ANY($1::uuid[])`,
        [ids],
      )
    ).rows.map((row) => row.id)
  const cases: string[] = []
  const mark = (name: string) => {
    const value = `${table}:${name}`
    assert(!cases.includes(value), 'SOURCE_FAMILY_DUPLICATE_CASE_FORBIDDEN')
    cases.push(value)
  }
  const before = await history()

  for (const [index, party] of parties.entries()) {
    for (const [classIndex, actor] of party.party.classes.entries()) {
      const actorClass = GUARDED_CASE_ACTOR_CLASSES[classIndex]
      assert(actorClass, 'SOURCE_FAMILY_ACTOR_CLASS_REQUIRED')
      const partyName = GUARDED_CASE_PARTIES[index]
      assert(partyName, 'SOURCE_FAMILY_PARTY_REQUIRED')
      const ownId = ids[index]
      const foreignId = ids[1 - index]
      assert(ownId && foreignId, 'SOURCE_FAMILY_ROW_PAIR_REQUIRED')
      const mayRead = canRead(index, classIndex)
      await harness.within(
        actor,
        async (_tx, exec) => {
          const actual = (await visible(exec)).sort()
          assert.deepEqual(
            actual,
            mayRead ? [ownId] : [],
            `SOURCE_AUTHORIZED_ROW_VISIBILITY_REQUIRED:${actorClass}:${partyName}`,
          )
        },
        { actorClass },
      )
      mark(`${actorClass}:${partyName}:LIVE_AUTHORIZED_ROW_VISIBILITY_AND_FOREIGN_ISOLATION_VERIFIED`)

      for (const missing of ['user', 'org', 'bearer'] as const)
        await harness.within(
          actor,
          async (_tx, exec) => assert.deepEqual(await visible(exec), []),
          { actorClass, missing },
        )
      await harness.within(
        actor,
        async (_tx, exec) => assert.deepEqual(await visible(exec), []),
        { actorClass, foreignOrg: parties[1 - index].party.organizationId },
      )
      mark(`${actorClass}:${partyName}:MISSING_AND_FORGED_CONTEXT_DENIED`)

      await assert.rejects(
        harness.within(
          actor,
          async (_tx, exec) => {
            await exec.query('SET LOCAL row_security=off')
            await visible(exec)
          },
          { actorClass },
        ),
        exactDenied,
      )
      for (const role of ['union_eyes_system', 'ue_v2_owner'])
        await assert.rejects(
          harness.within(actor, (_tx, exec) => exec.query(`SET LOCAL ROLE "${role}"`), { actorClass }),
          exactDenied,
        )
      await unchanged(before)
      mark(`${actorClass}:${partyName}:RLS_OWNER_AND_SYSTEM_BYPASS_DENIED`)

      const mutations: Array<() => Promise<{ rows: Record<string, unknown>[] }>> = [
        () =>
          harness.within(
            actor,
            (_tx, exec) =>
              exec.query(
                `UPDATE ${relation} SET organization_id=$1::uuid WHERE ${column}=$2::uuid RETURNING ${column}`,
                [parties[1 - index].party.organizationId, ownId],
              ),
            { actorClass, rollback: true },
          ),
        () =>
          harness.within(
            actor,
            (_tx, exec) =>
              exec.query(
                `UPDATE ${relation} SET ${column}=$1::uuid WHERE ${column}=$2::uuid RETURNING ${column}`,
                [foreignId, ownId],
              ),
            { actorClass, rollback: true },
          ),
        () =>
          harness.within(
            actor,
            (_tx, exec) =>
              exec.query(`DELETE FROM ${relation} WHERE ${column}=$1::uuid RETURNING ${column}`, [ownId]),
            { actorClass, rollback: true },
          ),
      ]
      for (const mutation of mutations) {
        try {
          const result = await mutation()
          assert.equal(result.rows.length, 0, 'UNAUTHORIZED_SOURCE_WRITE_AFFECTED_ROW')
        } catch (error) {
          if (error instanceof assert.AssertionError) throw error
          assert(writeDenied(error), `EXACT_SOURCE_WRITE_DENIAL_REQUIRED:${String(error)}`)
        }
        await unchanged(before)
      }
      mark(`${actorClass}:${partyName}:RAW_PARENT_AND_IDENTITY_MUTATIONS_DENIED`)
    }
  }
  await unchanged(before)
  return cases
}
