/**
 * OCI collective approval: read the existing authority kernel's durable
 * approval records. A satisfied approval ceremony is NOT an OCI adoption
 * decision. The subject binding must come from independent governed storage,
 * not a request body; this function does not resolve that binding or confer
 * any authority. No publication or mutation path.
 */
import 'server-only';
import { isUuid, isPrincipalId, type SqlExecutor } from '@/lib/authority/store/executor';

export interface CollectiveApprovalBinding {
  readonly institutionId: string;
  readonly subjectId: string;
  readonly approvalRequestId: string;
}

type ApprovalInspection =
  | { readonly status: 'unestablished' | 'not_satisfied'; readonly adoptionAuthorized: false; readonly publicationAuthorized: false }
  | { readonly status: 'recorded_satisfied'; readonly independentApprovals: number; readonly adoptionAuthorized: false; readonly publicationAuthorized: false };

interface ApprovalRow {
  id: string;
  organization_id: string;
  subject_type: string;
  subject_id: string;
  status: string;
  risk_class: string;
  required_approvals: number;
  proposed_by: string;
  subject_author_id: string | null;
  decided_at: Date | string | null;
  vote_id: string | null;
  vote_org: string | null;
  vote_request: string | null;
  approver_user_id: string | null;
  authority_line_user_id: string | null;
  delegation_id: string | null;
  decision: string | null;
  vote_decided_at: Date | string | null;
}

const refusal = (status: 'unestablished' | 'not_satisfied'): ApprovalInspection =>
  Object.freeze({ status, adoptionAuthorized: false, publicationAuthorized: false });

function instant(value: unknown): number {
  return value instanceof Date ? value.getTime() : typeof value === 'string' ? Date.parse(value) : NaN;
}

/**
 * Use ONLY in an already authorized, tenant-scoped transaction. One query
 * keeps request status and votes on the same statement snapshot. No rationale
 * or personal voter details are returned to the caller. SQL/read failures
 * propagate; no fallback to supplied evidence or weaker authorization.
 */
export async function inspectCollectiveApproval(
  exec: SqlExecutor,
  binding: CollectiveApprovalBinding,
  /** Optional latest permissible approval instant for a subsequent decision event. */
  notAfter?: string,
  notBefore?: string,
): Promise<ApprovalInspection> {
  if (![binding.institutionId, binding.subjectId, binding.approvalRequestId].every(isUuid)) {
    return refusal('unestablished');
  }
  const { rows } = await exec.query<ApprovalRow>(
    `SELECT r.id::text AS id, r.organization_id::text AS organization_id, r.subject_type,
            r.subject_id::text AS subject_id, r.status, r.risk_class, r.required_approvals,
            r.proposed_by, r.subject_author_id, r.decided_at,
            d.id::text AS vote_id, d.organization_id::text AS vote_org,
            d.approval_request_id::text AS vote_request, d.approver_user_id,
            d.authority_line_user_id, d.delegation_id::text AS delegation_id,
            d.decision, d.decided_at AS vote_decided_at
       FROM public.ue_authority_approval_requests r
       LEFT JOIN public.ue_authority_approval_decisions d
         ON d.approval_request_id = r.id AND d.organization_id = r.organization_id
      WHERE r.organization_id = $1::uuid AND r.id = $2::uuid
        AND r.subject_id = $3::uuid AND r.subject_type = 'oci_decision_subject'`,
    [binding.institutionId, binding.approvalRequestId, binding.subjectId],
  );
  const first = rows[0];
  if (!first || first.id !== binding.approvalRequestId ||
      first.organization_id !== binding.institutionId || first.subject_id !== binding.subjectId ||
      first.subject_type !== 'oci_decision_subject') return refusal('unestablished');
  if (!['open', 'satisfied', 'rejected', 'withdrawn'].includes(first.status)) return refusal('unestablished');
  if (first.status !== 'satisfied') return refusal('not_satisfied');

  const decidedAt = instant(first.decided_at);
  const latest = notAfter === undefined ? Infinity : instant(notAfter);
  const earliest = notBefore === undefined ? -Infinity : instant(notBefore);
  if ((notAfter !== undefined && !Number.isFinite(latest)) ||
      (notBefore !== undefined && !Number.isFinite(earliest)) || earliest > latest ||
      decidedAt > latest || decidedAt < earliest) return refusal('unestablished');
  if (!['high', 'critical'].includes(first.risk_class) || !Number.isSafeInteger(first.required_approvals) ||
      first.required_approvals < 2 || !isPrincipalId(first.proposed_by) ||
      (first.subject_author_id !== null && !isPrincipalId(first.subject_author_id)) ||
      !Number.isFinite(decidedAt)) return refusal('unestablished');

  const ids = new Set<string>();
  const principals = new Set<string>();
  for (const row of rows) {
    if (row.id !== first.id || row.organization_id !== first.organization_id ||
        row.subject_type !== first.subject_type || row.subject_id !== first.subject_id ||
        row.status !== first.status || row.risk_class !== first.risk_class ||
        row.required_approvals !== first.required_approvals || row.proposed_by !== first.proposed_by ||
        row.subject_author_id !== first.subject_author_id || instant(row.decided_at) !== decidedAt ||
        !isUuid(row.vote_id) || ids.has(row.vote_id) || row.vote_org !== first.organization_id ||
        row.vote_request !== first.id || !isPrincipalId(row.approver_user_id) ||
        row.approver_user_id !== row.authority_line_user_id || row.delegation_id !== null ||
        row.decision !== 'approved' || principals.has(row.approver_user_id) ||
        row.approver_user_id === first.proposed_by || row.approver_user_id === first.subject_author_id ||
        !Number.isFinite(instant(row.vote_decided_at)) || instant(row.vote_decided_at) > decidedAt ||
        instant(row.vote_decided_at) < earliest) {
      return refusal('unestablished');
    }
    ids.add(row.vote_id);
    principals.add(row.approver_user_id);
  }
  if (principals.size !== first.required_approvals) return refusal('unestablished');
  return Object.freeze({ status: 'recorded_satisfied', independentApprovals: principals.size,
    adoptionAuthorized: false, publicationAuthorized: false });
}
