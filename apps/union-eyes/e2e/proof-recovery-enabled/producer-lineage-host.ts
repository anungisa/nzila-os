/** Private-file and private-directory custody of the producer evidence. The test runner compiles this file, so it imports nothing
 * that reads the constructor's own modules: see producer-host-observation.ts.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
export function assertPrivateProducerDirectory(file: string) {
  const stat = lstatSync(file)
  assert.equal(realpathSync(file), path.resolve(file), 'ALIASED_PRIVATE_DIRECTORY_REFUSED')
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink()); assert.equal(stat.mode & 0o077, 0)
}
export function assertPrivateProducerFile(file: string) {
  assert.ok(path.isAbsolute(file)); assert.equal(realpathSync(file), path.resolve(file), 'ALIASED_PRODUCER_EVIDENCE_REFUSED')
  const stat = lstatSync(file)
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size > 0 && stat.size <= 4 * 1024 * 1024)
  assert.equal(stat.mode & 0o077, 0, 'PRIVATE_PRODUCER_EVIDENCE_REQUIRED')
}
export function assertOwnedProducerOutput(state: string, output: string) {
  assert.ok(path.isAbsolute(state) && path.isAbsolute(output)); assertPrivateProducerDirectory(state)
  assert.equal(path.dirname(output), path.resolve(state), 'DIRECT_OWNED_PRIVATE_OUTPUT_REQUIRED')
  // Missing outputs must be exclusively created by the caller after this check.
  if (existsSync(output)) assertPrivateProducerDirectory(output)
}
export function readPrivateProducerEvidence(file: string) {
  assertPrivateProducerFile(file)
  const bytes = readFileSync(file)
  return { value: JSON.parse(bytes.toString()) as unknown, sha256: createHash('sha256').update(bytes).digest('hex') }
}
