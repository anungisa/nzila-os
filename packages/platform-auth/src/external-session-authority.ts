import { z } from 'zod'

/** Persisted at session INSERT. Runtime identity has no device_info UPDATE. */
const externalAuthorityInputSchema = z.strictObject({
  kind: z.literal('union-eyes-oidc-v1'),
  attemptId: z.uuid(),
  providerId: z.uuid(),
  providerVersion: z.number().int().positive(),
})
const externalAuthoritySchema = externalAuthorityInputSchema.extend({
  bindingId: z.uuid(),
  bindingVerifiedAt: z.iso.datetime({ offset: true }),
  providerIdentitySha256: z.string().regex(/^[a-f0-9]{64}$/),
})
const externalDeviceInfoSchema = z.strictObject({
  purpose: z.literal('external-provider-session-v1'),
  externalAuthority: externalAuthoritySchema,
})
export type ExternalProviderSessionAuthorityInput = z.infer<typeof externalAuthorityInputSchema>
export type ExternalProviderSessionAuthority = z.infer<typeof externalAuthoritySchema>
export interface ExternalProviderSessionReadback {
  sessionId: string
  userId: string
  organizationId: string | null
  expiresAt: Date
  authority: ExternalProviderSessionAuthority
}
type Validator = (session: Readonly<ExternalProviderSessionReadback>) => Promise<void>
const validators = new Map<ExternalProviderSessionAuthority['kind'], Validator>()

/** Server-owned application initialization only. No request can install a proof. */
export function registerExternalProviderSessionAuthority(
  kind: ExternalProviderSessionAuthority['kind'], validator: Validator,
): void {
  if (kind !== 'union-eyes-oidc-v1' || typeof validator !== 'function') throw new Error('Unsupported external session authority')
  const current = validators.get(kind)
  if (current && current !== validator) throw new Error('External session authority is already registered')
  validators.set(kind, validator)
}

export function externalProviderSessionDeviceInfo(
  input: ExternalProviderSessionAuthorityInput,
  binding: { id: string; verifiedAt: string; providerIdentitySha256: string },
): z.infer<typeof externalDeviceInfoSchema> {
  return externalDeviceInfoSchema.parse({ purpose: 'external-provider-session-v1', externalAuthority: {
    ...externalAuthorityInputSchema.parse(input), bindingId: binding.id, bindingVerifiedAt: binding.verifiedAt,
    providerIdentitySha256: binding.providerIdentitySha256,
  } })
}

/** Unknown/malformed tags or an absent application validator always deny. */
export async function requireExternalProviderSessionAuthority(
  session: Omit<ExternalProviderSessionReadback, 'authority'>,
  deviceInfo: unknown,
): Promise<void> {
  if (!deviceInfo || typeof deviceInfo !== 'object' || Array.isArray(deviceInfo)) return
  const record = deviceInfo as Record<string, unknown>
  if (record.purpose !== 'external-provider-session-v1' && !Object.hasOwn(record, 'externalAuthority')) return
  const parsed = externalDeviceInfoSchema.parse(deviceInfo)
  const validate = validators.get(parsed.externalAuthority.kind)
  if (!validate) throw new Error('External provider session authority is unavailable')
  await validate(Object.freeze({ ...session, authority: Object.freeze(parsed.externalAuthority) }))
}
