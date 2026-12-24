/** What an externally certified vote result holds: shared by the route that records it (external-vote-record.ts) and the screen that enters it. */
import { z } from 'zod'

export const externalVoteRecordInput = z
  .object({
    provider: z.string().trim().min(2).max(200),
    reference: z.string().trim().min(1).max(200),
    certifiedBy: z.string().trim().min(2).max(200),
    certifiedAt: z.string().datetime({ offset: true }),
    eligibleVoters: z.number().int().min(0).max(10_000_000),
    /** The certified choices as the external count names them; they must equal the session's options when it defines any. */
    options: z.array(z.object({ label: z.string().trim().min(1).max(500), votes: z.number().int().min(0).max(10_000_000) }).strict()).min(1).max(200),
    spoiledBallots: z.number().int().min(0).max(10_000_000),
    evidenceRef: z.string().trim().min(3).max(500),
  })
  .strict()
  .refine((v) => new Set(v.options.map((o) => o.label)).size === v.options.length, 'each choice once')
export type ExternalVoteRecordInput = z.infer<typeof externalVoteRecordInput>
export const externalResultSchema = externalVoteRecordInput.and(z.object({ recordedBy: z.string(), recordedAt: z.string() }))
