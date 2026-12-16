import { installPrivateGovernanceFixture } from '@/db/__tests__/private-governance-testkit'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { freshDb, kit } from '@/db/__tests__/authority-kernel-testkit'
import { ORG, U } from '@/db/__tests__/authority-kernel-harness'
import { appendInstrumentVersion, approveInstrumentVersion, instrumentContentHash, type InstrumentVersionView } from '@/lib/authority/store/governance-instruments'
import { recordApprovalDecision } from '@/lib/authority/store/mutations'
import { asRlsTx } from '@/lib/authority/store/audit'
import { appendCanonicalAuditLog } from '@/lib/audit/canonical-audit-chain'
import type { SqlExecutor } from '@/lib/authority/store/executor'
import { narSigningIdentityInstrumentKey, type NarSigningIdentityLifecycle } from '../nar-signing-identity-contract'
import { readNarSigningIdentityLifecycle } from '../nar-signing-identity-lifecycle'

vi.mock('@/lib/auth/canonical-bootstrap', () => ({ currentStateContextEnabled: () => true }))
let db: PGlite, k: ReturnType<typeof kit>
const identityId = randomUUID(), key = narSigningIdentityInstrumentKey(ORG, identityId)
const evidence = { reference: 'private:synthetic-qualification', sha256: 'a'.repeat(64) }
const provider = { provider: 'azure_key_vault_secret' as const, vaultOrigin: 'https://controlled-vault.vault.azure.net',
  secretName: 'nar-signing-secret' as const, providerVersion: 'b'.repeat(32), keyId: 'b'.repeat(32), signatureAlgorithm: 'hmac-sha256' as const }
const initial: NarSigningIdentityLifecycle = { schema: 'ue.nar-signing-identity.v1', organizationId: ORG, identityId,
  domain: 'union-eyes-decision-proof', identity: provider, identitySha256: instrumentContentHash(provider),
  state: 'enrolled', sequence: 1, predecessor: null, reason: 'Synthetic signing identity governance record', governingInstrument: evidence,
  qualification: null, activationWindow: null }
const audit = (tx: SqlExecutor) => (entry: Parameters<typeof appendCanonicalAuditLog>[1]) => appendCanonicalAuditLog(asRlsTx(tx), entry).then(() => undefined)
const read = (id: string = identityId) => k.as(U.president)(tx => readNarSigningIdentityLifecycle(asRlsTx(tx), { organizationId: ORG, userId: U.president }, id))
async function propose(content: NarSigningIdentityLifecycle) {
  const instrumentKey = narSigningIdentityInstrumentKey(content.organizationId, content.identityId)
  const proposed = await k.as(U.president)(tx => appendInstrumentVersion(tx, k.deps, { organizationId: ORG, authorUserId: U.president, kind: 'policy', key: instrumentKey,
    content, approval: 'kernel', namedApproverIds: [U.vp], sourceInstrument: 'Synthetic independent governance instrument' }, audit(tx)))
  return { ...proposed, instrumentKey }
}
async function adopt(proposal: Awaited<ReturnType<typeof propose>>) {
  await k.as(U.vp)(tx => recordApprovalDecision(tx, k.deps, { organizationId: ORG, approvalRequestId: proposal.approvalRequestId!,
    approverUserId: U.vp, decision: 'approved' }))
  await k.as(U.president)(tx => approveInstrumentVersion(tx, k.deps, { organizationId: ORG, actorUserId: U.president,
    kind: 'policy', key: proposal.instrumentKey, versionId: proposal.versionId, approval: 'kernel' }, audit(tx)))
}
beforeAll(async () => {
  db = await freshDb({ canonicalAudit: true }); k = kit(db)
  await k.asAdmin(async () => {
    await db.exec(`CREATE TABLE organizations(id uuid PRIMARY KEY); INSERT INTO organizations VALUES ('${ORG}')`)
    await db.exec(readFileSync(new URL('../../../db/migrations-platform/0093_governance_instrument_versions.sql', import.meta.url), 'utf8'))
    await db.exec(`SELECT ue_create_direct_org_rls_policy('ue_governance_instrument_versions');
      GRANT SELECT,INSERT,UPDATE ON ue_governance_instrument_versions TO union_eyes_runtime`)
    await installPrivateGovernanceFixture(db)
  })
}, 30_000)
afterAll(async () => db?.close())

