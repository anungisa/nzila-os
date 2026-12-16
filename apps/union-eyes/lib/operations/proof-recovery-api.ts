import { z } from 'zod'
import { proofRecoveryEnabled } from '@/lib/audit/decision-proof-registry-mode'
import { ErrorCode } from '@/lib/api/errors'
import { ApiError } from '@/lib/api/framework'
import { AuthorityStoreError } from '@/lib/authority/store/executor'
import { withRLSContext } from '@/lib/db/with-rls-context'
import { drizzleExecutor, kernelDeps } from '@/lib/authority/store/route-adapter'
import { assertOperationalRequestOrganization } from './control-api'

export function proofRecoveryIdentifier(value: unknown) {
  const id = z.guid().safeParse(value)
  if (!id.success) throw ApiError.badRequest('A canonical proof or recovery identifier is required')
  return id.data
}
export function proofRecoveryError(error: unknown): never {
  if (error instanceof AuthorityStoreError) {
    if (error.code === 'DENIED') throw ApiError.forbidden('Current scoped proof recovery authority required')
    if (error.message === 'PROOF_RECOVERY_STORAGE_UNAVAILABLE') throw new ApiError(ErrorCode.SERVICE_UNAVAILABLE, 'Proof recovery storage is unavailable')
    if (error.code === 'NOT_FOUND') throw ApiError.notFound('Proof recovery record')
    if (error.code === 'INVALID_CONTEXT') throw ApiError.badRequest('Invalid proof recovery request')
    throw ApiError.conflict('Proof recovery state or governing evidence changed. Refresh before continuing.')
  }
  // Raw provider/database errors must not cross the operational metadata boundary.
  throw ApiError.internal('Proof recovery could not be verified')
}
export async function proofRecoveryTransaction<T>(request: Request, userId: string | undefined | null, organizationId: string | undefined | null,
  work: (exec: ReturnType<typeof drizzleExecutor>, actor: { userId: string; organizationId: string }, deps: typeof kernelDeps) => Promise<T>, mutation = false) {
  if (!userId || !organizationId) throw ApiError.unauthorized()
  assertOperationalRequestOrganization(request, organizationId)
  if (mutation) {
    let enabled: boolean
    try { enabled = proofRecoveryEnabled() } catch { throw new ApiError(ErrorCode.SERVICE_UNAVAILABLE, 'Proof recovery configuration is unavailable') }
    if (!enabled) throw new ApiError(ErrorCode.SERVICE_UNAVAILABLE, 'Governed proof recovery is not enabled')
  }
  return withRLSContext({ organizationId }, tx => work(drizzleExecutor(tx), { userId, organizationId }, kernelDeps)).catch(proofRecoveryError)
}

/** Metadata remains readable during rollout; invalid mutation configuration is displayed as disabled. */
export function proofRecoveryDisplayEnabled(): boolean {
  try { return proofRecoveryEnabled() } catch { return false }
}
