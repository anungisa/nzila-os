/**
 * Resilience habits require observed practice: reviews held, mitigations carried out, plans tested. The number of cognition-memory entries an
 * officer typed, and the days between them, are not that. The tracker previously turned those counts into six scores, a tier and a
 * narrative about the institution's habits.
 * Preserve this callable interface, but refuse invented scores until a governed measure exists.
 */
import { ApiError } from '@/lib/api/errors';
import type { ResilienceHabitProfile } from './habit-models';

export async function trackResilienceHabits(_organizationId: string): Promise<ResilienceHabitProfile> {
  throw ApiError.notImplemented('Resilience habit analysis is not implemented: observed continuity practice is required, not counts of cognition-memory entries.');
}
