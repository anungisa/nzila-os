import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getNarSigningSecret, resolveNarVerificationKey } from './secret'

const { getSecret } = vi.hoisted(() => ({ getSecret: vi.fn() }))
vi.mock('@nzila/os-core/secrets', () => ({ getSecret }))

const current = 'a'.repeat(32)
const retired = 'b'.repeat(32)

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('KEY_VAULT_URI', 'https://unit-test.invalid/')
  vi.stubEnv('NAR_SIGNING_KEY_ID', current)
  vi.stubEnv('NAR_SIGNING_SECRET', 'different-environment-value')
})
afterEach(() => vi.unstubAllEnvs())

it('binds exact current signing and verification identity to the provider despite an environment secret', async () => {
  getSecret.mockResolvedValue({ value: 'current-provider-value', version: current })
  await expect(getNarSigningSecret()).resolves.toBe('current-provider-value')
  await expect(resolveNarVerificationKey(current)).resolves.toEqual({ secret: 'current-provider-value', status: 'current_key' })
  expect(getSecret).toHaveBeenCalledTimes(2)
  expect(getSecret).toHaveBeenNthCalledWith(1, 'nar-signing-secret', { version: current })
  expect(getSecret).toHaveBeenNthCalledWith(2, 'nar-signing-secret', { version: current })
})

it.each([{ value: 'wrong-version', version: retired }, { value: ' ', version: current }])(
  'refuses a mismatched or empty provider credential without environment fallback', async (response) => {
    getSecret.mockResolvedValue(response)
    await expect(getNarSigningSecret()).rejects.toThrow('NAR_EXACT_SIGNING_KEY_UNAVAILABLE')
    await expect(resolveNarVerificationKey(current)).resolves.toBeNull()
  },
)

it('refuses unavailable exact credentials rather than substituting a cached or environment value', async () => {
  getSecret.mockRejectedValue(new Error('provider unavailable'))
  await expect(getNarSigningSecret()).rejects.toThrow('provider unavailable')
  await expect(resolveNarVerificationKey(current)).resolves.toBeNull()
  expect(getSecret).toHaveBeenCalledTimes(2)
})

it('requires a configured provider for a production exact version identity', async () => {
  vi.stubEnv('KEY_VAULT_URI', '')
  await expect(getNarSigningSecret()).rejects.toThrow('NAR_EXACT_SIGNING_KEY_PROVIDER_REQUIRED')
  await expect(resolveNarVerificationKey(current)).resolves.toBeNull()
  expect(getSecret).not.toHaveBeenCalled()
})

it('continues exact retired-key resolution independently of current signing identity', async () => {
  getSecret.mockResolvedValue({ value: 'retired-provider-value', version: retired })
  await expect(resolveNarVerificationKey(retired)).resolves.toEqual({ secret: 'retired-provider-value', status: 'historical_key' })
  expect(getSecret).toHaveBeenCalledExactlyOnceWith('nar-signing-secret', { version: retired })
})

it('preserves legacy named-key compatibility pending governed identity migration', async () => {
  vi.stubEnv('NAR_SIGNING_KEY_ID', 'legacy-key')
  await expect(getNarSigningSecret()).resolves.toBe('different-environment-value')
  expect(getSecret).not.toHaveBeenCalled()
})
