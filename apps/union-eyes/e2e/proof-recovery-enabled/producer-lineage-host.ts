/** Read-only checks against an already admitted owned native PG16 host. A
 * restore receipt alone never substitutes for the actual target observation.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import type { OwnedFixtureClient } from '../../scripts/runtime/owned-fixture-client'
import { assertPhysicalRestoreCustody, readRetainedProducerLineage } from './producer-lineage-contract'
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
export async function assertCurrentProducerHost(client: OwnedFixtureClient, origin: { databaseFingerprint: string; containerId: string }, current: {
  candidate: string; sourcePlanSha256: string; databaseFingerprint: string; containerId: string;
  producerFileSha256: string; cloneCustody?: { path: string; sha256: string }
}) {
  if (origin.databaseFingerprint === current.databaseFingerprint && origin.containerId === current.containerId) {
    assert.equal(current.cloneCustody, undefined, 'DIRECT_ORIGINAL_HOST_HAS_NO_RESTORE_CLAIM')
    await readRetainedProducerLineage(client)
    return
  }
  assert.ok(current.cloneCustody, 'ACTUAL_ORIGINAL_TO_CLONE_CUSTODY_REQUIRED')
  const document = readPrivateProducerEvidence(current.cloneCustody.path)
  assert.equal(document.sha256, current.cloneCustody.sha256, 'FROZEN_PHYSICAL_RESTORE_CUSTODY_REQUIRED')
  const [{ system_identifier: systemIdentifier }] = (await client.query('SELECT system_identifier::text FROM pg_control_system()')).rows
  const { inspectCatalog, catalogDigest } = await import('../../scripts/bootstrap-v2/installer')
  assertPhysicalRestoreCustody(document.value, { ...current, origin, current: {
    databaseFingerprint: current.databaseFingerprint, containerId: current.containerId, systemIdentifier,
    observedCatalogueSha256: catalogDigest(await inspectCatalog(client)), producerLineageSha256: await readRetainedProducerLineage(client),
  } })
}
