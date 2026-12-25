/** O15: recorded cadence for restore drills and incident exercises. Absence of an owner or record is never a pass. */
import { z } from 'zod'

export const OPERATIONS_CADENCE_PATH = 'docs/union-eyes/dr/operations-cadence.json'
const DAY = 24 * 60 * 60 * 1000

const record = z.strictObject({
  completedAt: z.iso.datetime(),
  operator: z.string().trim().min(1),
  /** The person who accepted the result; the operator cannot accept their own drill. */
  acceptedBy: z.string().trim().min(1),
  outcome: z.enum(['met_objective', 'missed_objective', 'failed']),
  evidenceSha256: z.string().regex(/^[a-f0-9]{64}$/),
  followUp: z.string().trim().min(1).nullable(),
}).refine(value => value.operator !== value.acceptedBy, { error: 'The operator cannot accept their own exercise' })
  .refine(value => value.outcome === 'met_objective' || value.followUp !== null, { error: 'A missed or failed exercise requires a follow-up' })

const cadenceSchema = z.strictObject({
  schema: z.literal('ue.operations-cadence/1'),
  note: z.string().min(1),
  activities: z.array(z.strictObject({
    id: z.enum(['restore-drill', 'incident-exercise']),
    activity: z.string().min(1),
    maximumIntervalDays: z.int().positive().max(366),
    ownerRole: z.string().trim().min(1),
    owner: z.string().trim().min(1).nullable(),
    runbook: z.string().min(1),
    reminder: z.string().min(1),
    records: z.array(record),
  })).length(2).refine(rows => new Set(rows.map(row => row.id)).size === rows.length, { error: 'Each activity appears once' }),
})
export type OperationsCadence = z.infer<typeof cadenceSchema>
export type CadenceState = 'OWNER_REQUIRED' | 'NEVER_COMPLETED' | 'OVERDUE' | 'LAST_EXERCISE_FAILED' | 'OBJECTIVE_MISSED' | 'CURRENT'

export function parseOperationsCadence(value: unknown): OperationsCadence {
  return cadenceSchema.parse(value)
}

export function operationsCadenceStatus(cadence: OperationsCadence, now: Date) {
  return cadence.activities.map(activity => {
    const completed = activity.records.map(row => ({ row, at: Date.parse(row.completedAt) }))
    if (completed.some(({ at }) => at > now.getTime())) throw new Error('UE_OPERATIONS_CADENCE_FUTURE_RECORD: ' + activity.id)
    const latest = completed.sort((a, b) => b.at - a.at)[0]
    const dueAt = latest ? new Date(latest.at + activity.maximumIntervalDays * DAY).toISOString() : null
    const state: CadenceState = !activity.owner ? 'OWNER_REQUIRED'
      : !latest ? 'NEVER_COMPLETED'
      : latest.at + activity.maximumIntervalDays * DAY < now.getTime() ? 'OVERDUE'
      : latest.row.outcome === 'failed' ? 'LAST_EXERCISE_FAILED'
      : latest.row.outcome === 'missed_objective' ? 'OBJECTIVE_MISSED' : 'CURRENT'
    return { id: activity.id, state, dueAt, satisfied: state === 'CURRENT' }
  })
}
