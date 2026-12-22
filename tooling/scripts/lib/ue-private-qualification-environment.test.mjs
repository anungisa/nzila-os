import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import test from 'node:test'
import { requirePrivateQualificationEnvironment } from './ue-private-qualification-environment.cjs'

test('permits only source-owned non-diagnostic qualification environment options', () => {
  requirePrivateQualificationEnvironment({ NODE_OPTIONS: '--max-old-space-size=6144', PLAYWRIGHT_TEST_AUTH: 'false' })
  requirePrivateQualificationEnvironment({ PLAYWRIGHT_TEST: '1' }, true)
  for (const env of [{ NODE_DEBUG: 'child_process' }, { NODE_DEBUG_NATIVE: '*' }, { NODE_REDIRECT_WARNINGS: '/tmp/foreign.log' },
    { NODE_OPTIONS: '--require /tmp/foreign.cjs' }, { PW_TEST_REPORTER: 'list' }, { PLAYWRIGHT_JSON_OUTPUT_FILE: '/tmp/foreign.json' },
    { PLAYWRIGHT_TEST_AUTH: 'true' }, { PLAYWRIGHT_TEST: '1' }, { ESBUILD_BINARY_PATH: '/tmp/foreign' },
    { TSX_TSCONFIG_PATH: '/tmp/foreign.json' }])
    assert.throws(() => requirePrivateQualificationEnvironment(env))
})

test('actual enforcing preload refuses unsafe diagnostics before any import loader or target executes', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url)), parent = realpathSync(mkdtempSync(path.join(tmpdir(), 'ue-guard-startup-')))
  const marker = path.join(parent, 'loader-executed'), loader = path.join(parent, 'loader.mjs'), canary = 'owned-loader-canary-' + randomUUID()
  try {
    writeFileSync(loader, `import {writeFileSync} from 'node:fs';writeFileSync(${JSON.stringify(marker)},'unexpected');\n`, { mode: 0o600 })
    const env = { ...process.env, NODE_DEBUG: 'child_process', UE_SYNTHETIC_PRIVATE_CREDENTIAL: canary }; delete env.NODE_OPTIONS
    for (const imported of [loader, 'tsx']) {
      const result = spawnSync(process.execPath, ['--require', path.join(root, 'tooling/scripts/lib/ue-private-qualification-preload.cjs'),
        '--import', imported, '-e', "process.stdout.write('TARGET_MUST_NOT_EXECUTE')"], { cwd: root, env, encoding: 'utf8', timeout: 15000 })
      assert.equal(result.status, 1); assert.equal(result.signal, null); assert.equal(result.stdout, '')
      assert.match(result.stderr, /PRIVATE_PHASE_DIAGNOSTIC_OVERRIDE_REFUSED/)
      assert.equal(result.stderr.includes(canary), false); assert.equal(existsSync(marker), false)
    }
  } finally { rmSync(parent, { recursive: true, force: true }) }
})

test('actual public JS entrypoints refuse parent child_process diagnostics before spawning or exposing the synthetic credential', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url)), canary = 'owned-debug-canary-' + randomUUID()
  const env = { ...process.env, NODE_DEBUG: 'child_process', UE_SYNTHETIC_PRIVATE_CREDENTIAL: canary }
  delete env.NODE_OPTIONS
  for (const relative of ['tooling/scripts/prepare-ue-current-source-artifacts.mjs', 'tooling/scripts/prepare-ue-hosted-capacity.mjs',
    'tooling/scripts/run-ue-retained-proof-qualification.mjs', 'tooling/scripts/run-ue-owned-restore.mjs']) {
    const result = spawnSync(process.execPath, [path.join(root, relative)], { cwd: root, env, encoding: 'utf8', timeout: 15000 })
    assert.equal(result.status, relative.endsWith('prepare-ue-hosted-capacity.mjs') ? 2 : 1, relative)
    assert.equal(result.signal, null, relative)
    assert.equal((result.stdout + result.stderr).includes(canary), false, relative)
    if (relative.endsWith('prepare-ue-hosted-capacity.mjs')) {
      const refusal = JSON.parse(result.stdout)
      assert.equal(refusal.status, 'REFUSED'); assert.equal(refusal.error, 'PRIVATE_PHASE_DIAGNOSTIC_OVERRIDE_REFUSED')
    } else {
      assert.equal(result.stdout, '', relative)
      assert.match(result.stderr, /PRIVATE_PHASE_DIAGNOSTIC_OVERRIDE_REFUSED|OWNED_RESTORE_CI_REFUSED_OR_INCOMPLETE/, relative)
    }
  }
})
