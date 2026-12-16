/** Complete, bounded principal fence for the existing kernel's target-owned issuance path. */
import { AuthorityStoreError, type SqlExecutor } from '@/lib/authority/store/executor'

export async function interventionRelatedPrincipals(exec: SqlExecutor, organizationId: string, mandateId: string,
  proposedApprovers: readonly string[] = []) {
  if (proposedApprovers.length > 10) throw new AuthorityStoreError('PRECONDITION', 'INTERVENTION_APPROVER_BOUND_EXCEEDED')
  const { rows } = await exec.query<{ principal: string }>(`SELECT DISTINCT principal FROM (
    SELECT unnest(r.named_approver_ids::text[]) AS principal FROM public.ue_authority_approval_requests r
      WHERE r.organization_id=$1 AND r.subject_type='issuance:governance_review' AND r.subject_id=$2 AND r.status IN ('open','satisfied')
    UNION SELECT d.authority_line_user_id::text FROM public.ue_authority_approval_decisions d
      JOIN public.ue_authority_approval_requests r ON r.organization_id=d.organization_id AND r.id=d.approval_request_id
      WHERE r.organization_id=$1 AND r.subject_type='issuance:governance_review' AND r.subject_id=$2
        AND r.status IN ('open','satisfied') AND d.decision='approved'
  ) participants LIMIT 201`, [organizationId, mandateId])
  if (rows.length > 200) throw new AuthorityStoreError('PRECONDITION', 'INTERVENTION_PARTICIPANT_BOUND_EXCEEDED')
  return [...new Set([...proposedApprovers, ...rows.map(row => row.principal)])].sort()
}
