/** Target-owned admission to existing review mandates. A parent proposal alone never reaches this writer. */
import { assertInterventionSuccessorAdmission, lockInterventionTransitionPolicies } from './institutional-restoration'
import { ACTIVE_RECUSAL_SQL } from '../common'
import { interventionRelatedPrincipals } from '@/lib/governance/intervention-read-set'
import { loadActiveIssuanceRule, loadIssuanceApproval } from './facts'
import { institutionalInterventionSchema, interventionInstrumentKey } from '@/lib/governance/institutional-intervention-contract'
import type { EnforcementDeps } from './enforce'
import { AuthorityStoreError, bindSessionActor, type SqlExecutor } from './executor'
import { readInstrumentHistory } from './governance-instruments'
import { requestIssuanceApproval, issueMandate, changeMandate } from './lifecycle'
import { requireUuids } from './mutations'
import { inspectAdoptedInterventionScope } from './parent-trusteeship'
import { assertInterventionEvidenceProof, type InterventionEvidenceProof } from '@/lib/governance/intervention-evidence'
import { lockAuthorityReadSet } from './read-lock'

type Input = { organizationId: string; actorUserId: string; policyVersionId: string; policyContentSha256: string; evidenceProof: InterventionEvidenceProof; namedApproverIds?: string[] }
const refuse = (message: string): never => { throw new AuthorityStoreError('PRECONDITION', message) }

