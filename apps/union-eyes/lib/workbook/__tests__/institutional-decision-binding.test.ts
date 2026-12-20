import { describe, expect, it, vi } from 'vitest';

// Only this server-side unit fixture replaces the Next.js environment marker.
vi.mock('server-only', () => ({}));
import {
  hashInstitutionalDecisionProposal, inspectInstitutionalDecisionProposal,
  type InstitutionalDecisionProposal, type PinnedDecisionContext,
} from '../institutional-decision-binding';
import { hashDecisionSubject, hashDecisionEvent, type DecisionEvent } from '../../icra/traceability/decisionLineage';
import type { InstitutionalWorkbookReadContext } from '../institutional-access';

const org = '11111111-1111-4111-8111-111111111111';
const workbook = '22222222-2222-4222-8222-222222222222';
const assessment = '33333333-3333-4333-8333-333333333333';
const ceremony = '44444444-4444-4444-8444-444444444444';
const approval = '55555555-5555-4555-8555-555555555555';
const subject = { institutionId: org, assessmentId: assessment, candidateHash: 'a'.repeat(64), evidenceBundleHash: 'b'.repeat(64) };
const consentHash = 'c'.repeat(64);
const governingInstrumentHash = 'd'.repeat(64);
const asOf = '2026-12-20T12:00:00.000Z';
const first: DecisionEvent = {
  subjectHash: hashDecisionSubject(subject), sequence: 1, previousHash: null,
  decision: 'adopted', recordedAt: '2026-12-20T10:00:00.000Z',
  authorityRef: approval, consentRef: consentHash, decisionRef: ceremony,
  rationaleRef: 'institutional-minute-a', instrumentRef: governingInstrumentHash,
  replacementCandidateHash: null,
};
const { recordedAt: _recordedAt, ...intent } = first;
void _recordedAt;
const proposal: InstitutionalDecisionProposal = {
  version: '1.0.0', ceremonyId: ceremony, workbookId: workbook, subject,
  approvalRequestId: approval, governingInstrumentHash, consentHash,
  checkpoint: { count: 0, headHash: null }, proposedAt: '2026-12-20T09:00:00.000Z', event: intent,
};
const pinned: PinnedDecisionContext = {
  proposalHash: hashInstitutionalDecisionProposal(proposal),
  subject, workbookId: workbook, governingInstrumentHash, consentHash,
  checkpoint: { count: 0, headHash: null },
};
const current = { institutionId: org, workbookId: workbook, consentHash } satisfies Pick<InstitutionalWorkbookReadContext, 'institutionId' | 'workbookId' | 'consentHash'>;
function db() {
  const rows = ['66666666-6666-4666-8666-666666666666', '77777777-7777-4777-8777-777777777777'].map((id, i) => ({
    id: approval, organization_id: org, subject_type: 'oci_decision_subject', subject_id: ceremony,
    status: 'satisfied', risk_class: 'high', required_approvals: 2,
    proposed_by: 'proposer', subject_author_id: 'author', decided_at: '2026-12-20T09:30:00.000Z',
    vote_id: id, vote_org: org, vote_request: approval, approver_user_id: 'reviewer-' + i,
    authority_line_user_id: 'reviewer-' + i, delegation_id: null, decision: 'approved',
    vote_decided_at: '2026-12-20T09:30:00.000Z',
  }));
  return { query: vi.fn().mockResolvedValue({ rows }) };
}

