/**
 * The organization's retention schedule (AFP-10): an adopted `policy/retention` governance instrument (ue.retention.v1), versioned
 * and approved by someone other than its author, so every change is a recorded, audited decision with an effective version. It
 * may lengthen a class's retention; it never shortens it below the product floor (the storage guards read the same instrument
 * through the same predicate, lib/retention/sql.ts, and apply the same floor). Without an adopted, readable version the floor applies.
 * No jurisdiction's statutory period is encoded here: an organization records the period its own obligations require.
 */
import { z } from 'zod'
import { readInstrumentHistory } from '@/lib/authority/store/governance-instruments'
import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { DATA_CLASSES } from './data-classes'

export const RETENTION_POLICY_KEY = 'retention'
export const RETENTION_POLICY_SCHEMA = 'ue.retention.v1'

const DISPOSABLE = DATA_CLASSES.filter((c) => c.disposition !== 'none')

export const retentionPolicySchema = z.object({
  schema: z.literal(RETENTION_POLICY_SCHEMA),
  /** The obligation the schedule implements (statute, agreement or bylaw), as the organization records it. */
  basis: z.string().trim().min(3).max(500),
  classes: z.record(z.string(), z.object({ retainDays: z.number().int().min(1).max(36500) }).strict()),
  scheduledInboundSourceId: z.uuid().optional(),
}).strict().superRefine((policy, ctx) => {
  for (const [id, rule] of Object.entries(policy.classes)) {
    const known = DATA_CLASSES.find((c) => c.id === id)
    if (!known) ctx.addIssue({ code: 'custom', message: `${id} is not a governed data class` })
    else if (known.floorDays !== null && rule.retainDays < known.floorDays) ctx.addIssue({ code: 'custom', message: `${id} cannot be retained for less than ${known.floorDays} days` })
  }
  if (policy.scheduledInboundSourceId && !policy.classes.inbound_payload) {
    ctx.addIssue({ code: 'custom', path: ['scheduledInboundSourceId'], message: 'Scheduled expiry requires an explicit inbound payload retention period' })
  }
})

export type RetentionPolicy = z.infer<typeof retentionPolicySchema>

export interface ResolvedRetention {
  dataClass: string
  retainDays: number
  floorDays: number
  /** `adopted:v<n>` or `product_floor`. */
  source: string
}

export async function resolveRetention(tx: RLSTx, organizationId: string): Promise<ResolvedRetention[]> {
  const history = await readInstrumentHistory(drizzleExecutor(tx), { organizationId, kind: 'policy', key: RETENTION_POLICY_KEY })
  const parsed = history.current ? retentionPolicySchema.safeParse(history.current.content) : null
  if (parsed && !parsed.success) throw new Error('UE_RETENTION_CURRENT_POLICY_INVALID')
  return DISPOSABLE.map((c) => {
    const adopted = parsed?.success ? parsed.data.classes[c.id]?.retainDays : undefined
    return {
      dataClass: c.id, floorDays: c.floorDays!, retainDays: Math.max(c.floorDays!, adopted ?? c.floorDays!),
      source: adopted !== undefined ? `adopted:v${history.current!.version}` : 'product_floor',
    }
  })
}

/** All classes carry the institution's explicit adopted period even when their content-disposition adapter is unavailable.
 * No period, disposal, archival or erasure is inferred for those retained primary/copy populations.
 */
export async function readRetentionSchedule(tx: RLSTx, organizationId: string) {
  const history = await readInstrumentHistory(drizzleExecutor(tx), { organizationId, kind: 'policy', key: RETENTION_POLICY_KEY })
  const parsed = history.current ? retentionPolicySchema.safeParse(history.current.content) : null
  if (parsed && !parsed.success) throw new Error('UE_RETENTION_CURRENT_POLICY_INVALID')
  return { version: history.current ? { id: history.current.id, version: history.current.version, contentSha256: history.current.contentSha256 } : null,
    classes: DATA_CLASSES.map(entry => ({ ...entry, retainDays: parsed?.success ? parsed.data.classes[entry.id]?.retainDays ?? entry.floorDays : entry.floorDays,
      source: parsed?.success && parsed.data.classes[entry.id] ? 'adopted' as const : entry.floorDays !== null ? 'product_floor' as const : 'adoption_required' as const,
      primaryDispositionImplemented: entry.disposition !== 'none', copiesDispositionVerified: false as const })),
    cryptographicErasure: false as const }
}