async function admission(exec: SqlExecutor, deps: EnforcementDeps, i: Input) {
  requireUuids(i.organizationId, i.policyVersionId)
  await bindSessionActor(exec, i.actorUserId)
  await assertInterventionEvidenceProof(exec, i.evidenceProof, { organizationId: i.organizationId, userId: i.actorUserId, policyVersionId: i.policyVersionId, policyContentSha256: i.policyContentSha256 })
  await lockInterventionTransitionPolicies(exec,i.organizationId)
  const key = interventionInstrumentKey(i.organizationId)
  const history = await readInstrumentHistory(exec, { organizationId: i.organizationId, kind: 'policy', key })
  const adopted = history.versions.filter(v => v.approvedAt !== null).sort((a, b) => b.version - a.version)[0]
  if (!adopted || adopted.id !== i.policyVersionId || adopted.contentSha256 !== i.policyContentSha256) return refuse('INTERVENTION_TARGET_POLICY_STALE_OR_MISSING')
  const parsed = institutionalInterventionSchema.safeParse(adopted.content)
  if (!parsed.success || !parsed.data.targetMandate || parsed.data.constituentOrganizationId !== i.organizationId ||
      !parsed.data.allowedPowers.includes('review_governance_recovery')) return refuse('INTERVENTION_TARGET_SCOPE_REQUIRED')
  const policy = parsed.data, target = policy.targetMandate!
  if (target.trusteeUserId === adopted.authoredBy || target.trusteeUserId === adopted.approvedBy) return refuse('INTERVENTION_SELF_REVIEWED_POLICY')
  if (history.versions.some(v => {
    const previous = institutionalInterventionSchema.safeParse(v.content)
    return v.id !== adopted.id && previous.success && previous.data.targetMandate?.id === target.id
  })) return refuse('INTERVENTION_MANDATE_ID_REUSED')
  const predecessors=[]
  for(const version of history.versions.filter(v=>v.approvedAt!==null&&v.version<adopted.version).sort((a,b)=>b.version-a.version)){
    const previous=institutionalInterventionSchema.safeParse(version.content)
    if(!previous.success||!previous.data.targetMandate)continue
    const row=(await exec.query<{holder:string}>('SELECT principal_user_id AS holder FROM public.ue_authority_mandates WHERE organization_id=$1 AND id=$2',[i.organizationId,previous.data.targetMandate.id])).rows[0]
    if(row)predecessors.push({version,mandateId:previous.data.targetMandate.id,holder:row.holder})
  }
  const participants = await interventionRelatedPrincipals(exec, i.organizationId, target.id, i.namedApproverIds)
  await lockAuthorityReadSet(exec, { organizationId: i.organizationId, principalUserId: i.actorUserId,
    relatedPrincipalIds: [target.trusteeUserId,...predecessors.map(p=>p.holder), ...participants], resourceIds: [...target.reviewIds,...predecessors.map(p=>p.mandateId)] })
  const parent = (await exec.query<{ parent: string | null }>('SELECT parent_id::text AS parent FROM public.organizations WHERE id=$1 FOR SHARE', [i.organizationId])).rows[0]?.parent
  if (parent !== policy.parentOrganizationId) return refuse('INTERVENTION_DIRECT_PARENT_REQUIRED')

  await exec.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`ue_instrument:${i.organizationId}:policy:${key}`])
  await exec.query(`SELECT id FROM public.ue_governance_instrument_versions WHERE organization_id=$1
    AND instrument_kind='policy' AND instrument_key=$2 FOR SHARE`, [i.organizationId, key])
  const fresh = await readInstrumentHistory(exec, { organizationId: i.organizationId, kind: 'policy', key })
  if (fresh.versions.filter(v => v.approvedAt !== null).sort((a,b) => b.version-a.version)[0]?.id !== adopted.id) return refuse('INTERVENTION_TARGET_POLICY_STALE_OR_MISSING')
  if(predecessors.length){
    const previous=predecessors[0]
    await assertInterventionSuccessorAdmission(exec,deps,{organizationId:i.organizationId,actorUserId:i.actorUserId,
      previous:{policyVersionId:previous.version.id,policyContentSha256:previous.version.contentSha256,mandateId:previous.mandateId},
      successor:{policyVersionId:adopted.id,policyContentSha256:adopted.contentSha256,mandateId:target.id}})
    for(const old of predecessors.slice(1)){
      const row=(await exec.query<{closed:boolean}>(`SELECT ((status='revoked' AND revoked_at<=statement_timestamp() AND revoked_by IS NOT NULL) OR
        (status IN ('active','suspended') AND expires_at<=statement_timestamp() AND revoked_at IS NULL AND revoked_by IS NULL)) AS closed
        FROM public.ue_authority_mandates WHERE organization_id=$1 AND id=$2 FOR SHARE`,[i.organizationId,old.mandateId])).rows[0]
      if(!row?.closed)return refuse('INTERVENTION_HISTORICAL_PREDECESSOR_UNRESOLVED')
    }
  }
  const at = deps.now?.() ?? new Date()
  const scope = await inspectAdoptedInterventionScope(exec, { ...policy, sourceInstrument: policy.governingInstrument,
    requestedPowers: ['review_governance_recovery'] }, at.getTime(), i.organizationId)
  if (scope.state !== 'parent_scope_recorded') return refuse(scope.reason ?? 'INTERVENTION_TARGET_POLICY_INVALID')
  const members = await deps.memberships(exec, i.organizationId, [target.trusteeUserId])
  if (members.filter(m => m.userId === target.trusteeUserId && m.organizationId === i.organizationId && m.status === 'active').length !== 1) return refuse('INTERVENTION_TARGET_REVIEWER_REQUIRED')
  const { rows } = await exec.query<{ id: string }>(`SELECT id::text FROM public.ue_authority_reviews
    WHERE organization_id=$1 AND id=ANY($2::uuid[])`, [i.organizationId, target.reviewIds])
  if (rows.length !== target.reviewIds.length) return refuse('INTERVENTION_TARGET_REVIEW_SCOPE_MISSING')
  return { id: target.id, organizationId: i.organizationId, issuerUserId: i.actorUserId, holderUserId: target.trusteeUserId,
    kind: 'governance_review' as const, powers: [...target.powers], scope: { resourceIds: [...target.reviewIds] },
    sourceInstrument: `institutional-intervention:${adopted.id}:${adopted.contentSha256}`,
    effectiveAt: new Date(policy.effectiveAt), expiresAt: new Date(policy.expiresAt) }
}

