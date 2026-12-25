import { withApi } from '@/lib/api/framework'
import { proofRecoveryIdentifier, proofRecoveryTransaction } from '@/lib/operations/proof-recovery-api'
import { proposeProofRecovery } from '@/lib/audit/decision-proof-recovery'
import { proofRecoveryRequestBody } from '@/lib/audit/decision-proof-recovery-contract'
export const dynamic = 'force-dynamic'
export const POST = withApi({ auth: { required: true }, rlsOrgContext: false, body: proofRecoveryRequestBody, successStatus: 201, openapi: { tags: ['Operations'], summary: 'Governed proof recovery metadata and admission' } },
  async ({ request, userId, organizationId, params, body }) => {
    const decisionId = proofRecoveryIdentifier(params.decisionId)
    
    return proofRecoveryTransaction(request, userId, organizationId, (exec, actor, deps) => proposeProofRecovery(exec, deps, actor, decisionId, body), true)
  })
