/** Current Django VotingSessions.title is varchar(255); PostgreSQL counts characters, not UTF-16 units. */
import { z } from 'zod';

export const VOTING_SESSION_TITLE_MAX_LENGTH = 255;
export const votingSessionTitleSchema = z.string().min(1, 'A title is required').refine(
  value => Array.from(value).length <= VOTING_SESSION_TITLE_MAX_LENGTH,
  { message: `Title must be at most ${VOTING_SESSION_TITLE_MAX_LENGTH} characters` },
);

/** What a vote decides, and the meeting it is held at. The installed checks (valid_type, valid_meeting_type) hold the same lists. */
export const VOTING_SESSION_TYPES = ['convention', 'ratification', 'special_vote', 'election', 'strike_authorization', 'bylaw_amendment', 'policy', 'pulse_check'] as const
export const VOTING_MEETING_TYPES = ['convention', 'ratification', 'emergency', 'special', 'general_membership', 'annual_general_meeting', 'special_meeting', 'executive_board'] as const
