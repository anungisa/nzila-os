import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

export const SOURCE_ARTIFACT_KIND = 'UE_CURRENT_SOURCE_ARTIFACT_PREPARATION_ONLY/1'
export const SOURCE_PLAN_PATH = 'docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json'
export const CURRENT_CATALOG_PATH = 'apps/union-eyes/lib/operations/catalog-v2-decisions.json'
export const COMPLETE_PREDECESSOR_SOURCE_PATH = 'apps/union-eyes/db/auth/managed-complete-predecessor-table-geometry-contract.json'
export const CURRENT_SOURCE_ASSET_PATHS = Object.freeze([
  COMPLETE_PREDECESSOR_SOURCE_PATH,
  'apps/union-eyes/db/auth/current-policy-source-contract.json',
  'apps/union-eyes/db/auth/current-table-geometry-contract.json',
  'apps/union-eyes/db/auth/current-security-source-context.json',
  'apps/union-eyes/db/auth/current-admission-source-contract.json',
  'apps/union-eyes/db/auth/managed-installed-profile-contract.json',
].sort())
const increments = ['0134_exit_portability_privacy', '0135_trusteeship_current_approval', '0136_privacy_notice_parent_authority',
  '0137_private_governance_authority', '0138_privacy_assessment_current_authority', '0139_privacy_notice_audit_authority',
  '0140_instrument_current_approval', '0141_privacy_notice_delivery_retention', '0142_institution_exit_lifecycle',
  '0143_nar_signing_current_identity', '0144_critical_instrument_consumption', '0145_private_author_transition',
  '0146_primary_retention_disposition', '0147_document_copy_custody', '0148_branch_reporting_snapshots', '0149_sso_provider_current_authority',
  '0150_scheduled_inbound_expiry']
export const SOURCE_ARTIFACT_PATHS = Object.freeze([SOURCE_PLAN_PATH, CURRENT_CATALOG_PATH, ...CURRENT_SOURCE_ASSET_PATHS,
  ...increments.flatMap(name => ['.sql', '.rollback.sql'].map(suffix => `apps/union-eyes/db/migrations-platform/${name}${suffix}`))].sort())

export function assertSourceArtifactChanges(changed) {
  assert.ok(Array.isArray(changed) && new Set(changed).size === changed.length, 'Unique changed paths required')
  assert.ok(changed.every(path => SOURCE_ARTIFACT_PATHS.includes(path)), 'Source generation changed a non-artifact input')
}

export function sourceArtifactReceipt({ candidate, tree, files, changed, context }) {
  assert.match(candidate, /^[a-f0-9]{40}$/)
  assert.match(tree, /^[a-f0-9]{40}$/)
  assertSourceArtifactChanges(changed)
  assert.deepEqual(files.map(file => file.path).sort(), [...SOURCE_ARTIFACT_PATHS])
  for (const file of files) {
    assert.match(file.sha256, /^[a-f0-9]{64}$/)
    assert.ok(Number.isSafeInteger(file.bytes) && file.bytes > 0)
  }
  return { schema: SOURCE_ARTIFACT_KIND, sourceCommit: candidate, sourceTree: tree, context,
    files, changedPaths: changed, artifactSetSha256: createHash('sha256').update(JSON.stringify(files)).digest('hex'),
    authority: 'SOURCE_PREPARATION_ONLY', nativeExecuted: false, servedExecuted: false, providerExecuted: false,
    runtimeReadiness: 'NOT_ESTABLISHED', deploymentAuthorization: 'NONE', step2Accepted: false }
}
