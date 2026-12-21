import { institutionEncryptionPublicKey } from './institution-key-capsule'
import { createPublicKey, type KeyObject } from 'node:crypto'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
import { instrumentContentHash, readInstrumentHistory } from '@/lib/authority/store/governance-instruments'
import { loadIssuanceApproval } from '@/lib/authority/store/facts'
import { requireOperationalAdministrator } from '@/lib/operations/control-authority'
import type { TenantExitActor } from './contract'
import type { ProviderTransferAttempt } from './provider-transfer-verification'
import { TRANSFER_ENROLLMENT_PREFIX, transferEnrollmentSchema, type TransferEnrollmentPolicy } from './transfer-enrollment-contract'

export type TransferEnrollment = Readonly<{
  contentExportAuthorized: false; versionId: string; contentSha256: string; policy: TransferEnrollmentPolicy;
  recipientKey: KeyObject; destinationKey: KeyObject; recipientEncryptionKey:KeyObject|null;
}>
const admitted = new WeakSet<object>()
export const isAdoptedTransferEnrollment = (value: unknown): value is TransferEnrollment =>
  typeof value === 'object' && value !== null && admitted.has(value)

function publicKey(value: string) {
  const bytes = Buffer.from(value, 'base64')
  if (bytes.toString('base64') !== value) throw Error('ENROLLMENT_KEY_INVALID')
  const key = createPublicKey({ key: bytes, format: 'der', type: 'spki' })
  if (key.type !== 'public' || key.asymmetricKeyType !== 'ed25519' || !key.export({ format: 'der', type: 'spki' }).equals(bytes)) throw Error('ENROLLMENT_KEY_INVALID')
  return key
}
/** The existing kernel instrument store supplies the exact latest approved enrollment.
 * No JSON body, self-signed key or older valid policy may substitute for this read.
 * Caller must reopen its own tenant transaction for each revalidation; never hold it over provider IO.
 * This establishes adopted key enrollment, not institutional content/transport authority.
 */
export async function readCurrentTransferEnrollment(tx: RLSTx, actor: TenantExitActor, attempt: ProviderTransferAttempt) {
  await requireOperationalAdministrator(tx, actor)
  if (actor.organizationId !== attempt.organizationId || actor.userId !== attempt.initiatedBy) return null
  const exec = drizzleExecutor(tx)
  const history = await readInstrumentHistory(exec, { organizationId: actor.organizationId, kind: 'policy', key: TRANSFER_ENROLLMENT_PREFIX + attempt.operationId })
  const version = history.current
  if (!version || version.id !== attempt.authorizationId || !version.approvedAt || !version.approvalRequestId ||
      !version.approvedBy || version.approvedBy === version.authoredBy || instrumentContentHash(version.content) !== version.contentSha256) return null
  const parsed = transferEnrollmentSchema.safeParse(version.content)
  if (!parsed.success) return null
  const policy = parsed.data, now = Date.now(), approvedAt = Date.parse(version.approvedAt)
  if (!Number.isFinite(approvedAt)) return null
  if (policy.state !== 'active' || policy.organizationId !== actor.organizationId || policy.programmeId !== attempt.programmeId ||
      policy.operationId !== attempt.operationId || policy.manifestSha256 !== attempt.manifestSha256 ||
      policy.initiatedBy !== attempt.initiatedBy || policy.providerPrincipalId !== attempt.providerPrincipalId ||
      policy.recipient.principalId !== attempt.recipientId || policy.destination.principalId !== attempt.destinationId ||
      policy.witnessId !== attempt.witnessId || policy.witnessKeySha256 !== attempt.witnessKeySha256 ||
      policy.validFrom > now || policy.expiresAt <= now || attempt.authorizedAt < policy.validFrom ||
      attempt.authorizedAt < approvedAt || attempt.expiresAt > policy.expiresAt ||
      attempt.requiredRetentionUntil < policy.minimumRetentionUntil) return null
  const approval = await loadIssuanceApproval(exec, actor.organizationId, version.approvalRequestId)
  if (!approval || approval.status !== 'satisfied' || approval.subjectType !== 'instrument_version' || approval.subjectId !== version.id ||
      !approval.approvingLines.includes(version.approvedBy) || approval.approvingLines.includes(version.authoredBy)) return null
  if(policy.recipient.encryption&&(await exec.query<{allowed:boolean}>('SELECT public.ue_exit_classification_current($1,$2,NULL) allowed',[actor.organizationId,version.id])).rows[0]?.allowed!==true)return null
  try {
    const value = Object.freeze({ contentExportAuthorized: false as const, versionId: version.id, contentSha256: version.contentSha256,
      policy: Object.freeze({ ...policy, recipient: Object.freeze({ ...policy.recipient, ...(policy.recipient.encryption ? {encryption:Object.freeze(policy.recipient.encryption)} : {}) }), destination: Object.freeze(policy.destination) }),
      recipientKey: publicKey(policy.recipient.spkiDerBase64), destinationKey: publicKey(policy.destination.spkiDerBase64),recipientEncryptionKey:policy.recipient.encryption?institutionEncryptionPublicKey(policy.recipient.encryption.spkiDerBase64,policy.recipient.encryption.sha256).key:null })
    admitted.add(value)
    return value
  } catch { return null }
}
