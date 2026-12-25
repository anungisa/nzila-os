/** The decision a person takes on one voter, and the states of a voter list: shared by the route (eligibility-resolution.ts) and the screen. */
import { z } from 'zod'

export const RESOLUTION_BASES = ['fact_confirmed', 'attendance_confirmed', 'approved_variation'] as const
export const eligibilityResolutionInput = z
  .object({
    memberId: z.guid(),
    eligible: z.boolean(),
    basis: z.enum(RESOLUTION_BASES),
    evidenceRef: z.string().trim().min(3).max(200),
    reason: z.string().trim().min(3).max(500),
  })
  .strict()
export type EligibilityResolutionInput = z.infer<typeof eligibilityResolutionInput>

export const VOTER_LIST_STATES = ['undecided', 'eligible', 'not_eligible'] as const
export type VoterListState = (typeof VOTER_LIST_STATES)[number]
