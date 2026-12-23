import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { currentStateContextEnabled } from '@/lib/auth/canonical-bootstrap'
import { appendCanonicalAuditLog } from '@/lib/audit/canonical-audit-chain'
import { databaseResultRows } from '@/lib/db/result-rows'
import { SCHEDULED_INBOUND_ACTION, SCHEDULED_INBOUND_ACTOR, SCHEDULED_INBOUND_FUNCTION } from '@/db/auth/scheduled-inbound-expiry-routine'

const normalizedUuid = z.uuid().transform(value => value.toLowerCase())
export const scheduledInboundExpiryInput = z.object({
  organizationId: normalizedUuid,
  sourceId: normalizedUuid,
  policyVersionId: normalizedUuid,
  runId: normalizedUuid,
}).strict()

const receiptSchema = z.object({
  id: z.uuid(),
  policySource: z.string().regex(/^adopted:v[1-9]\d*$/),
  policyContentSha256: z.string().regex(/^[0-9a-f]{64}$/),
  executionPlanVersionId: z.uuid().nullable(),
  executionPlanSha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  retainDays: z.number().int().min(180).max(36500),
  eligible: z.number().int().min(0).max(100),
  disposed: z.number().int().min(0).max(100),
  held: z.number().int().min(0).max(100),
  runAt: z.iso.datetime({ offset: true }),
  replayed: z.boolean(),
  dueRemaining: z.boolean(),
  onHold: z.boolean(),
}).strict().refine(({ eligible, disposed, held }) => eligible === disposed + held && (!disposed || !held))
  .refine(({ executionPlanVersionId, executionPlanSha256 }) => (executionPlanVersionId === null) === (executionPlanSha256 === null))
  .refine(({ replayed, executionPlanVersionId }) => replayed || executionPlanVersionId !== null)

/** Call in one admitted canonical SYSTEM transaction. Throwing must abort that transaction. */
export async function runScheduledInboundExpiry(tx: RLSTx, input: z.input<typeof scheduledInboundExpiryInput>, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (!currentStateContextEnabled()) throw new Error('UE_INBOUND_EXPIRY_CANONICAL_REQUIRED')
  const { organizationId, sourceId, policyVersionId, runId } = scheduledInboundExpiryInput.parse(input)
  const [row] = databaseResultRows<{ receipt: unknown }>(await tx.execute(sql`
    SELECT public.${sql.identifier(SCHEDULED_INBOUND_FUNCTION)}(
      ${organizationId}::uuid, ${sourceId}::uuid, ${policyVersionId}::uuid, ${runId}::uuid
    ) AS receipt`))
  signal?.throwIfAborted()
  if (row?.receipt === null) return null
  const { replayed, dueRemaining, onHold, ...receipt } = receiptSchema.parse(row?.receipt)
  if (!replayed) {
    await appendCanonicalAuditLog(tx, {
      organizationId,
      userId: null,
      action: SCHEDULED_INBOUND_ACTION,
      resourceType: 'ue_retention_dispositions',
      resourceId: receipt.id,
      details: {
        actor: SCHEDULED_INBOUND_ACTOR, sourceId, policyVersionId, runId, ...receipt,
        disposition: 'expire', cryptographicErasure: false,
      },
    }, { recordId: receipt.id })
  }
  signal?.throwIfAborted()
  return { receipt, replayed, dueRemaining, onHold, dataClass: 'inbound_payload', disposition: 'expire', cryptographicErasure: false } as const
}
