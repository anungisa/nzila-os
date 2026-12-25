/** Read-only checks against an already admitted owned native PG16 host. A
 * restore receipt alone never substitutes for the actual target observation.
 * The constructor's modules imported here use import.meta, which the browser test runner cannot compile: tsx programmes import this
 * file, and the browser fixture runs check-owned-host.mts.
 */
import assert from 'node:assert/strict'
import { catalogDigest, inspectCatalog } from '../../scripts/bootstrap-v2/installer'
import type { OwnedFixtureClient } from '../../scripts/runtime/owned-fixture-client'
import { assertPhysicalRestoreCustody, readRetainedProducerLineage } from './producer-lineage-contract'
import { readPrivateProducerEvidence } from './producer-lineage-host'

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
  assertPhysicalRestoreCustody(document.value, { ...current, origin, current: {
    databaseFingerprint: current.databaseFingerprint, containerId: current.containerId, systemIdentifier,
    observedCatalogueSha256: catalogDigest(await inspectCatalog(client)), producerLineageSha256: await readRetainedProducerLineage(client),
  } })
}
