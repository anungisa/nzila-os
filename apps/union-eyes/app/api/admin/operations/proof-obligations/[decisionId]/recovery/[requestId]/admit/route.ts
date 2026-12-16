import { withApi } from '@/lib/api/framework'
import { proofRecoveryIdentifier, proofRecoveryTransaction } from '@/lib/operations/proof-recovery-api'
import { admitProofRecovery } from '@/lib/audit/decision-proof-recovery'
import { z } from 'zod'
const emptyBody = z.strictObject({})
export const dynamic = 'force-dynamic'
export const POST = withApi({ auth: { required: true }, rlsOrgContext: false, body: emptyBody, openapi: { tags: ['Operations'], summary: 'Governed proof recovery metadata and admission' } },
  async ({ request, userId, organizationId, params }) => {
    const decisionId = proofRecoveryIdentifier(params.decisionId)
    const requestId = proofRecoveryIdentifier(params.requestId)
    return proofRecoveryTransaction(request, userId, organizationId, (exec, actor, deps) => admitProofRecovery(exec, deps, actor, decisionId, requestId), true)
  })
