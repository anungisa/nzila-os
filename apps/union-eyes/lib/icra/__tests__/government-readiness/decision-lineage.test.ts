import { describe, expect, it } from 'vitest';

import {
  hashDecisionSubject, hashDecisionEvent, inspectDecisionLineage,
  type DecisionSubject, type DecisionEvent,
} from '../../traceability/decisionLineage';

const subject: DecisionSubject = {
  institutionId: 'org-a', assessmentId: 'assessment-a',
  candidateHash: 'a'.repeat(64), evidenceBundleHash: 'b'.repeat(64),
};
const asOf = '2026-12-20T12:00:00.000Z';
const base = {
  subjectHash: hashDecisionSubject(subject),
  authorityRef: 'authority-1', consentRef: 'consent-1',
  rationaleRef: 'rationale-1', instrumentRef: 'instrument-1',
  replacementCandidateHash: null,
};

function event(decision: DecisionEvent['decision'], sequence = 1, prior: DecisionEvent | null = null): DecisionEvent {
  return {
    ...base, sequence, decision, recordedAt: '2026-12-20T10:00:00.000Z',
    previousHash: prior ? hashDecisionEvent(prior) : null,
    decisionRef: 'decision-' + sequence,
  };
}

function inspect(events: readonly DecisionEvent[], expected = events, s = subject) {
  const last = expected.at(-1);
  return inspectDecisionLineage(s, events, {
    count: expected.length, headHash: last ? hashDecisionEvent(last) : null,
  }, asOf);
}

describe('OCI decision lineage structural replay (never publication authority)', () => {
  it('reconstructs a draft, adoption, dispute and withdrawal without granting authority', () => {
    const a = event('adopted');
    const b = event('disputed', 2, a);
    const c = event('withdrawn', 3, b);
    for (const [events, state] of [[[], 'draft'], [[a], 'adopted'], [[a, b], 'disputed'], [[a, b, c], 'withdrawn']] as const) {
      expect(inspect(events)).toMatchObject({ status: 'structurally_consistent', state, publicationAuthorized: false });
    }
  });

  it('refuses cross-institution and changed-evidence replay', () => {
    const a = event('adopted');
    expect(inspect([a], [a], { ...subject, institutionId: 'org-b' }).status).toBe('invalid');
    expect(inspect([a], [a], { ...subject, evidenceBundleHash: 'c'.repeat(64) }).status).toBe('invalid');
  });

  it('detects deletion of final withdrawal and modified rationale against the pinned checkpoint', () => {
    const a = event('adopted');
    const b = event('withdrawn', 2, a);
    expect(inspect([a], [a, b]).status).toBe('invalid');
    expect(inspect([{ ...a, rationaleRef: 'changed' }], [a]).status).toBe('invalid');
  });

  it('rejects broken sequence, replayed decision refs and illegal terminal transitions', () => {
    const a = event('adopted');
    const b = event('withdrawn', 2, a);
    expect(inspect([a, { ...b, sequence: 3 }]).status).toBe('invalid');
    expect(inspect([a, { ...b, decisionRef: a.decisionRef }]).status).toBe('invalid');
    expect(inspect([a, b, event('adopted', 3, b)]).status).toBe('invalid');
    expect(inspect([a, { ...b, previousHash: null }]).status).toBe('invalid');
  });

  it('refuses invalid time, future events and non-monotonic recorded time', () => {
    const a = event('adopted');
    for (const recordedAt of ['2026-12-20', '2026-12-20T13:00:00.000Z', '2026-02-30T10:00:00.000Z']) {
      expect(inspect([{ ...a, recordedAt }]).status).toBe('invalid');
    }
    const b = event('withdrawn', 2, a);
    expect(inspect([a, { ...b, recordedAt: '2026-12-20T09:00:00.000Z' }]).status).toBe('invalid');
  });

  it('requires a distinct successor for supersession and refuses unknown fields', () => {
    const a = event('adopted');
    const b = event('superseded', 2, a);
    expect(inspect([a, b]).status).toBe('invalid');
    expect(inspect([a, { ...b, replacementCandidateHash: subject.candidateHash }]).status).toBe('invalid');
    expect(inspect([a, { ...b, replacementCandidateHash: 'c'.repeat(64) }])).toMatchObject({ status: 'structurally_consistent', state: 'superseded', publicationAuthorized: false });
    expect(inspect([{ ...a, approved: true } as DecisionEvent]).status).toBe('invalid');
  });
});
