import { z } from 'zod'
export const TRANSFER_ENROLLMENT_PREFIX = 'exit-transfer-enrollment.'
const principal = z.string().min(1).max(200).regex(/^[A-Za-z0-9._:@-]+$/)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const instant = z.int().positive().max(8_640_000_000_000_000)
const key = z.strictObject({ principalId: principal, enrollmentId: z.uuid(), spkiDerBase64: z.string().min(40).max(256).regex(/^[A-Za-z0-9+/]+={0,2}$/) })
/** Adopted identity enrollment only. No assertion of row/content/disclosure authority. */
export const transferEnrollmentSchema = z.strictObject({
  schema: z.literal('ue.exit-transfer-enrollment.v1'), state: z.enum(['active', 'revoked']),
  organizationId: z.uuid(), programmeId: z.uuid(), operationId: z.uuid(), manifestSha256: digest,
  initiatedBy: principal, providerPrincipalId: principal, recipient: key.extend({encryption:z.strictObject({algorithm:z.literal('RSA-OAEP-256'),spkiDerBase64:z.string().min(200).max(2048).regex(/^[A-Za-z0-9+/]+={0,2}$/),sha256:digest}).optional()}), destination: key,
  witnessId: principal, witnessKeySha256: digest, validFrom: instant, expiresAt: instant,
  minimumRetentionUntil: instant, sourceInstrument: z.string().trim().min(10).max(2000),
}).refine(value => value.expiresAt > value.validFrom && value.minimumRetentionUntil >= value.expiresAt &&
  value.recipient.enrollmentId !== value.destination.enrollmentId && value.recipient.spkiDerBase64 !== value.destination.spkiDerBase64)
export type TransferEnrollmentPolicy = z.infer<typeof transferEnrollmentSchema>

export function transferEnrollmentPolicyProblem(key: string, content: unknown): string | null {
  if (!key.startsWith(TRANSFER_ENROLLMENT_PREFIX)) return null
  const parsed = transferEnrollmentSchema.safeParse(content)
  return parsed.success && key === TRANSFER_ENROLLMENT_PREFIX + parsed.data.operationId
    ? null : 'TRANSFER_ENROLLMENT_POLICY_INVALID'
}
