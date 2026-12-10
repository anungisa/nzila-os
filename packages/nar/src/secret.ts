import { getSecret } from '@nzila/os-core/secrets'

const SIGNING_SECRET_ENV = 'NAR_SIGNING_SECRET'

export async function getNarSigningSecret(): Promise<string> {
  const envSecret = process.env[SIGNING_SECRET_ENV]
  if (envSecret && envSecret.trim().length > 0) {
    return envSecret
  }

  if (process.env.NODE_ENV === 'test') {
    return 'nar-test-signing-secret'
  }

  if (process.env.NODE_ENV === 'production' && process.env.KEY_VAULT_URI) {
    // Production hook: this resolves through os-core's Key Vault integration when available.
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
    if (process.env.NODE_ENV !== 'production' || !process.env.KEY_VAULT_URI) return null

    // The existing resolver reads the fixed secret name, not arbitrary versions or aliases.
    // Do not treat an env/cache fallback without provider version metadata as a historical key.
    const { value, version } = await getSecret('nar-signing-secret')
    return version === keyId && value.trim() ? { secret: value, status: 'historical_key' } : null
  } catch {
    // Provider failures may contain credential details. Callers only need the unavailable state.
    return null
  }
}
