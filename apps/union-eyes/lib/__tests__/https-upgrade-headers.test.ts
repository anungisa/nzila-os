import { afterEach, describe, expect, it, vi } from 'vitest';

type HeaderRule = { headers: { key: string; value: string }[] };

/** Loads the shipped Next configuration as one build would see it. */
async function builtHeaders(env: Record<string, string>) {
  vi.resetModules();
  for (const name of ['UE_ENVIRONMENT', 'NEXT_PUBLIC_APP_ENV', 'TARGET_ENVIRONMENT', 'QA_TEST_ENV', 'PLAYWRIGHT_TEST_AUTH', 'NEXT_PUBLIC_APP_URL']) {
    vi.stubEnv(name, env[name] ?? '');
  }
  vi.stubEnv('NODE_ENV', 'production');
  const loaded = (await import('../../next.config')).default as unknown;
  const config = (typeof loaded === 'function' ? await loaded('phase-production-build', { defaultConfig: {} }) : loaded) as {
    headers: () => Promise<HeaderRule[]>;
  };
  const all = (await config.headers()).flatMap((rule) => rule.headers);
  return {
    upgrades: all.some((h) => h.key.toLowerCase() === 'content-security-policy' && h.value.includes('upgrade-insecure-requests')),
    hsts: all.some((h) => h.key.toLowerCase() === 'strict-transport-security'),
  };
}

afterEach(() => vi.unstubAllEnvs());

describe('HTTPS upgrade headers', () => {
  it.each([
    ['a real origin', { NEXT_PUBLIC_APP_URL: 'https://unioneyes.app' }],
    ['no declared origin', {}],
    ['a plain-HTTP public origin', { NEXT_PUBLIC_APP_URL: 'http://unioneyes.app' }],
    ['a host that only starts like loopback', { NEXT_PUBLIC_APP_URL: 'http://localhost.example.com' }],
    ['an address that only starts like loopback', { NEXT_PUBLIC_APP_URL: 'http://127.0.0.1.example.com' }],
    ['a staging build that declares loopback', { UE_ENVIRONMENT: 'staging', NEXT_PUBLIC_APP_URL: 'http://127.0.0.1:3000' }],
    ['a production build carrying a QA flag', { UE_ENVIRONMENT: 'production', QA_TEST_ENV: 'true' }],
  ])('are sent for %s', async (_name, env) => {
    expect(await builtHeaders(env as Record<string, string>)).toEqual({ upgrades: true, hsts: true });
  });

  it.each(['http://localhost:3000', 'http://127.0.0.1:3092', 'http://127.0.0.1'])('are dropped for the local HTTP test origin %s', async (origin) => {
    expect(await builtHeaders({ UE_ENVIRONMENT: 'test', NEXT_PUBLIC_APP_URL: origin })).toEqual({ upgrades: false, hsts: false });
  });
});
