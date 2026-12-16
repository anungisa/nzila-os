import { withApi } from '@/lib/api/framework'
import { proofRecoveryDisplayEnabled, proofRecoveryIdentifier, proofRecoveryTransaction } from '@/lib/operations/proof-recovery-api'
import { readProofRecoveryDetails } from '@/lib/audit/decision-proof-recovery'
export const dynamic = 'force-dynamic'
export const GET = withApi({ auth: { required: true }, rlsOrgContext: false,  openapi: { tags: ['Operations'], summary: 'Governed proof recovery metadata and admission' } },
  async ({ request, userId, organizationId, params }) => {
    const decisionId = proofRecoveryIdentifier(params.decisionId)
    
    const result = await proofRecoveryTransaction(request, userId, organizationId, (exec, actor, deps) => readProofRecoveryDetails(exec, deps, actor, decisionId))
    return { ...result, recoveryEnabled: proofRecoveryDisplayEnabled() }
  })
