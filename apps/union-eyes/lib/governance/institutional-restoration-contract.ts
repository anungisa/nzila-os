import { z } from 'zod'

export const RESTORATION_POLICY_PREFIX = 'institutional-restoration.'
export const RESTORATION_RECEIPT_PREFIX = 'institutional-restoration-receipt.'
export const RESTORATION_RECEIPT_MODE = 'institutional_restoration_receipt' as const
export const restorationPolicyKey = (organizationId: string) => `${RESTORATION_POLICY_PREFIX}${organizationId.toLowerCase()}`
const uuid = z.guid().transform(value => value.toLowerCase())
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const principal = z.string().min(1).max(255).regex(/^[^\s\u0000-\u001f\u007f]+$/)
const reference = z.strictObject({ policyVersionId: uuid, policyContentSha256: digest, mandateId: uuid })

/** Target-owned transition plan. Every prior review is either verified closed or explicitly transferred. */
export const institutionalRestorationSchema = z.strictObject({
  schema: z.literal('ue.institutional-restoration.v1'),
  organizationId: uuid,
  purpose: z.enum(['successor', 'restore_offices']),
  predecessor: reference,
  successor: reference.optional(),
  recorderUserId: principal,
  recorderMandateId: uuid,
  recorderScopeSha256: digest,
  reason: z.string().trim().min(10).max(2000),
  reviewDispositions: z.array(z.strictObject({ reviewId: uuid, disposition: z.enum(['closed', 'transfer_to_successor']) })).min(1).max(100)
    .refine(rows => new Set(rows.map(row => row.reviewId)).size === rows.length, 'Every prior review needs exactly one disposition'),
  suspendedMandateIds: z.array(uuid).max(100).refine(ids => new Set(ids).size === ids.length),
  officeMandates: z.array(z.strictObject({ mandateId: uuid, holderUserId: principal, scopeSha256: digest })).max(100)
    .refine(rows => new Set(rows.map(row => row.mandateId)).size === rows.length),
}).superRefine((plan, context) => {
  if (plan.purpose === 'successor' && (!plan.successor || plan.successor.mandateId === plan.predecessor.mandateId)) {
    context.addIssue({ code: 'custom', message: 'Successor requires a new explicitly bound mandate' })
  }
  if (plan.purpose === 'restore_offices' && (plan.successor || !plan.officeMandates.length || plan.reviewDispositions.some(row => row.disposition !== 'closed'))) {
    context.addIssue({ code: 'custom', message: 'Restoration requires accepted office facts and every review closed' })
  }
})

export const institutionalRestorationReceiptSchema = z.strictObject({
  schema: z.literal('ue.institutional-restoration.receipt.v1'), organizationId: uuid,
  transitionVersionId: uuid, transitionContentSha256: digest, predecessorMandateId: uuid,
  purpose: z.enum(['successor', 'restore_offices']), observedFactsSha256: digest,
  observedAt: z.iso.datetime({ offset: true }), recorderUserId: principal,
  grantsAuthority: z.literal(false),
})
