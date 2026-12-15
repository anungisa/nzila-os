import { getSecret } from '@nzila/os-core/secrets'

const SIGNING_SECRET_ENV = 'NAR_SIGNING_SECRET'
const PROVIDER_VERSION_ID = /^[0-9a-f]{32}$/

export async function getNarSigningSecret(): Promise<string> {
  const keyId = process.env.NAR_SIGNING_KEY_ID
  // An exact provider version is an identity contract, not an alias for the
  // current environment secret or latest provider value. Never silently fall back.
  if (process.env.NODE_ENV === 'production' && keyId && PROVIDER_VERSION_ID.test(keyId)) {
    if (!process.env.KEY_VAULT_URI) throw new Error('NAR_EXACT_SIGNING_KEY_PROVIDER_REQUIRED')
    const { value, version } = await getSecret('nar-signing-secret', { version: keyId })
    if (version !== keyId || !value.trim()) throw new Error('NAR_EXACT_SIGNING_KEY_UNAVAILABLE')
    return value
  }

  const envSecret = process.env[SIGNING_SECRET_ENV]
  if (envSecret && envSecret.trim().length > 0) {
    return envSecret
  }

  if (process.env.NODE_ENV === 'test') {
    return 'nar-test-signing-secret'
  }

  if (process.env.NODE_ENV === 'production' && process.env.KEY_VAULT_URI) {
    const secret = await getSecret('nar-signing-secret')
    if (secret.value.trim().length > 0) {
      return secret.value
    }
  }

  throw new Error(
    'Missing NAR signing secret. Set NAR_SIGNING_SECRET (or configure nar-signing-secret in Key Vault for production).',
  )
}

/** Resolve only the active signing credential or a provider-confirmed exact version. */
export async function resolveNarVerificationKey(keyId: string): Promise<{
  secret: string
  status: 'current_key' | 'historical_key'
} | null> {
  if (!keyId) return null
  try {
    if (keyId === (process.env.NAR_SIGNING_KEY_ID ?? 'nar-default')) {
      return { secret: await getNarSigningSecret(), status: 'current_key' }
    }
    if (process.env.NODE_ENV !== 'production' || !process.env.KEY_VAULT_URI || !PROVIDER_VERSION_ID.test(keyId)) return null
    const { value, version } = await getSecret('nar-signing-secret', { version: keyId })
    return version === keyId && value.trim() ? { secret: value, status: 'historical_key' } : null
  } catch {
    // Provider failures may contain credential details. Callers only need the unavailable state.
    return null
  }
}
