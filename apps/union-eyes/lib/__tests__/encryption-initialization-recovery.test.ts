import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const vault = vi.hoisted(() => ({ getKey: vi.fn() }));

vi.mock('@azure/identity', () => ({ DefaultAzureCredential: class {} }));
vi.mock('@azure/keyvault-keys', () => ({
  KeyClient: class {
    getKey = vault.getKey;
  },
  CryptographyClient: class {},
}));
vi.mock('../runtime/production-guard', () => ({ isDeployedRuntime: () => true }));
vi.mock('../logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const vaultKey = {
  id: 'https://ue-test.vault.azure.net/keys/pii-encryption-key/0123456789abcdef',
  properties: { createdOn: new Date() },
};

async function loadService() {
  vi.resetModules();
  return (await import('../encryption')).encryptionService;
}

describe('encryption initialisation recovery (CR-17)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.stubEnv('AZURE_KEY_VAULT_URL', 'https://ue-test.vault.azure.net');
    vi.stubEnv('FALLBACK_ENCRYPTION_KEY', '');
    vi.stubEnv('ENCRYPTION_INIT_RETRY_BASE_MS', '1000');
    vi.stubEnv('ENCRYPTION_INIT_RETRY_MAX_MS', '4000');
    vault.getKey.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('recovers from a transient vault outage once the backoff window expires', async () => {
    vault.getKey.mockRejectedValueOnce(new Error('vault unavailable')).mockResolvedValue(vaultKey);
    const service = await loadService();

    expect(await service.readiness()).toBe(false);
    expect(service.initializationStatus()).toMatchObject({ state: 'failed', consecutiveFailures: 1 });

    // Inside the backoff window the failure stays fail-closed and the vault is not hammered.
    expect(await service.readiness()).toBe(false);
    expect(vault.getKey).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + 1001);
    expect(await service.readiness()).toBe(true);
    expect(service.initializationStatus()).toMatchObject({ state: 'ready', consecutiveFailures: 0 });
    expect(vault.getKey).toHaveBeenCalledTimes(2);
  });

  it('runs exactly one vault attempt for concurrent callers after the window', async () => {
    vault.getKey.mockRejectedValueOnce(new Error('identity outage')).mockResolvedValue(vaultKey);
    const service = await loadService();
    expect(await service.readiness()).toBe(false);

    vi.setSystemTime(Date.now() + 1001);
    const results = await Promise.all([service.readiness(), service.readiness(), service.readiness()]);
    expect(results).toEqual([true, true, true]);
    expect(vault.getKey).toHaveBeenCalledTimes(2);
  });

  it('bounds exponential backoff and never substitutes a key while the vault stays down', async () => {
    vault.getKey.mockRejectedValue(new Error('vault unavailable'));
    const service = await loadService();
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      expect(await service.readiness()).toBe(false);
      const { retryAt, consecutiveFailures } = service.initializationStatus();
      expect(consecutiveFailures).toBe(attempt);
      const delay = Date.parse(retryAt!) - Date.now();
      expect(delay).toBe(Math.min(1000 * 2 ** (attempt - 1), 4000));
      vi.setSystemTime(Date.parse(retryAt!));
    }
    await expect(service.encrypt('secret')).rejects.toThrow();
  });

  it('rejects malformed key material without ever reporting ready', async () => {
    vault.getKey.mockResolvedValue({ id: undefined, properties: {} });
    const service = await loadService();
    expect(await service.readiness()).toBe(false);
    expect(service.initializationStatus().state).toBe('failed');
  });
});
