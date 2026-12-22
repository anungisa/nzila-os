import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { assertPrivateRestoreParent, assertPrivateRestorePaths } from './ue-private-restore-paths.mjs'

describe('private restore output containment', () => {
  it('admits an owned canonical external parent and never creates the output during admission', () => {
    const scratch = mkdtempSync(path.join(realpathSync(tmpdir()), 'ue-restore-path-test-'))
    try {
      const checkout = path.join(scratch, 'checkout'), privateParent = path.join(scratch, 'private')
      mkdirSync(checkout); mkdirSync(privateParent, { mode: 0o700 })
      const key = path.join(privateParent, 'key.pem'), output = path.join(privateParent, 'drill')
      writeFileSync(key, 'synthetic path fixture only', { mode: 0o600 })
      assertPrivateRestorePaths(output, key, checkout)
      assert.equal(existsSync(output), false)
    } finally { rmSync(scratch, { recursive: true }) }
  })

  it('refuses direct and aliased checkout output, aliased external parents and non-normalized paths', () => {
    const scratch = mkdtempSync(path.join(realpathSync(tmpdir()), 'ue-restore-path-test-'))
    try {
      const checkout = path.join(scratch, 'checkout'), privateParent = path.join(scratch, 'private')
      mkdirSync(checkout); mkdirSync(privateParent, { mode: 0o700 })
      const key = path.join(privateParent, 'key.pem')
      writeFileSync(key, 'synthetic path fixture only', { mode: 0o600 })
      symlinkSync(checkout, path.join(scratch, 'checkout-alias'))
      symlinkSync(privateParent, path.join(scratch, 'private-alias'))
      for (const output of [path.join(checkout, 'drill'), path.join(scratch, 'checkout-alias/drill'), path.join(scratch, 'private-alias/drill'), privateParent + '/sub/../drill']) {
        assert.throws(() => assertPrivateRestorePaths(output, key, checkout))
        assert.equal(existsSync(output), false)
      }
    } finally { rmSync(scratch, { recursive: true }) }
  })

  it('refuses reused output, symlinked or source-contained keys and writable private parents', () => {
    const scratch = mkdtempSync(path.join(realpathSync(tmpdir()), 'ue-restore-path-test-'))
    try {
      const checkout = path.join(scratch, 'checkout'), privateParent = path.join(scratch, 'private')
      mkdirSync(checkout); mkdirSync(privateParent, { mode: 0o700 })
      const key = path.join(privateParent, 'key.pem'), output = path.join(privateParent, 'drill')
      writeFileSync(key, 'synthetic path fixture only', { mode: 0o600 })
      mkdirSync(output)
      assert.throws(() => assertPrivateRestorePaths(output, key, checkout), /fresh private output/)
      rmSync(output, { recursive: true })
      const alias = path.join(privateParent, 'key-alias.pem')
      symlinkSync(key, alias)
      assert.throws(() => assertPrivateRestorePaths(output, alias, checkout), /aliases and symlinks/)
      const sourceKey = path.join(checkout, 'key.pem')
      writeFileSync(sourceKey, 'synthetic path fixture only', { mode: 0o600 })
      assert.throws(() => assertPrivateRestorePaths(output, sourceKey, checkout), /outside source checkout/)
      const foreignWritable = path.join(scratch, 'writable-key-parent')
      mkdirSync(foreignWritable, { mode: 0o700 })
      const unsafeKey = path.join(foreignWritable, 'key.pem')
      writeFileSync(unsafeKey, 'synthetic path fixture only', { mode: 0o600 })
      chmodSync(foreignWritable, 0o777)
      assert.throws(() => assertPrivateRestorePaths(output, unsafeKey, checkout), /foreign write access/)
      chmodSync(privateParent, 0o777)
      assert.throws(() => assertPrivateRestoreParent(privateParent, checkout), /foreign write access/)
    } finally { rmSync(scratch, { recursive: true }) }
  })
})
