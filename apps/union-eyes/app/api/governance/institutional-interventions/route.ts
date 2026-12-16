/** Target-owned intervention mandate actions; organization and actor always come from the canonical request. */
import { z } from 'zod'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import { recordInterventionTransition } from '@/lib/authority/store/institutional-restoration'
import { verifyInterventionEvidenceIn } from '@/lib/governance/intervention-evidence'
import { withApi } from '@/lib/api/framework'
import { kernelDeps } from '@/lib/authority/store/route-adapter'
import { requestTargetInterventionMandate, issueTargetInterventionMandate, revokeTargetInterventionMandate } from '@/lib/authority/store/institutional-intervention'
import { GOVERNANCE_AUTHORITY_AUTH, parseBody, requireActor, runAuthority } from '@/lib/governance/authority-route-support'

export const dynamic = 'force-dynamic'
const policy = { policyVersionId: z.guid(), policyContentSha256: z.string().regex(/^[a-f0-9]{64}$/) }
const action = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('request'), ...policy, namedApproverIds: z.array(z.string().min(1).max(255)).min(1).max(10) }),
  z.strictObject({ action: z.literal('issue'), ...policy, approvalRequestId: z.guid() }),
  z.strictObject({ action: z.literal('revoke'), mandateId: z.guid() }),
  z.strictObject({ action: z.literal('record_transition'), transitionVersionId:z.guid(), transitionContentSha256:z.string().regex(/^[a-f0-9]{64}$/) }),
])
export const POST = withApi({ auth: GOVERNANCE_AUTHORITY_AUTH, rlsOrgContext: false,
  openapi: { tags: ['Governance'], summary: 'Govern an independently admitted intervention mandate and reconcile its restoration observation' } },
async ({ body, organizationId, userId }) => {
  const actor = requireActor({ organizationId, userId })
  const parsed = parseBody(body, action)
  if (!parsed.ok) return parsed.response
  const input = { ...parsed.data, organizationId: actor.organizationId, actorUserId: actor.userId }
  return runAuthority(actor, async (exec, tx) => {
    if (input.action === 'request' || input.action === 'issue') {
      const evidenceProof = await verifyInterventionEvidenceIn(tx, { organizationId: actor.organizationId, userId: actor.userId, policyVersionId: input.policyVersionId, policyContentSha256: input.policyContentSha256, ...(input.action === 'request' ? { namedApproverIds: input.namedApproverIds } : {}) })
      if (input.action === 'request') return requestTargetInterventionMandate(exec, kernelDeps, { ...input, evidenceProof })
      return issueTargetInterventionMandate(exec, kernelDeps, { ...input, evidenceProof })
    }
    if(input.action==='record_transition')return recordInterventionTransition(exec,kernelDeps,input,(entry)=>persistAtomicAudit(tx,entry))
    await revokeTargetInterventionMandate(exec, kernelDeps, input)
    return { mandateId: input.mandateId, disposition: 'revoked' }
  })
})
