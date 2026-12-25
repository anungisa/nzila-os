import { z } from 'zod'
import { scheduledDispositionPlanSchema } from './scheduled-disposition-batch'
export const RETENTION_EXECUTION_PLAN_KEY = 'retention-execution-plan'
export const MAX_RETENTION_EXECUTION_WINDOW_MS = 24 * 60 * 60 * 1000
/** The job runs hourly: a shorter window can fall between two runs and lapse with nothing done. */
export const MIN_RETENTION_EXECUTION_WINDOW_MS = 2 * 60 * 60 * 1000
export const retentionExecutionPlanSchema = z.object({
  schema: z.literal('ue.retention-execution-plan.v1'),
  organizationId: z.uuid().transform(value => value.toLowerCase()),
  purpose: z.string().trim().min(10).max(500),
  notBefore: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }),
  entries: scheduledDispositionPlanSchema.shape.entries,
}).strict().superRefine((plan, context) => {
  const start = Date.parse(plan.notBefore), end = Date.parse(plan.expiresAt)
  if (end <= start || end - start > MAX_RETENTION_EXECUTION_WINDOW_MS)
    context.addIssue({ code: 'custom', path: ['expiresAt'], message: 'Execution requires a finite positive window of at most24 hours.' })
  if (end > start && end - start < MIN_RETENTION_EXECUTION_WINDOW_MS)
    context.addIssue({ code: 'custom', path: ['expiresAt'], message: 'Execution requires a window of at least 2 hours, so an hourly run falls inside it.' })
  const ids = plan.entries.map(entry => entry.runId)
  if (new Set(ids).size !== ids.length) context.addIssue({ code: 'custom', path: ['entries'], message: 'Run identities must be unique.' })
  if (plan.entries.some(entry => entry.organizationId !== plan.organizationId))
    context.addIssue({ code: 'custom', path: ['entries'], message: 'Every run must belong to this adopted organization.' })
})
export const retentionExecutionIdentitySchema = z.object({ versionId: z.uuid(), contentDigest: z.string().regex(/^[a-f0-9]{64}$/) }).strict()
export type RetentionExecutionIdentity = z.infer<typeof retentionExecutionIdentitySchema>
