import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Who a request came from is decided in one place (packages/platform-auth/src/client-address.ts). A file that reads an address header
 * itself can take the value a caller typed, and then the caller picks the rate-limit bucket or the address an audit record shows.
 */
const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url))
const HEADERS = /['"`](?:x-forwarded-for|x-real-ip|cf-connecting-ip|x-client-ip|fastly-client-ip|true-client-ip|x-azure-clientip)['"`]/i
const READERS = [
  // The rule, and the signature evidence reader, which also records how the address was obtained.
  'apps/union-eyes/lib/signature/signer-network-address.ts',
  'packages/platform-auth/src/client-address.ts',
]

describe('the address a request came from', () => {
  it('is read from a header only by the shared rule and the signature evidence reader', () => {
    const files = execFileSync('git', ['grep', '-liE', 'x-forwarded-for|x-real-ip|cf-connecting-ip|x-client-ip|fastly-client-ip|true-client-ip|x-azure-clientip', '--',
      'apps/union-eyes/app', 'apps/union-eyes/lib', 'apps/union-eyes/proxy.ts', 'packages/platform-auth/src'], { cwd: ROOT, encoding: 'utf8' })
      .split('\n').filter((file) => file && !/__tests__|\.test\.tsx?$/.test(file))
    const reading = files.filter((file) => execFileSync('git', ['grep', '-ihE', 'x-forwarded-for|x-real-ip|cf-connecting-ip|x-client-ip|fastly-client-ip|true-client-ip|x-azure-clientip', '--', file], { cwd: ROOT, encoding: 'utf8' })
      .split('\n').some((line) => HEADERS.test(line)))
    expect(reading.sort()).toEqual(READERS)
  })
})
