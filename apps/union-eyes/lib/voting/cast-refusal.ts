import { ApiError } from '@/lib/api/errors';

/**
 * castVote reports its refusals as plain Errors, which a route would answer as a server fault. Only these sentences reach the voter:
 * any other failure is internal, so its text is never shown.
 */
export function castRefusal(error: unknown): ApiError | null {
  const message = error instanceof Error ? error.message : '';
  if (message === 'Vote already cast') return ApiError.conflict(message);
  if (message === 'Voter is not eligible') return ApiError.forbidden(message);
  if (message === 'Option does not belong to this voting session') return ApiError.badRequest(message);
  if (message === 'Voting session is not open' || message === 'Ballot is outside the voting window') return ApiError.conflict(message);
  return null;
}