describe('OCI immutable decision ceremony binding', () => {
  it('converges exact subject, consent, checkpoint and recorded approval without granting authority', async () => {
    const exec = db();
    const result = await inspectInstitutionalDecisionProposal(exec, current, pinned, proposal, [], asOf);
    expect(result).toMatchObject({ status: 'recorded_approval_matches', adoptionAuthorized: false, publicationAuthorized: false });
    expect(exec.query).toHaveBeenCalledTimes(1);
    expect(exec.query.mock.calls[0]![1]).toEqual([org, approval, ceremony]);
  });
  it('refuses changed content, instrument, consent, rationale or event type before querying approval', async () => {
    for (const changed of [
      { ...proposal, subject: { ...subject, candidateHash: 'f'.repeat(64) } },
      { ...proposal, governingInstrumentHash: 'f'.repeat(64) },
      { ...proposal, consentHash: 'f'.repeat(64) },
      { ...proposal, event: { ...intent, rationaleRef: 'changed' } },
      { ...proposal, event: { ...intent, decision: 'declined' as const } },
    ]) {
      const exec = db();
      expect((await inspectInstitutionalDecisionProposal(exec, current, pinned, changed, [], asOf)).status).toBe('unestablished');
      expect(exec.query).not.toHaveBeenCalled();
    }
  });
  it('refuses changed workbook, withdrawn/reissued consent and stale history', async () => {
    for (const scope of [{ ...current, workbookId: assessment }, { ...current, consentHash: 'f'.repeat(64) }]) {
      const exec = db();
      expect((await inspectInstitutionalDecisionProposal(exec, scope, pinned, proposal, [], asOf)).status).toBe('unestablished');
      expect(exec.query).not.toHaveBeenCalled();
    }
    expect((await inspectInstitutionalDecisionProposal(db(), current, pinned, proposal, [first], asOf)).status).toBe('unestablished');
  });
  it('refuses reusing a ceremony or approval for another event, even under a fresh hash', async () => {
    const checkpoint = { count: 1, headHash: hashDecisionEvent(first) };
    const next = { ...proposal, checkpoint, event: { ...intent, sequence: 2, previousHash: checkpoint.headHash, decision: 'disputed' as const } };
    const pin = { ...pinned, checkpoint, proposalHash: hashInstitutionalDecisionProposal(next) };
    expect((await inspectInstitutionalDecisionProposal(db(), current, pin, next, [first], asOf)).status).toBe('unestablished');
  });
  it('refuses a coherent-looking proposal with incorrect embedded references', async () => {
    for (const event of [{ ...intent, authorityRef: ceremony }, { ...intent, consentRef: 'f'.repeat(64) }, { ...intent, instrumentRef: 'f'.repeat(64) }, { ...intent, decisionRef: approval }]) {
      const next = { ...proposal, event };
      const pin = { ...pinned, proposalHash: hashInstitutionalDecisionProposal(next) };
      expect((await inspectInstitutionalDecisionProposal(db(), current, pin, next, [], asOf)).status).toBe('unestablished');
    }
  });
  it('cannot convert missing kernel evidence into an authorization', async () => {
    const exec = { query: vi.fn().mockResolvedValue({ rows: [] }) };
    expect(await inspectInstitutionalDecisionProposal(exec, current, pinned, proposal, [], asOf)).toMatchObject({
      status: 'unestablished', adoptionAuthorized: false, publicationAuthorized: false,
    });
  });
});

it('refuses approval outside the proposal-to-recording window', async () => {
  for (const timestamp of ['2026-12-20T08:59:00.000Z', '2026-12-20T12:01:00.000Z']) {
    const exec = db();
    const original = await exec.query();
    exec.query.mockClear();
    exec.query.mockResolvedValue({ rows: original.rows.map((row: Record<string, unknown>) => ({
      ...row, decided_at: timestamp, vote_decided_at: timestamp,
    })) });
    expect((await inspectInstitutionalDecisionProposal(exec, current, pinned, proposal, [], asOf)).status).toBe('unestablished');
  }
});

it('does not let a caller supply the eventual recording timestamp inside the approval intent', async () => {
  const next = { ...proposal, event: { ...intent, recordedAt: first.recordedAt } };
  const pin = { ...pinned, proposalHash: hashInstitutionalDecisionProposal(next) };
  const exec = db();
  expect((await inspectInstitutionalDecisionProposal(exec, current, pin, next, [], asOf)).status).toBe('unestablished');
  expect(exec.query).not.toHaveBeenCalled();
});

it('refuses a proposal dated after the current transaction clock', async () => {
  const next = { ...proposal, proposedAt: '2026-12-20T13:00:00.000Z' };
  const pin = { ...pinned, proposalHash: hashInstitutionalDecisionProposal(next) };
  expect((await inspectInstitutionalDecisionProposal(db(), current, pin, next, [], asOf)).status).toBe('unestablished');
});
