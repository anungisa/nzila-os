import { sql } from 'drizzle-orm'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { databaseResultRows } from '@/lib/db/result-rows'
import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
import { instrumentContentHash, readInstrumentHistory } from '@/lib/authority/store/governance-instruments'
import { loadIssuanceApproval } from '@/lib/authority/store/facts'
import { requireOperationalAdministrator } from '@/lib/operations/control-authority'
import type { OperationalActor } from '@/lib/operations/control-contract'
import { narSigningIdentityInstrumentKey, narSigningIdentityLifecycleSchema, narSigningIdentitySuccessorAllowed, type NarSigningIdentityLifecycle } from './nar-signing-identity-contract'

/** Read-only governance admission. The existing signer, secret resolver and environment are deliberately not dependencies.
 * Document references are reviewed declarations, not fresh provider verification. Even activation_approved is nonexecuting.
 */
export async function readNarSigningIdentityLifecycle(tx: RLSTx, actor: OperationalActor, identityId: string) {
  await requireOperationalAdministrator(tx, actor)
  const key = narSigningIdentityInstrumentKey(actor.organizationId, identityId)
  const exec = drizzleExecutor(tx)
  const history = await readInstrumentHistory(exec, { organizationId: actor.organizationId, kind: 'policy', key })
  const executionAdmission = 'separate_critical_execution_approval_live_actor_provider_authority_and_native_fence_required' as const
  const nonexecuting = { activationExecuted: false as const, providerVerified: false as const, signingAuthorized: false as const,
    providerDeletionAuthorized: false as const, historicalKeyRetention: 'residual_verification_obligations_require_independent_closure' as const,
    sealIdentityBinding: 'versioned_cryptographic_domain_binding_requires_qualification' as const, executionAdmission }
  const unavailable = { state: 'adoption_required' as const, identity: null, ...nonexecuting }
  if (!history.current) return unavailable
  const [clock] = databaseResultRows<{ now: string }>(await tx.execute(sql`SELECT clock_timestamp()::text AS now`))
  const now = Date.parse(clock?.now ?? '')
  if (!Number.isFinite(now)) throw new Error('UE_NAR_SIGNING_IDENTITY_CLOCK_UNAVAILABLE')
  const versions = history.versions.filter(version => version.approvedAt !== null).sort((a, b) => a.version - b.version)
  if (versions.length < 1 || versions.length > 5 || versions.at(-1)?.id !== history.current.id) return unavailable
  let previous: { content: NarSigningIdentityLifecycle; versionId: string; digest: string } | null = null
  for (const version of versions) {
    const parsed = narSigningIdentityLifecycleSchema.safeParse(version.content)
    if (!parsed.success || narSigningIdentityInstrumentKey(parsed.data.organizationId, parsed.data.identityId) !== key
      || instrumentContentHash(version.content) !== version.contentSha256 || !version.approvalRequestId
      || !version.approvedBy || version.approvedBy === version.authoredBy || !Number.isFinite(Date.parse(version.approvedAt!))
      || Date.parse(version.approvedAt!) > now) return unavailable
    const approval = await loadIssuanceApproval(exec, actor.organizationId, version.approvalRequestId)
    if (!approval || approval.status !== 'satisfied' || approval.subjectType !== 'instrument_version' || approval.subjectId !== version.id
      || !approval.approvingLines.includes(version.approvedBy) || approval.approvingLines.includes(version.authoredBy)) return unavailable
    if (previous) {
      if (parsed.data.predecessor?.versionId !== previous.versionId || parsed.data.predecessor.contentSha256 !== previous.digest
        || !narSigningIdentitySuccessorAllowed(previous.content, parsed.data)) return unavailable
    } else if (parsed.data.sequence !== 1 || parsed.data.state !== 'enrolled' || parsed.data.predecessor !== null) return unavailable
    previous = { content: parsed.data, versionId: version.id, digest: version.contentSha256 }
  }
  const current = previous!
  const window = current.content.activationWindow
  return { state: 'adopted' as const, identity: current.content, version: { id: current.versionId, digest: current.digest },
    activationApprovalEffective: !!window && now >= Date.parse(window.notBefore) && now < Date.parse(window.expiresAt),
    ...nonexecuting,
    historicalVerificationReview: current.content.state === 'revoked' ? 'revocation_review_required' as const : 'provider_qualification_required' as const }
}
