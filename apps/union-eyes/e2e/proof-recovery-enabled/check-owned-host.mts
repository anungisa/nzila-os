/** The two checks of the browser fixture that read the constructor's own modules: the source is the committed one, and the database is the
 * original producers' host or its admitted physical restore. Read-only, against the same frozen manifest. Grants and writes nothing.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), repo = path.resolve(app, '../..')
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')
async function main() {
  const [manifestPath, manifestSha256, ...extra] = process.argv.slice(2)
  assert.ok(manifestPath && path.isAbsolute(manifestPath) && extra.length === 0)
  const { manifestShape } = require('./contract') as typeof import('./contract')
  const { readPrivateProducerEvidence } = require('./producer-lineage-host') as typeof import('./producer-lineage-host')
  const { assertCurrentProducerHost } = require('./producer-host-observation') as typeof import('./producer-host-observation')
  const { assertCurrentSourceCommitments } = require('../../scripts/bootstrap-v2/source') as typeof import('../../scripts/bootstrap-v2/source')
  const { ownedRuntimeOperatorClient } = require('../../scripts/runtime/owned-fixture-client') as typeof import('../../scripts/runtime/owned-fixture-client')
  const document = readPrivateProducerEvidence(manifestPath), manifest = manifestShape.parse(document.value)
  assert.equal(document.sha256, manifestSha256, 'FROZEN_MANIFEST_REQUIRED')
  const plan = readFileSync(path.join(repo, 'docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json'))
  assert.equal(hash(plan), manifest.sourcePlanSha256)
  assertCurrentSourceCommitments(JSON.parse(plan.toString()))
  // Every producer names the one host it was made on; the fixture has compared their complete lineage with the database already.
  const origins = Object.values(manifest.producerFixtures).map(producer => {
    const receipt = readPrivateProducerEvidence(producer.producerEvidencePath)
    assert.equal(receipt.sha256, producer.producerEvidenceSha256, 'PRESERVED_PRODUCER_EVIDENCE_REQUIRED')
    const { databaseFingerprint, containerId } = receipt.value as { databaseFingerprint: string; containerId: string }
    return { databaseFingerprint, containerId }
  })
  for (const origin of origins) assert.deepEqual(origin, origins[0], 'ONE_ORIGINAL_PRODUCER_HOST_REQUIRED')
  const db = ownedRuntimeOperatorClient(); await db.connect()
  try {
    await db.query('BEGIN READ ONLY')
    await assertCurrentProducerHost(db, origins[0], { candidate: manifest.gitSha, sourcePlanSha256: manifest.sourcePlanSha256,
      databaseFingerprint: manifest.databaseFingerprint, containerId: manifest.containerId,
      producerFileSha256: hash(readFileSync(path.join(app, 'e2e/proof-recovery-enabled/materialize-producers.mts'))), cloneCustody: manifest.cloneCustody })
  } finally { await db.query('ROLLBACK').catch(() => undefined); await db.end() }
}
main().catch(error => {
  process.stderr.write((error instanceof assert.AssertionError ? 'Owned host check refused' : 'Owned host check failed') + '; no browser qualification was executed.\n')
  process.exitCode = 1
})
