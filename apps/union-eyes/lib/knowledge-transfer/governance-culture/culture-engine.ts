/**
 * Governance culture requires evidence of how the institution governs. Counts of cognition-memory entries and reasoning sessions are not
 * that. The engine previously turned those counts into a posture, a health signal, a score and a summary of the institution's culture.
 * Preserve this callable interface, but refuse invented findings until a governed measure exists.
 */
import { ApiError } from '@/lib/api/errors';
import type { GovernanceCultureProfile } from './culture-models';

export async function analyzeGovernanceCulture(_organizationId: string): Promise<GovernanceCultureProfile> {
  throw ApiError.notImplemented('Governance culture analysis is not implemented: evidence of governance practice is required, not counts of cognition-memory entries.');
}
