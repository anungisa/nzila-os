import { z } from 'zod'
import { withApi, ApiError } from '@/lib/api/framework'
import { proofRecoveryDisplayEnabled, proofRecoveryIdentifier, proofRecoveryTransaction } from '@/lib/operations/proof-recovery-api'
import { listProofRecoveryObligations } from '@/lib/audit/decision-proof-recovery'
export const dynamic = 'force-dynamic'
export const GET = withApi({ auth: { required: true }, rlsOrgContext: false, openapi: { tags: ['Operations'], summary: 'Scoped durable proof recovery metadata' } },
  async ({ request, userId, organizationId }) => {
    const search = new URL(request.url).searchParams
    const parsed = z.coerce.number().int().min(1).max(50).safeParse(search.get('limit') ?? 25)
    if (!parsed.success) throw ApiError.badRequest('Proof list limit must be from 1 to 50')
    const after = search.get('after')
    const options = { limit: parsed.data, ...(after ? { afterDecisionId: proofRecoveryIdentifier(after) } : {}) }
    const result = await proofRecoveryTransaction(request, userId, organizationId, (exec, actor, deps) => listProofRecoveryObligations(exec, deps, actor, options))
    return { ...result, recoveryEnabled: proofRecoveryDisplayEnabled() }
  })
