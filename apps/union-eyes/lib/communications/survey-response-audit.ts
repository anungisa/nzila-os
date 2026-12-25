/**
 * The audit record of a survey response.
 *
 * An anonymous response stores no user. An audit record that named the person beside the response, or that carried the response's or the
 * answer's id, would undo that for anyone who can read the audit log. For an anonymous survey the record therefore says only that the
 * survey received a response, an answer or a completion.
 */
import type { CanonicalAuditEntry } from '@/lib/audit/canonical-audit-chain';

export const ANONYMOUS_SURVEY_ACTOR = 'system:anonymous-survey';

export function surveyResponseAudit(input: {
  organizationId: string;
  surveyId: string;
  anonymous: boolean;
  userId: string | null | undefined;
  action: 'survey.response.created' | 'survey.answer.submitted' | 'survey.response.completed';
  resourceType: 'survey_responses' | 'survey_answers';
  resourceId: string;
  details?: Record<string, unknown>;
}): CanonicalAuditEntry {
  const { organizationId, surveyId, action } = input;
  if (input.anonymous || !input.userId) {
    return { organizationId, userId: ANONYMOUS_SURVEY_ACTOR, action, resourceType: 'surveys', resourceId: surveyId, details: { surveyId, anonymous: true } };
  }
  return { organizationId, userId: input.userId, action, resourceType: input.resourceType, resourceId: input.resourceId, details: { surveyId, anonymous: false, ...input.details } };
}
