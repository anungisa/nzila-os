/** Canonical paths for private restore archives and purpose signing keys. */
import assert from 'node:assert/strict'
import { existsSync, lstatSync, realpathSync } from 'node:fs'
import path from 'node:path'

const outside = (candidate, checkout) => candidate !== checkout && !candidate.startsWith(checkout + path.sep)
export function assertPrivateRestoreParent(parent, checkout) {
  assert.ok(path.isAbsolute(parent) && path.resolve(parent) === parent, 'Canonical absolute private parent required')
  const canonicalCheckout = realpathSync(checkout)
  assert.equal(realpathSync(parent), parent, 'Private parent aliases and symlinks are refused')
  assert.ok(outside(parent, canonicalCheckout), 'Private output must remain outside the source checkout')
  const stat = lstatSync(parent)
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink() && !(stat.mode & 0o022), 'Private parent must be a plain directory without foreign write access')
  assert.equal(stat.uid, process.getuid(), 'Private parent must belong to this operator')
  return parent
}

export function assertPrivateRestorePaths(output, privateKeyFile, checkout) {
  assert.ok(path.isAbsolute(output) && path.resolve(output) === output, 'Canonical absolute private output required')
  assertPrivateRestoreParent(path.dirname(output), checkout)
  assert.ok(!existsSync(output), 'A fresh private output directory is required')
  assert.ok(path.isAbsolute(privateKeyFile) && path.resolve(privateKeyFile) === privateKeyFile, 'Canonical absolute private key required')
  assert.equal(realpathSync(privateKeyFile), privateKeyFile, 'Private key aliases and symlinks are refused')
  assert.ok(outside(privateKeyFile, realpathSync(checkout)), 'Private signing key must remain outside source checkout')
  assert.ok(privateKeyFile !== output && !privateKeyFile.startsWith(output + path.sep), 'Signing key must remain outside drill output')
  assertPrivateRestoreParent(path.dirname(privateKeyFile), checkout)
  const key = lstatSync(privateKeyFile)
  assert.ok(key.isFile() && !key.isSymbolicLink() && key.size < 16384 && !(key.mode & 0o077), 'Private operator signing key required')
  assert.equal(key.uid, process.getuid(), 'Signing key must belong to this operator')
}
