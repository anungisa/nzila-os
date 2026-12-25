#!/usr/bin/env node
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const STATE_ROOT = resolve(ROOT, '.ue-runtime')
const statePath = resolve(process.argv[2] ?? '')
const relativeStatePath = relative(STATE_ROOT, statePath)
if (
  !process.argv[2] ||
  relativeStatePath === '..' ||
  relativeStatePath.startsWith(`..${sep}`) ||
  isAbsolute(relativeStatePath)
) throw new Error('Local vault fixture state must be inside .ue-runtime')

mkdirSync(statePath, { recursive: true, mode: 0o700 })
if ((statSync(statePath).mode & 0o077) !== 0) {
  throw new Error('Local vault fixture state directory must be private')
}

const { tsImport } = await import('tsx/esm/api')
const fixtureModule = await tsImport(
  '../../apps/union-eyes/scripts/bootstrap-v2/local-vault-fixture.ts',
  { parentURL: import.meta.url },
)
const openLocalVaultFixture =
  fixtureModule.openLocalVaultFixture ?? fixtureModule.default?.openLocalVaultFixture
if (typeof openLocalVaultFixture !== 'function') {
  throw new Error('Local vault fixture export is unavailable')
}
const manifestPath = join(statePath, 'runtime-vault.json')
const extra = process.argv.slice(3)
if (extra.length > 1 || (extra.length === 1 && extra[0] !== '--retained-producer-qualification'))
  throw new Error('Unknown owned vault fixture purpose')
const fixture = await openLocalVaultFixture(statePath, extra.length ? { purpose: 'RETAINED_PRODUCER_QUALIFICATION' } : {})
try {
  writeFileSync(
    manifestPath,
    JSON.stringify({ environment: fixture.environment, ports: fixture.ports }),
    { mode: 0o600, flag: 'wx' },
  )
} catch (error) {
  try {
    await fixture.dispose()
  } catch (cleanupError) {
    throw new AggregateError([error, cleanupError], 'Local vault fixture startup and cleanup failed')
  }
  throw error
}

let stopping
function stopFixture() {
  if (!stopping) {
    stopping = (async () => {
      await fixture.dispose()
      rmSync(manifestPath, { force: true })
    })()
  }
  return stopping
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    void stopFixture().catch((error) => {
      console.error(`Failed to stop owned local vault fixture after ${signal}`, error)
      process.exit(1)
    })
  })
}
