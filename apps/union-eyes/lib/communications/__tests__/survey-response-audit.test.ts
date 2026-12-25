import { describe, expect, it } from 'vitest';
import { ANONYMOUS_SURVEY_ACTOR, surveyResponseAudit } from '../survey-response-audit';

const answer = { organizationId: 'org', surveyId: 'survey-1', userId: 'person-1', action: 'survey.answer.submitted', resourceType: 'survey_answers', resourceId: 'answer-1', details: { questionId: 'question-1' } } as const;

describe('the audit record of a survey response', () => {
  it('names neither the person nor the response of an anonymous survey', () => {
    const record = surveyResponseAudit({ ...answer, anonymous: true });
    expect(record).toEqual({ organizationId: 'org', userId: ANONYMOUS_SURVEY_ACTOR, action: 'survey.answer.submitted', resourceType: 'surveys', resourceId: 'survey-1', details: { surveyId: 'survey-1', anonymous: true } });
    expect(JSON.stringify(record)).not.toMatch(/person-1|answer-1|question-1/);
  });
  it('names both when the survey is not anonymous, and nobody when the respondent is not signed in', () => {
    expect(surveyResponseAudit({ ...answer, anonymous: false })).toMatchObject({ userId: 'person-1', resourceId: 'answer-1', details: { questionId: 'question-1', anonymous: false } });
    expect(surveyResponseAudit({ ...answer, anonymous: false, userId: null })).toMatchObject({ userId: ANONYMOUS_SURVEY_ACTOR, resourceId: 'survey-1' });
  });
});
