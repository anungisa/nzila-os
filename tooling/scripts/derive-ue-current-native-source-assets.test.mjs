/** Actual filesystem and CLI refusal checks; no native/source construction. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { it } from 'node:test'
const root = fileURLToPath(new URL('../../', import.meta.url))
const parent = realpathSync(mkdtempSync(path.join(tmpdir(), 'ue-source-author-refusals-')))
const invoke = output => spawnSync(process.execPath, ['--import', 'tsx', path.join(root, 'tooling/scripts/derive-ue-current-native-source-assets.mts'), '--out', output], {
  cwd: root, encoding: 'utf8', timeout: 30000, env: { ...process.env, GITHUB_ACTIONS: 'false', GITHUB_REPOSITORY: 'unowned/no-source-authoring',
    TSX_TSCONFIG_PATH: path.join(root, 'apps/union-eyes/tsconfig.json') },
})
it('refuses an unowned host with a genuine fresh private path before creating source output', () => {
  const output = path.join(parent, 'not-created')
  try {
    const result = invoke(output)
    assert.equal(result.status, 1); assert.equal(result.signal, null)
    assert.match(result.stderr, /UE_ACTUAL_NATIVE_SOURCE_AUTHORING_REFUSED_OR_FAILED/)
    assert.equal(existsSync(output), false)
  } finally { rmSync(parent, { recursive: true }) }
})
it('refuses an output parent alias and preserves its actual destination', () => {
  const own = realpathSync(mkdtempSync(path.join(tmpdir(), 'ue-source-author-alias-'))), actual = path.join(own, 'actual'), alias = path.join(own, 'alias')
  mkdirSync(actual, { mode: 0o700 }); symlinkSync(actual, alias)
  try { const result = invoke(path.join(alias, 'not-created')); assert.equal(result.status, 1); assert.equal(existsSync(path.join(actual, 'not-created')), false) }
  finally { rmSync(own, { recursive: true }) }
})
