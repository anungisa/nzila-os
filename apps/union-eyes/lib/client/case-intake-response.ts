import { z } from 'zod'

/** Self-service intake receipt (CR-15). filing/evidence are optional so an older server's receipt still parses. */
export const caseIntakeResponse = z.object({
  success: z.literal(true),
  claimId: z.string().min(1),
  filing: z.object({ state: z.enum(['committed', 'recovered']) }).optional(),
  evidence: z.object({
    state: z.enum(['verified', 'pending', 'reconciliation_required', 'not_tracked']),
    statusUrl: z.string().optional(),
    resubmissionRequired: z.literal(false).optional(),
  }).optional(),
})

/** True when the case is committed but its decision evidence is still being settled; the member must not file again. */
export const evidenceStillSettling = (receipt: z.infer<typeof caseIntakeResponse>) =>
  receipt.evidence?.state === 'pending' || receipt.evidence?.state === 'reconciliation_required'

/**
 * One Idempotency-Key per form session and payload: a retry of the same filing (for example after a lost response)
 * reuses the key and recovers the original case; an edited filing gets a new key instead of a key-reuse conflict.
 */
export function intakeSubmissionKey(previous: { key: string; payload: string } | null, payload: string) {
  return previous && previous.payload === payload ? previous : { key: crypto.randomUUID(), payload }
}
