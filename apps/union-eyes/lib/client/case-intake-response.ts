import { z } from 'zod'

export const INTAKE_EXPECTED_ORG_HEADER = 'X-UE-Intake-Organization'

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
