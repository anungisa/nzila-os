import { z } from 'zod'
import { instrumentContentHash } from '@/lib/authority/store/governance-instruments'

export const NAR_SIGNING_IDENTITY_PREFIX = 'nar-signing-identity.'
const uuid = z.uuid().transform(value => value.toLowerCase())
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const instant = z.iso.datetime({ offset: true })
const evidence = z.strictObject({ reference: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_.\/-]{2,199}$/), sha256: digest })
export const narSigningProviderIdentitySchema = z.strictObject({
  provider: z.literal('azure_key_vault_secret'),
  vaultOrigin: z.string().regex(/^https:\/\/[a-z][a-z0-9-]{1,22}[a-z0-9]\.vault\.azure\.net$/).refine(value => !value.includes('--')),
  secretName: z.literal('nar-signing-secret'),
  providerVersion: z.string().regex(/^[a-f0-9]{32}$/),
  keyId: z.string().regex(/^[a-f0-9]{32}$/),
  signatureAlgorithm: z.literal('hmac-sha256'),
}).refine(value => value.keyId === value.providerVersion, 'The NAR key identity must be the exact provider version.')
export const narSigningLifecycleStates = ['enrolled', 'qualified', 'activation_approved', 'verification_only', 'revoked'] as const
export type NarSigningLifecycleState = typeof narSigningLifecycleStates[number]

/** Existing append-only policy versions carry reviewed metadata only. No secret material or activation flag is accepted. */
export const narSigningIdentityLifecycleSchema = z.strictObject({
  schema: z.literal('ue.nar-signing-identity.v1'),
  organizationId: uuid,
  identityId: uuid,
  domain: z.literal('union-eyes-decision-proof'),
  identity: narSigningProviderIdentitySchema,
  identitySha256: digest,
  state: z.enum(narSigningLifecycleStates),
  sequence: z.number().int().min(1).max(5),
  predecessor: z.strictObject({ versionId: uuid, contentSha256: digest }).nullable(),
  reason: z.string().trim().min(10).max(1000),
  governingInstrument: evidence,
  qualification: z.strictObject({ providerIdentity: evidence, historicalVerification: evidence, rollback: evidence }).nullable(),
  activationWindow: z.strictObject({ notBefore: instant, expiresAt: instant }).nullable(),
}).superRefine((value, context) => {
  if (instrumentContentHash(value.identity) !== value.identitySha256)
    context.addIssue({ code: 'custom', path: ['identitySha256'], message: 'Provider identity digest differs.' })
  if ((value.sequence === 1) !== (value.predecessor === null) || (value.state === 'enrolled') !== (value.sequence === 1))
    context.addIssue({ code: 'custom', path: ['predecessor'], message: 'Enrollment starts a new exact identity; successors bind the retained predecessor.' })
  if (value.state !== 'enrolled' && value.state !== 'revoked' && value.qualification === null)
    context.addIssue({ code: 'custom', path: ['qualification'], message: 'Qualification evidence must be retained.' })
  if (value.state === 'enrolled' && (value.qualification !== null || value.activationWindow !== null))
    context.addIssue({ code: 'custom', message: 'Enrollment carries no qualification or activation authority.' })
  if ((value.state === 'activation_approved') !== (value.activationWindow !== null))
    context.addIssue({ code: 'custom', path: ['activationWindow'], message: 'Only activation approval carries a finite activation window.' })
  if (value.activationWindow) {
    const start = Date.parse(value.activationWindow.notBefore), end = Date.parse(value.activationWindow.expiresAt)
    if (end <= start || end - start > 86_400_000)
      context.addIssue({ code: 'custom', path: ['activationWindow'], message: 'Activation approval must expire within 24 hours.' })
  }
})
export type NarSigningIdentityLifecycle = z.infer<typeof narSigningIdentityLifecycleSchema>
export const narSigningIdentityInstrumentKey = (organizationId: string, identityId: string) =>
  `${NAR_SIGNING_IDENTITY_PREFIX}${uuid.parse(organizationId)}.${uuid.parse(identityId)}`

export function narSigningIdentityContentProblem(kind: string, key: string, content: unknown): string | null {
  const parsed = narSigningIdentityLifecycleSchema.safeParse(content)
  return kind === 'policy' && parsed.success && narSigningIdentityInstrumentKey(parsed.data.organizationId, parsed.data.identityId) === key
    ? null : 'Signing identity lifecycle requires an exact organization, stable identity, provider digest and immutable predecessor.'
}

/** This evaluates documentary lineage. It performs no provider operation and grants no signing capability. */
export function narSigningIdentitySuccessorAllowed(previous: NarSigningIdentityLifecycle, next: NarSigningIdentityLifecycle): boolean {
  const transitions: Record<NarSigningLifecycleState, readonly NarSigningLifecycleState[]> = {
    enrolled: ['qualified', 'revoked'], qualified: ['activation_approved', 'revoked'],
    activation_approved: ['verification_only', 'revoked'], verification_only: ['revoked'], revoked: [],
  }
  return next.organizationId === previous.organizationId && next.identityId === previous.identityId && next.domain === previous.domain
    && next.identitySha256 === previous.identitySha256 && instrumentContentHash(next.identity) === instrumentContentHash(previous.identity)
    && next.sequence === previous.sequence + 1 && transitions[previous.state].includes(next.state)
    && (previous.qualification === null || instrumentContentHash(previous.qualification) === instrumentContentHash(next.qualification))
}