/** Exact adopted content supplies all mandate fields; no caller-selected powers, holder or duration. */
export async function requestTargetInterventionMandate(exec: SqlExecutor, deps: EnforcementDeps, i: Input & { namedApproverIds: string[] }) {
  const bound = await admission(exec, deps, i)
  const { rows } = await exec.query<{ id: string; named: string[] }>(`SELECT id::text, named_approver_ids::text[] AS named FROM public.ue_authority_approval_requests
    WHERE organization_id=$1 AND subject_type='issuance:governance_review' AND subject_id=$2 AND proposed_by=$3
      AND status IN ('open','satisfied')`, [i.organizationId, bound.id, i.actorUserId])
  if (rows.length > 1) return refuse('INTERVENTION_APPROVAL_RECONCILIATION_REQUIRED')
  if (rows.length === 1) {
    if (JSON.stringify([...rows[0].named].sort()) !== JSON.stringify([...new Set(i.namedApproverIds)].sort())) return refuse('INTERVENTION_APPROVER_SUBSTITUTION')
    return { mandateId: bound.id, approvalRequestId: rows[0].id, replayed: true }
  }
  const approvalRequestId = await requestIssuanceApproval(exec, deps, { ...bound, instrumentId: bound.id, namedApproverIds: i.namedApproverIds })
  return { mandateId: bound.id, approvalRequestId, replayed: false }
}

export async function issueTargetInterventionMandate(exec: SqlExecutor, deps: EnforcementDeps, i: Input & { approvalRequestId: string }) {
  const bound = await admission(exec, deps, i)
  const approval = await loadIssuanceApproval(exec, i.organizationId, i.approvalRequestId)
  const rule = await loadActiveIssuanceRule(exec, i.organizationId, 'governance_review', 'issue')
  if (!approval || approval.status !== 'satisfied' || approval.subjectType !== 'issuance:governance_review' || approval.subjectId !== bound.id || !rule) return refuse('INTERVENTION_INDEPENDENT_APPROVAL_REQUIRED')
  const lines = [...new Set(approval.approvingLines)].filter(line => line !== i.actorUserId && line !== bound.holderUserId)
  const recusals = (await exec.query<{ principal_user_id: string }>(`SELECT principal_user_id FROM public.ue_authority_recusals
    WHERE organization_id=$1 AND principal_user_id=ANY($2::text[]) AND resource_type='approval_request' AND resource_id=$3
      AND ${ACTIVE_RECUSAL_SQL}`, [i.organizationId, lines, i.approvalRequestId])).rows
  const members = await deps.memberships(exec, i.organizationId, lines)
  const live = lines.filter(line => !recusals.some(row => row.principal_user_id === line) && members.filter(member => member.userId === line && member.organizationId === i.organizationId && member.status === 'active').length === 1)
  if (live.length < Math.max(1, rule.requiredIndependentApprovals)) return refuse('INTERVENTION_INDEPENDENT_APPROVAL_REQUIRED')
  return issueMandate(exec, deps, { ...bound, approvalRequestId: i.approvalRequestId })
}

/** Immediate revocation remains governed by the target's existing kernel rule, even if the policy expired. */
export async function revokeTargetInterventionMandate(exec: SqlExecutor, deps: EnforcementDeps,
  i: { organizationId: string; actorUserId: string; mandateId: string }) {
  requireUuids(i.organizationId, i.mandateId)
  await bindSessionActor(exec, i.actorUserId)
  const { rows } = await exec.query<{ source_instrument: string }>(`SELECT source_instrument FROM public.ue_authority_mandates
    WHERE organization_id=$1 AND id=$2 AND kind='governance_review'`, [i.organizationId, i.mandateId])
  if (rows.length !== 1 || !rows[0].source_instrument.startsWith('institutional-intervention:')) return refuse('INTERVENTION_TARGET_MANDATE_NOT_FOUND')
  return changeMandate(exec, deps, { organizationId: i.organizationId, issuerUserId: i.actorUserId, mandateId: i.mandateId, change: 'revoke' })
}