it('uses actual canonical membership, independent kernel adoption and immutable history while never activating a signer', async () => {
  const original = { key: process.env.NAR_SIGNING_KEY_ID, vault: process.env.KEY_VAULT_URI }
  const enrolled = await propose(initial)
  expect(await read()).toMatchObject({ state: 'adoption_required', activationExecuted: false, signingAuthorized: false })
  await expect(k.as(U.president)(tx => approveInstrumentVersion(tx, k.deps, { organizationId: ORG, actorUserId: U.president,
    kind: 'policy', key, versionId: enrolled.versionId, approval: 'kernel' }, audit(tx)))).rejects.toThrow('APPROVAL_NOT_SATISFIED')
  await adopt(enrolled)
  let previous = { ...enrolled, content: initial }
  for (const state of ['qualified', 'activation_approved', 'verification_only', 'revoked'] as const) {
    const content: NarSigningIdentityLifecycle = { ...previous.content, state, sequence: previous.content.sequence + 1,
      predecessor: { versionId: previous.versionId, contentSha256: previous.contentSha256 },
      qualification: { providerIdentity: evidence, historicalVerification: evidence, rollback: evidence },
      activationWindow: state === 'activation_approved' ? { notBefore: new Date(Date.now() - 60_000).toISOString(), expiresAt: new Date(Date.now() + 600_000).toISOString() } : null }
    const proposed = await propose(content); await adopt(proposed)
    expect(await read()).toMatchObject({ state: 'adopted', identity: { state }, activationExecuted: false, providerVerified: false, signingAuthorized: false,
      executionAdmission: 'separate_critical_execution_approval_live_actor_provider_authority_and_native_fence_required' })
    previous = { ...proposed, content }
  }
  expect(await read()).toMatchObject({ historicalVerificationReview: 'revocation_review_required' })
  expect({ key: process.env.NAR_SIGNING_KEY_ID, vault: process.env.KEY_VAULT_URI }).toEqual(original)
})

it.each(['rebind', 'omitted-predecessor'])('refuses an independently adopted %s through actual retained instrument history', async bad => {
  const content: NarSigningIdentityLifecycle = { ...initial, identityId: randomUUID() }
  const enrolled = await propose(content); await adopt(enrolled)
  const next: NarSigningIdentityLifecycle = { ...content, state: 'qualified', sequence: 2,
    predecessor: { versionId: enrolled.versionId, contentSha256: enrolled.contentSha256 },
    qualification: { providerIdentity: evidence, historicalVerification: evidence, rollback: evidence } }
  if (bad === 'omitted-predecessor') next.predecessor = null
  else { next.identity = { ...provider, vaultOrigin: 'https://different-vault.vault.azure.net' }; next.identitySha256 = instrumentContentHash(next.identity) }
  await adopt(await propose(next))
  expect(await read(content.identityId)).toMatchObject({ state: 'adoption_required', signingAuthorized: false })
})

it('refuses a title-only vote, rolls back failed audit, and re-reads superseding finite activation intent without granting signing', async () => {
  const content: NarSigningIdentityLifecycle = { ...initial, identityId: randomUUID() }
  const enrolled = await propose(content)
  await expect(k.as(U.treasurer)(tx => recordApprovalDecision(tx, k.deps, { organizationId: ORG,
    approvalRequestId: enrolled.approvalRequestId!, approverUserId: U.treasurer, decision: 'approved' }))).rejects.toThrow('RESOURCE_FACTS_MISSING')
  await adopt(enrolled)
  const qualified: NarSigningIdentityLifecycle = { ...content, state: 'qualified', sequence: 2,
    predecessor: { versionId: enrolled.versionId, contentSha256: enrolled.contentSha256 },
    qualification: { providerIdentity: evidence, historicalVerification: evidence, rollback: evidence } }
  const qualification = await propose(qualified); await adopt(qualification)
  const activation: NarSigningIdentityLifecycle = { ...qualified, state: 'activation_approved', sequence: 3,
    predecessor: { versionId: qualification.versionId, contentSha256: qualification.contentSha256 },
    activationWindow: { notBefore: new Date(Date.now() - 120_000).toISOString(), expiresAt: new Date(Date.now() - 60_000).toISOString() } }
  await expect(k.as(U.president)(tx => appendInstrumentVersion(tx, k.deps, { organizationId: ORG, authorUserId: U.president,
    kind: 'policy', key: enrolled.instrumentKey, content: activation, approval: 'kernel', namedApproverIds: [U.vp] },
  async () => { throw new Error('controlled audit failure') }))).rejects.toThrow('controlled audit failure')
  expect(await read(content.identityId)).toMatchObject({ state: 'adopted', identity: { state: 'qualified' }, version: { id: qualification.versionId } })
  const approved = await propose(activation); await adopt(approved)
  expect(await read(content.identityId)).toMatchObject({ state: 'adopted', identity: { state: 'activation_approved' }, version: { id: approved.versionId },
    activationApprovalEffective: false, signingAuthorized: false, activationExecuted: false })
})

it('refuses an adopted resurrection without falling back, and canonical unauthorized readers cannot inspect it', async () => {
  const history = await k.as(U.president)(tx => tx.query<InstrumentVersionView & { content_sha256: string }>(
    'SELECT * FROM ue_governance_instrument_versions WHERE organization_id=$1 AND instrument_key=$2 ORDER BY version DESC LIMIT 1', [ORG, key]))
  const prior = history.rows[0]
  const invalid: NarSigningIdentityLifecycle = { ...(prior.content as NarSigningIdentityLifecycle), state: 'qualified', sequence: 6,
    predecessor: { versionId: prior.id, contentSha256: prior.content_sha256 } }
  await adopt(await propose(invalid)) // Deliberately bypass route content validation to challenge the consumer independently.
  expect(await read()).toMatchObject({ state: 'adoption_required', signingAuthorized: false })
  await expect(k.as(U.member)(tx => readNarSigningIdentityLifecycle(asRlsTx(tx), { organizationId: ORG, userId: U.member }, identityId)))
    .rejects.toMatchObject({ code: 'forbidden' })
})
