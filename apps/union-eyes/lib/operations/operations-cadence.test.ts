import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { OPERATIONS_CADENCE_PATH, operationsCadenceStatus, parseOperationsCadence, type OperationsCadence } from './operations-cadence'

const root = path.resolve(import.meta.dirname, '../../../..')
const read = () => parseOperationsCadence(JSON.parse(readFileSync(path.join(root, OPERATIONS_CADENCE_PATH), 'utf8')))
const now = new Date('2026-12-23T12:00:00.000Z')
const done = (completedAt: string, extra = {}) => ({ completedAt, operator: 'synthetic-operator', acceptedBy: 'synthetic-reviewer',
  outcome: 'met_objective' as const, evidenceSha256: 'a'.repeat(64), followUp: null, ...extra })
const withDrill = (change: Partial<OperationsCadence['activities'][number]>) => {
  const cadence = structuredClone(read())
  Object.assign(cadence.activities[0], { owner: 'synthetic-owner' }, change)
  return parseOperationsCadence(cadence)
}
const drill = (cadence: OperationsCadence) => operationsCadenceStatus(cadence, now)[0]

describe('operations cadence register (O15)', () => {
  it('names a runbook and reminder that exist for every activity', () => {
    for (const activity of read().activities)
      for (const file of [activity.runbook, activity.reminder]) expect(existsSync(path.join(root, file)), file).toBe(true)
  })
  it('never reports an activity satisfied without a named owner and a completed record', () => {
    for (const row of operationsCadenceStatus(read(), now)) expect(row.satisfied).toBe(false)
    expect(drill(withDrill({ owner: null, records: [done('2026-12-01T00:00:00.000Z')] })).state).toBe('OWNER_REQUIRED')
    expect(drill(withDrill({})).state).toBe('NEVER_COMPLETED')
  })
  it('reports current, overdue and failed exercises from the latest record', () => {
    expect(drill(withDrill({ records: [done('2026-01-01T00:00:00.000Z'), done('2026-12-01T00:00:00.000Z')] }))).toMatchObject({ state: 'CURRENT', satisfied: true, dueAt: '2027-03-03T00:00:00.000Z' })
    expect(drill(withDrill({ records: [done('2026-09-01T00:00:00.000Z')] })).state).toBe('OVERDUE')
    expect(drill(withDrill({ records: [done('2026-12-01T00:00:00.000Z', { outcome: 'failed', followUp: 'Repeat after the storage fix' })] })).state).toBe('LAST_EXERCISE_FAILED')
    expect(drill(withDrill({ records: [done('2026-12-01T00:00:00.000Z', { outcome: 'missed_objective', followUp: 'Shorten the restore' })] }))).toMatchObject({ state: 'OBJECTIVE_MISSED', satisfied: false })
  })
  it('refuses self-accepted, future, undigested and unresolved records', () => {
    expect(() => withDrill({ records: [done('2026-12-01T00:00:00.000Z', { acceptedBy: 'synthetic-operator' })] })).toThrow(/own exercise/)
    expect(() => withDrill({ records: [done('2026-12-01T00:00:00.000Z', { outcome: 'missed_objective' })] })).toThrow(/follow-up/)
    expect(() => withDrill({ records: [done('2026-12-01T00:00:00.000Z', { evidenceSha256: 'pending' })] })).toThrow()
    expect(() => drill(withDrill({ records: [done('2027-01-01T00:00:00.000Z')] }))).toThrow(/FUTURE_RECORD/)
  })
})
