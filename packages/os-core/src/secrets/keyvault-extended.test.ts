/**
 * Extended tests for secrets/keyvault.ts — fetchFromKeyVault, prewarmSecret, clearSecretCache
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

describe('keyvault extended', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    process.env = { ...originalEnv }
  })

  afterEach(() => {
    process.env = { ...originalEnv }
  })

  async function loadModule() {
    return import('./keyvault') as Promise<typeof import('./keyvault')>
  }

  describe('prewarmSecret', () => {
    it('pre-warms a secret into the cache', async () => {
      const { prewarmSecret, getSecret, clearSecretCache } = await loadModule()
      prewarmSecret('my-test-secret', 'pre-warmed-value')

      const secret = await getSecret('my-test-secret')
      expect(secret.value).toBe('pre-warmed-value')

      clearSecretCache()
    })
  })

  describe('clearSecretCache', () => {
    it('clears all cached secrets', async () => {
      const { prewarmSecret, clearSecretCache, getSecret } = await loadModule()

      prewarmSecret('cached-secret', 'value-1')
      clearSecretCache()

      // After clearing, the secret should not be in cache
      // Set an env var so the fallback works
      process.env.CACHED_SECRET = 'env-value'
      const secret = await getSecret('cached-secret')
      expect(secret.value).toBe('env-value')
      delete process.env.CACHED_SECRET
    })
  })

  describe('getSecret from cache', () => {
    it('returns cached secret on second call', async () => {
      const { prewarmSecret, getSecret, clearSecretCache } = await loadModule()

      prewarmSecret('repeat-secret', 'cached')
      const first = await getSecret('repeat-secret')
      const second = await getSecret('repeat-secret')
      expect(first.value).toBe(second.value)

      clearSecretCache()
    })
  })

  describe('getSecret env fallback', () => {
    it('falls back to environment variable in dev', async () => {
      ;(process.env as Record<string, string | undefined>).NODE_ENV = 'development'
      process.env.DATABASE_URL = 'postgres://localhost:5432/test'

      const { getSecret, clearSecretCache } = await loadModule()
      const secret = await getSecret('database-url')
      expect(secret.value).toBe('postgres://localhost:5432/test')

      clearSecretCache()
      delete process.env.DATABASE_URL
    })

    it('converts dashes to underscores for env var lookup', async () => {
      ;(process.env as Record<string, string | undefined>).NODE_ENV = 'test'
      process.env.MY_API_KEY = 'test-key-123'

      const { getSecret, clearSecretCache } = await loadModule()
      const secret = await getSecret('my-api-key')
      expect(secret.value).toBe('test-key-123')

      clearSecretCache()
      delete process.env.MY_API_KEY
    })

    it('throws when secret not found anywhere', async () => {
      ;(process.env as Record<string, string | undefined>).NODE_ENV = 'test'
      delete process.env.KEY_VAULT_URI

      const { getSecret, clearSecretCache } = await loadModule()
      await expect(getSecret('non-existent-secret-xyz')).rejects.toThrow(/not found/)
      clearSecretCache()
    })
  })

  describe('getSecret with Key Vault', () => {
    it('resolves a retained exact origin after vault rotation without using latest cache or environment aliases',async()=>{
      ;(process.env as Record<string,string|undefined>).NODE_ENV='production'
      process.env.KEY_VAULT_URI='https://current-vault.vault.azure.net'
      const origin='https://retained-vault.vault.azure.net',version='a'.repeat(32),clients:string[]=[]
      const read=vi.fn().mockResolvedValue({value:'retained-material',properties:{version,enabled:true}})
      vi.doMock('@azure/keyvault-secrets',()=>({SecretClient:class{constructor(vault:string){clients.push(vault)}getSecret=read}}))
      vi.doMock('@azure/identity',()=>({DefaultAzureCredential:class{}}))
      const {getSecret,prewarmSecret}=await loadModule()
      prewarmSecret('rotation-fixture','latest-value')
      await expect(getSecret('rotation-fixture',{version,vaultOrigin:origin})).resolves.toMatchObject({version,value:'retained-material'})
      delete process.env.KEY_VAULT_URI
      await expect(getSecret('rotation-fixture',{version,vaultOrigin:origin})).resolves.toMatchObject({version,value:'retained-material'})
      expect(clients).toEqual([origin,origin]);expect(read.mock.calls).toEqual([['rotation-fixture',{version}],['rotation-fixture',{version}]])
      await expect(getSecret('rotation-fixture')).resolves.toMatchObject({value:'latest-value'})
    })
    it.each(['http://retained-vault.vault.azure.net','https://retained-vault.vault.azure.net/','https://user@retained-vault.vault.azure.net',
      'https://retained-vault.vault.azure.net?x=1','https://retained-vault.vault.azure.net#fragment','https://retained-vault.vault.azure.net:443',
      'https://other.example.com','https://retained--vault.vault.azure.net'])('refuses a noncanonical retained vault origin %s before constructing a client',async vaultOrigin=>{
      ;(process.env as Record<string,string|undefined>).NODE_ENV='production'
      const client=vi.fn();vi.doMock('@azure/keyvault-secrets',()=>({SecretClient:client}))
      const {getSecret}=await loadModule()
      await expect(getSecret('rotation-fixture',{version:'a'.repeat(32),vaultOrigin})).rejects.toThrow('canonical Azure vault origin')
      expect(client).not.toHaveBeenCalled()
    })

    it('fetches the exact version without using or overwriting the latest cache, and rechecks disablement', async () => {
      ;(process.env as Record<string, string | undefined>).NODE_ENV = 'production'
      process.env.KEY_VAULT_URI = 'https://my-vault.vault.azure.net/'
      const read = vi.fn()
        .mockResolvedValueOnce({ value: 'old-version-fixture', properties: { version: 'old', enabled: true } })
        .mockResolvedValueOnce({ value: 'old-version-fixture', properties: { version: 'old', enabled: false } })
      vi.doMock('@azure/keyvault-secrets', () => ({ SecretClient: class { getSecret = read } }))
      vi.doMock('@azure/identity', () => ({ DefaultAzureCredential: class {} }))
      const { getSecret, prewarmSecret } = await loadModule()
      prewarmSecret('rotation-fixture', 'latest-value')
      await expect(getSecret('rotation-fixture', { version: 'old' })).resolves.toMatchObject({ version: 'old', value: 'old-version-fixture' })
      await expect(getSecret('rotation-fixture')).resolves.toMatchObject({ value: 'latest-value' })
      await expect(getSecret('rotation-fixture', { version: 'old' })).rejects.toThrow('unavailable for verification')
      expect(read.mock.calls).toEqual([['rotation-fixture', { version: 'old' }], ['rotation-fixture', { version: 'old' }]])
    })

    it('refuses an exact version instead of using a local secret fallback', async () => {
      ;(process.env as Record<string, string | undefined>).NODE_ENV = 'test'
      process.env.ROTATION_FIXTURE = 'unversioned-value'
      const { getSecret } = await loadModule()
      await expect(getSecret('rotation-fixture', { version: 'old' })).rejects.toThrow('configured production Key Vault')
    })

    it('fetches from Key Vault in production when KEY_VAULT_URI is set', async () => {
      ;(process.env as Record<string, string | undefined>).NODE_ENV = 'production'
      process.env.KEY_VAULT_URI = 'https://my-vault.vault.azure.net/'

      vi.doMock('@azure/keyvault-secrets', () => ({
        SecretClient: class {
          getSecret = vi.fn().mockResolvedValue({
            value: 'vault-secret-value',
            properties: { expiresOn: undefined, version: '1' },
          })
        },
      }))
      vi.doMock('@azure/identity', () => ({
        DefaultAzureCredential: class {},
      }))

      const { getSecret, clearSecretCache } = await loadModule()
      const secret = await getSecret('my-vault-secret')
      expect(secret.value).toBe('vault-secret-value')

      clearSecretCache()
    })

    it('throws when @azure/keyvault-secrets is not installed', async () => {
      ;(process.env as Record<string, string | undefined>).NODE_ENV = 'production'
      process.env.KEY_VAULT_URI = 'https://my-vault.vault.azure.net/'

      vi.doMock('@azure/keyvault-secrets', () => {
        throw new Error('MODULE_NOT_FOUND')
      })

      const { getSecret, clearSecretCache } = await loadModule()
      await expect(getSecret('some-secret')).rejects.toThrow(/not installed/)
      clearSecretCache()
    })

    it('throws when Key Vault secret has no value', async () => {
      ;(process.env as Record<string, string | undefined>).NODE_ENV = 'production'
      process.env.KEY_VAULT_URI = 'https://my-vault.vault.azure.net/'

      vi.doMock('@azure/keyvault-secrets', () => ({
        SecretClient: class {
          getSecret = vi.fn().mockResolvedValue({
            value: undefined,
            properties: { expiresOn: undefined, version: '1' },
          })
        },
      }))
      vi.doMock('@azure/identity', () => ({
        DefaultAzureCredential: class {},
      }))

      const { getSecret, clearSecretCache } = await loadModule()
      await expect(getSecret('empty-secret')).rejects.toThrow(/has no value/)
      clearSecretCache()
    })
  })
})
