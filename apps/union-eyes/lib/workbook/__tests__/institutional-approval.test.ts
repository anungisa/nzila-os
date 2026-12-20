import { describe, expect, it, vi } from 'vitest';

// Only this server-side unit fixture replaces the Next.js environment marker.
vi.mock('server-only', () => ({}));
import { inspectCollectiveApproval, type CollectiveApprovalBinding } from '../institutional-approval';

const binding: CollectiveApprovalBinding = {
  institutionId: '11111111-1111-4111-8111-111111111111',
  subjectId: '22222222-2222-4222-8222-222222222222',
  approvalRequestId: '33333333-3333-4333-8333-333333333333',
};
const request = {
  id: binding.approvalRequestId, organization_id: binding.institutionId,
  subject_type: 'oci_decision_subject', subject_id: binding.subjectId,
  status: 'satisfied', risk_class: 'high', required_approvals: 2,
  proposed_by: 'proposer', subject_author_id: 'author',
  decided_at: '2026-12-20T10:00:00.000Z',
};
const vote = (id: string, user: string) => ({
  id, organization_id: binding.institutionId, approval_request_id: binding.approvalRequestId,
  approver_user_id: user, authority_line_user_id: user, delegation_id: null,
  decision: 'approved', decided_at: '2026-12-20T10:00:00.000Z',
});
const votes = [
  vote('44444444-4444-4444-8444-444444444444', 'reviewer-a'),
  vote('55555555-5555-4555-8555-555555555555', 'reviewer-b'),
];
function executor(rows: unknown[]) {
  const query = vi.fn().mockResolvedValue({ rows });
  return { query };
}
function joined(req = request, decisions = votes) {
  return decisions.map(v => ({ ...req, vote_id: v.id, vote_org: v.organization_id,
    vote_request: v.approval_request_id, approver_user_id: v.approver_user_id,
    authority_line_user_id: v.authority_line_user_id, delegation_id: v.delegation_id,
    decision: v.decision, vote_decided_at: v.decided_at }));
}
describe('OCI existing-kernel collective approval inspection', () => {
  it('reads the persisted request and votes in one scoped statement, never grants adoption', async () => {
    const db = executor(joined());
    expect(await inspectCollectiveApproval(db, binding)).toMatchObject({
      status: 'recorded_satisfied', independentApprovals: 2, adoptionAuthorized: false, publicationAuthorized: false,
    });
    expect(db.query).toHaveBeenCalledTimes(1);
    expect(db.query.mock.calls[0]![1]).toEqual([binding.institutionId, binding.approvalRequestId, binding.subjectId]);
  });
  it('refuses absent, cross-organization, wrong-subject and malformed approval records', async () => {
    for (const rows of [[], joined({ ...request, organization_id: 'foreign' }), joined({ ...request, subject_type: 'policy' }), joined({ ...request, subject_id: 'other' })]) {
      expect((await inspectCollectiveApproval(executor(rows), binding)).status).toBe('unestablished');
    }
  });
  it('refuses a satisfied flag without sufficient distinct nonconflicted votes', async () => {
    for (const rows of [joined(request, votes.slice(0, 1)), joined(request, [votes[0]!, {...votes[1]!, approver_user_id: 'reviewer-a', authority_line_user_id: 'reviewer-a'}]), joined(request, [votes[0]!, {...votes[1]!, approver_user_id: 'author', authority_line_user_id: 'author'}])]) {
      expect((await inspectCollectiveApproval(executor(rows), binding)).status).toBe('unestablished');
    }
  });
  it('does not accept delegation or rejection as a high-risk collective approval', async () => {
    for (const modified of [{ ...votes[1]!, delegation_id: 'delegated' as unknown as null }, {...votes[1]!, decision: 'rejected'}]) {
      expect((await inspectCollectiveApproval(executor(joined(request, [votes[0]!, modified])), binding)).status).toBe('unestablished');
    }
  });
  it('retains non-satisfied states and denies publication', async () => {
    for (const status of ['open','rejected','withdrawn']) {
      expect(await inspectCollectiveApproval(executor(joined({...request, status})), binding)).toMatchObject({
        status: 'not_satisfied', adoptionAuthorized: false, publicationAuthorized: false,
      });
    }
  });
});

describe('OCI reserved approval subjects are not generic approval authority', () => {
  it('refuses generic issuance of OCI decision and recourse subjects before any storage write', async () => {
    const { openApprovalRequest } = await import('../../authority/store/mutations');
    for (const subjectType of ['oci_decision_subject','oci_recourse_resolution','OCI_DECISION_SUBJECT',' oci_future_subject ']) {
      const db = executor([]);
      await expect(openApprovalRequest(db, { organizationId:binding.institutionId,
        subjectType,subjectId:binding.subjectId,proposedBy:'proposer',
        riskClass:'high',requiredApprovals:2,namedApproverIds:['reviewer-a','reviewer-b'],
      })).rejects.toThrow(/OCI_APPROVAL_SOURCE_NOT_QUALIFIED/);
      expect(db.query).not.toHaveBeenCalled();
    }
  });
  it('refuses generic votes even for named approvers or executive mandates on reserved subjects', async () => {
    const { decide } = await import('../../authority/kernel');
    const { APPROVAL_ID, NOW, ORG, U, facts, mandate, ref, request: authorityRequest } = await import('../../authority/__tests__/fixtures');
    for (const subjectType of ['oci_decision_subject','oci_recourse_resolution']) {
      const resource = {
        kind:'approval_request' as const,id:APPROVAL_ID,organizationId:ORG,subjectType,
        subjectId:binding.subjectId,proposedBy:U.registrar,subjectAuthorId:U.other,
        requiredApprovals:2,status:'open' as const,namedApproverIds:[U.president],
        eligibleCapacities:[],decisions:[],adverseUserIds:[],riskClass:'high' as const,
      };
      const ctx = facts(U.president,['executive'],{mandates:[mandate({
        principalUserId:U.president,kind:'executive_office',powers:['approve'],scope:{},grantedBy:U.other,
      })]});
      expect(decide(authorityRequest(U.president,'governance:approve',ref('approval_request',APPROVAL_ID)),ctx,resource,NOW).effect).toBe('deny');
    }
  });
});
