/** Prepared native OPS-07 kernel approval, capture refusal and isolation cases.
 * Administrative programme approval cannot supply portability or content authority.
 * Real-role execution remains pending; the service performs no whole-organization capture,
 * release, transfer or access termination without the missing adopted contracts.
 */
import { randomUUID, generateKeyPairSync } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { insertOrganization } from './page-reads-seed'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'

import { appendInstrumentVersion, approveInstrumentVersion } from '@/lib/authority/store/governance-instruments'
import { readCurrentTransferEnrollment } from '@/lib/tenant-exit/transfer-enrollment'
import { TRANSFER_ENROLLMENT_PREFIX } from '@/lib/tenant-exit/transfer-enrollment-contract'
import type { ProviderTransferAttempt } from '@/lib/tenant-exit/provider-transfer-verification'
import { contentDigest, sealPart, ORGANIZATION_EXPORT_PURPOSE } from '@/lib/tenant-exit/organization-export'
import { EXIT_ACCESS_SURFACES, EXIT_CLOSURE_PLAN_PREFIX, type TenantExitClosurePlan } from '@/lib/tenant-exit/closure-plan-contract'
import { readTenantExitClosurePlan } from '@/lib/tenant-exit/closure-plan'
import { INFORMATION_INVENTORY_KEY } from '@/lib/retention/information-inventory-contract'
import { DATA_CLASSES } from '@/lib/retention/data-classes'

const URL = process.env.UE_AUTHORITY_COMBINED_URL
const SECRET = 'tenant-exit-native-test-secret-0123456789abcdef'

vi.mock('@/db/db', async () => ({ db: (await import('./native-savepoint-harness')).ambientDb }))
vi.mock('@/db', async () => ({ db: (await import('./native-savepoint-harness')).ambientDb }))
vi.mock('@/lib/db/with-rls-context', async () => (await import('./native-savepoint-harness')).contextModule)
vi.mock('@/lib/audit/atomic-audit', async () => ({ persistAtomicAudit: (await import('./native-savepoint-harness')).recordAudit }))

const { savepointHarness, RUNTIME_ROLE } = await import('./native-savepoint-harness')
const exit = await import('@/lib/tenant-exit/programme')
const inbound = await import('@/lib/integrations/inbound/inbound-source-admin')
const { recordApprovalDecision } = await import('@/lib/authority/store/mutations')
const { drizzleExecutor, kernelDeps } = await import('@/lib/authority/store/route-adapter')

describe.skipIf(!URL)('governed tenant exit on the combined schema, as the real roles', () => {
  const tag = `tx${randomUUID().slice(0, 8)}`
  const ORG = randomUUID()
  const FOREIGN = randomUUID()
  const ADMIN = `admin-${tag}`
  const VICE = `vice-${tag}`
  const TREASURER = `treasurer-${tag}`
  const OUTSIDER = `outsider-${tag}`
  const ATTACHMENT = Buffer.from(`%PDF synthetic exit attachment ${tag}`)
  let admin: pg.Client
  const rows = async (query: string, params: unknown[] = []) => (await admin.query(query, params)).rows as Array<Record<string, unknown>>
  type Tx = Parameters<Parameters<typeof savepointHarness.context>[3]>[0]
  const as = <T,>(userId: string, work: (tx: Tx) => Promise<T>, organizationId = ORG) => savepointHarness.context(RUNTIME_ROLE, organizationId, userId, work)
  const actor = (userId: string, organizationId = ORG) => ({ userId, organizationId })
  const raw = (who: string, statement: ReturnType<typeof sql>, organizationId = ORG) =>
    as(who, (tx) => (tx as unknown as { execute: (s: unknown) => Promise<unknown> }).execute(statement), organizationId)
  const refused = async (work: Promise<unknown>, code: string) => {
    const error = await work.then(() => null, (e: unknown) => e as { message?: string; code?: string; cause?: { message?: string } })
    expect(error, `expected ${code}`).not.toBeNull()
    expect(`${error!.code ?? ''} ${error!.message} ${error!.cause?.message ?? ''}`).toContain(code)
  }
  const reader = async (_container: string | null, path: string) => {
    if (path === `exit/${tag}/missing.pdf`) throw new Error('blob not found')
    return ATTACHMENT
  }
  const ports = { readAttachment: reader, secret: SECRET }
  const proposal = (effectiveAt: Date) => ({ operationId: randomUUID(), reason: 'The institution is leaving the platform under its board resolution', effectiveAt: effectiveAt.toISOString(), namedApproverIds: [VICE, TREASURER] })
  const approve = async (approvalRequestId: string) => {
    for (const approver of [VICE, TREASURER])
      await as(approver, (tx) => recordApprovalDecision(drizzleExecutor(tx as never), kernelDeps, { organizationId: ORG, approvalRequestId, approverUserId: approver, decision: 'approved' }))
  }

  beforeAll(async () => {
    admin = await savepointHarness.start(URL!)
    await insertOrganization(admin, tag, { id: ORG, name: `Exit ${tag}` })
    await insertOrganization(admin, tag, { id: FOREIGN, name: `Foreign ${tag}` })
    await savepointHarness.declare(ADMIN, ORG, 'admin')
    await savepointHarness.declare(VICE, ORG, 'vice_president')
    await savepointHarness.declare(TREASURER, ORG, 'secretary_treasurer')
    await savepointHarness.declare(OUTSIDER, FOREIGN, 'admin')
    await admin.query(`INSERT INTO documents (organization_id, name, file_url, file_type, uploaded_by, blob_path) VALUES
      ($1, 'Exit attachment', 'u', 'pdf', $2, $3), ($1, 'Missing bytes', 'u', 'pdf', $2, $4), ($5, 'Foreign document ${tag}', 'u', 'pdf', $2, $6)`,
    [ORG, ADMIN, `exit/${tag}/doc.pdf`, `exit/${tag}/missing.pdf`, FOREIGN, `exit/${tag}/foreign.pdf`])
    await admin.query(`INSERT INTO integration_api_keys (organization_id, name, key_hash, key_prefix, scopes, created_by, is_active) VALUES ($1, 'Exit key', $2, 'uek_', '{read}', $3, true)`,
      [ORG, 'a'.repeat(64), ADMIN])
    await admin.query(`INSERT INTO scim_configurations (organization_id, base_url, user_attribute_mapping, created_by, enabled, sync_users, sync_groups, deprovision_action, users_synced, groups_synced)
      VALUES ($1, 'https://scim.example.test', '{}', $2, true, true, false, 'suspend', 0, 0)`, [ORG, ADMIN])
    await as(ADMIN, async (tx) => {
      await inbound.authorizeInboundSource(tx as never, { organizationId: ORG, sourceKey: `exit-${tag}`, actorId: ADMIN })
      await inbound.registerSourceCredential(tx as never, { organizationId: ORG, sourceKey: `exit-${tag}`, keyId: `key-${tag}`, secretRef: 'env://UE_INTEGRATION_EXIT_TEST', actorId: ADMIN })
    })
  }, 180_000)

  afterAll(async () => {
    await admin?.end()
    await savepointHarness.stop()
  })

  beforeEach(() => { savepointHarness.audits.length = 0 })

  it('stands a proposal on its own critical kernel request, authorizes only once two named executives approve, and keeps one live programme', async () => {
    const input = proposal(new Date(Date.now() + 86_400_000))
    const { programme, replayed } = await as(ADMIN, (tx) => exit.proposeTenantExit(tx as never, actor(ADMIN), input))
    expect(replayed).toBe(false)
    expect(programme.phase).toBe('proposed')
    expect(await rows(`SELECT subject_type, subject_id::text, risk_class, required_approvals, status FROM ue_authority_approval_requests WHERE id = $1`, [programme.approval_request_id]))
      .toEqual([{ subject_type: 'tenant_exit', subject_id: programme.id, risk_class: 'critical', required_approvals: 2, status: 'open' }])
    expect((await as(ADMIN, (tx) => exit.proposeTenantExit(tx as never, actor(ADMIN), input))).replayed).toBe(true)
    // Another programme cannot borrow this request: the kernel request names its own programme as subject.
    await refused(raw(ADMIN, sql`INSERT INTO public.ue_tenant_exit_programmes (organization_id, operation_id, reason, effective_at, proposed_by, approval_request_id)
      VALUES (${ORG}::uuid, gen_random_uuid(), 'Forged on a borrowed kernel request', now(), ${ADMIN}, ${programme.approval_request_id}::uuid)`), 'UE_TENANT_EXIT_PROPOSAL_REFUSED')
    await expect(as(ADMIN, (tx) => exit.proposeTenantExit(tx as never, actor(ADMIN), proposal(new Date())))).rejects.toMatchObject({ code: 'live_programme_exists' })
    await expect(as(ADMIN, (tx) => exit.authorizeTenantExit(tx as never, actor(ADMIN), programme.id))).rejects.toMatchObject({ code: 'approval_required' })
    await as(VICE, (tx) => recordApprovalDecision(drizzleExecutor(tx as never), kernelDeps, { organizationId: ORG, approvalRequestId: programme.approval_request_id, approverUserId: VICE, decision: 'approved' }))
    await expect(as(ADMIN, (tx) => exit.authorizeTenantExit(tx as never, actor(ADMIN), programme.id))).rejects.toMatchObject({ code: 'approval_required' })
    await as(TREASURER, (tx) => recordApprovalDecision(drizzleExecutor(tx as never), kernelDeps, { organizationId: ORG, approvalRequestId: programme.approval_request_id, approverUserId: TREASURER, decision: 'approved' }))
    expect((await as(ADMIN, (tx) => exit.authorizeTenantExit(tx as never, actor(ADMIN), programme.id))).phase).toBe('authorized')
    // Identity and reason are fixed, and nothing is ever deleted.
    await refused(raw(ADMIN, sql`UPDATE public.ue_tenant_exit_programmes SET effective_at = now() - interval '1 day' WHERE id = ${programme.id}::uuid`), 'UE_TENANT_EXIT_IDENTITY_IMMUTABLE')
    await refused(admin.query(`DELETE FROM ue_tenant_exit_programmes WHERE id = $1`, [programme.id]), 'UE_TENANT_EXIT_RETAINED')
    expect((await as(ADMIN, (tx) => exit.cancelTenantExit(tx as never, actor(ADMIN), programme.id, { reason: 'Board withdrew the exit resolution' }))).phase).toBe('cancelled')
  })

  it('refuses whole-organization capture after kernel programme approval without reading document bytes', async () => {
    const { programme } = await as(ADMIN, tx => exit.proposeTenantExit(tx as never, actor(ADMIN), proposal(new Date())))
    await approve(programme.approval_request_id)
    await as(ADMIN, tx => exit.authorizeTenantExit(tx as never, actor(ADMIN), programme.id))
    const readAttachment = vi.fn(reader)
    await expect(as(ADMIN, tx => exit.exportTenantExit(tx as never, actor(ADMIN), programme.id, { ...ports, readAttachment })))
      .rejects.toMatchObject({ code: 'export_classification_unavailable' })
    expect(readAttachment).not.toHaveBeenCalled()
    expect(await rows('SELECT id FROM ue_tenant_exit_export_parts WHERE programme_id=$1', [programme.id])).toEqual([])
    expect(await as(ADMIN, tx => exit.readTenantExit(tx as never, actor(ADMIN), programme.id))).toMatchObject({ phase: 'authorized', exported_at: null })
    expect(savepointHarness.audits.map(a => a.action)).not.toContain('tenant_exit.exported')
    await as(ADMIN, tx => exit.cancelTenantExit(tx as never, actor(ADMIN), programme.id, { reason: 'Cancel unavailable capture' }))
  })

  it('preserves tenant isolation and refuses access termination while capture remains unavailable', async () => {
    const { programme } = await as(ADMIN, tx => exit.proposeTenantExit(tx as never, actor(ADMIN), proposal(new Date())))
    await approve(programme.approval_request_id)
    await as(ADMIN, tx => exit.authorizeTenantExit(tx as never, actor(ADMIN), programme.id))
    await expect(as(OUTSIDER, tx => exit.readTenantExit(tx as never, actor(OUTSIDER, FOREIGN), programme.id), FOREIGN)).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(ADMIN, tx => exit.revokeTenantExitAccess(tx as never, actor(ADMIN), programme.id))).rejects.toMatchObject({ code: 'wrong_phase' })
    expect(await as(ADMIN, tx => exit.verifyTenantExit(tx as never, actor(ADMIN), programme.id, SECRET))).toMatchObject({ disposalAuthorizedNow: false, deletionExecutedByProduct: false })
    expect((await rows('SELECT count(*)::int n FROM user_management.organization_users WHERE organization_id=$1 AND is_active IS NOT FALSE', [ORG]))[0].n).toBeGreaterThan(0)
    expect(savepointHarness.audits.map(a => a.action)).not.toContain('tenant_exit.access_revoked')
    await as(ADMIN, tx => exit.cancelTenantExit(tx as never, actor(ADMIN), programme.id, { reason: 'Cancel unavailable capture' }))
  })

  it('reads only exact independently adopted transfer-key enrollment and refuses foreign or superseded authority', async () => {
    const { programme } = await as(ADMIN, tx => exit.proposeTenantExit(tx as never, actor(ADMIN), proposal(new Date())))
    const operationId = randomUUID(), now = Date.now()
    const pair = () => generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
    const content = { schema: 'ue.exit-transfer-enrollment.v1', state: 'active', organizationId: ORG, programmeId: programme.id,
      operationId, manifestSha256: 'b'.repeat(64), initiatedBy: ADMIN, providerPrincipalId: 'synthetic-provider',
      recipient: { principalId: 'synthetic-recipient', enrollmentId: randomUUID(), spkiDerBase64: pair() },
      destination: { principalId: 'synthetic-destination', enrollmentId: randomUUID(), spkiDerBase64: pair() },
      witnessId: 'synthetic-witness', witnessKeySha256: 'a'.repeat(64), validFrom: now - 1000,
      expiresAt: now + 120_000, minimumRetentionUntil: now + 3_600_000, sourceInstrument: 'Controlled adopted identity enrollment; no content authority' }
    const key = TRANSFER_ENROLLMENT_PREFIX + operationId
    const adopt = async (body: unknown) => {
      const version = await as(ADMIN, tx => appendInstrumentVersion(drizzleExecutor(tx as never), kernelDeps, {
        organizationId: ORG, authorUserId: ADMIN, kind: 'policy', key, content: body, approval: 'kernel', namedApproverIds: [VICE],
      }, entry => persistAtomicAudit(tx as never, entry)))
      if (!version.approvalRequestId) throw Error('native kernel approval request required')
      await as(VICE, tx => recordApprovalDecision(drizzleExecutor(tx as never), kernelDeps, {
        organizationId: ORG, approvalRequestId: version.approvalRequestId!, approverUserId: VICE, decision: 'approved',
      }))
      await as(ADMIN, tx => approveInstrumentVersion(drizzleExecutor(tx as never), kernelDeps, {
        organizationId: ORG, actorUserId: ADMIN, kind: 'policy', key, versionId: version.versionId, approval: 'kernel',
      }, entry => persistAtomicAudit(tx as never, entry)))
      return version
    }
    const version = await adopt(content)
    const attempt: ProviderTransferAttempt = { organizationId: ORG, programmeId: programme.id, operationId,
      authorizationId: version.versionId, manifestSha256: content.manifestSha256, partCount: 1,
      providerPrincipalId: content.providerPrincipalId, destinationId: content.destination.principalId, recipientId: content.recipient.principalId,
      initiatedBy: ADMIN, witnessId: content.witnessId, witnessKeySha256: content.witnessKeySha256,
      authorizedAt: Date.now(), expiresAt: content.expiresAt, requiredRetentionUntil: content.minimumRetentionUntil }
    const enrolled = await as(ADMIN, tx => readCurrentTransferEnrollment(tx as never, actor(ADMIN), attempt))
    expect(enrolled).toMatchObject({ versionId: version.versionId, contentExportAuthorized: false })
    expect(await as(OUTSIDER, tx => readCurrentTransferEnrollment(tx as never, actor(OUTSIDER, FOREIGN), attempt), FOREIGN)).toBeNull()
    await adopt({ ...content, state: 'revoked' })
    expect(await as(ADMIN, tx => readCurrentTransferEnrollment(tx as never, actor(ADMIN), attempt))).toBeNull()
    expect(await rows('SELECT id FROM ue_tenant_exit_export_parts WHERE programme_id=$1', [programme.id])).toEqual([])
    await as(ADMIN, tx => exit.cancelTenantExit(tx as never, actor(ADMIN), programme.id, { reason: 'Cancel identity-only native programme' }))
  })

  it('binds an adopted institution-only closure plan to current inventory and exact retained export without authorizing termination', async () => {
    const { programme } = await as(ADMIN, tx => exit.proposeTenantExit(tx as never, actor(ADMIN), proposal(new Date(Date.now() - 1000))))
    await approve(programme.approval_request_id)
    await as(ADMIN, tx => exit.authorizeTenantExit(tx as never, actor(ADMIN), programme.id))
    const adopt = async (key: string, content: unknown) => {
      const approvers = key.startsWith(EXIT_CLOSURE_PLAN_PREFIX) ? [VICE, TREASURER] : [VICE]
      const version = await as(ADMIN, tx => appendInstrumentVersion(drizzleExecutor(tx as never), kernelDeps, {
        organizationId: ORG, authorUserId: ADMIN, kind: 'policy', key, content, approval: 'kernel', namedApproverIds: approvers,
      }, entry => persistAtomicAudit(tx as never, entry)))
      if (!version.approvalRequestId) throw Error('native kernel approval required')
      // A closure plan is a critical instrument: two named approvers, neither of them the author.
      for (const approver of approvers) await as(approver, tx => recordApprovalDecision(drizzleExecutor(tx as never), kernelDeps, {
        organizationId: ORG, approvalRequestId: version.approvalRequestId!, approverUserId: approver, decision: 'approved',
      }))
      await as(ADMIN, tx => approveInstrumentVersion(drizzleExecutor(tx as never), kernelDeps, {
        organizationId: ORG, actorUserId: ADMIN, kind: 'policy', key, versionId: version.versionId, approval: 'kernel',
      }, entry => persistAtomicAudit(tx as never, entry)))
      return version
    }
    const inventory = { schema: 'ue.information-inventory.v1', organizationId: ORG,
      basis: 'Controlled institutional closure inventory fixture', controllerReference: 'fixture-institutional-controller',
      classes: DATA_CLASSES.map(entry => ({ dataClass: entry.id, purposes: ['Institutional continuity'],
        retentionBasis: 'Controlled fixture retention basis pending actual institutional evidence',
        copies: [{ copyId: randomUUID(), systemId: 'synthetic-primary', locatorReference: 'fixture:catalogue:' + entry.id,
          kind: 'primary', classification: 'restricted', custody: 'institution', obligationReference: 'fixture-obligation',
          evidenceReference: 'fixture-catalogue', evidenceSha256: 'a'.repeat(64) }] })) }
    const adoptedInventory = await adopt(INFORMATION_INVENTORY_KEY, inventory)
    // Retained legacy bytes only. This is not a product capture or portability admission.
    const part = { id: randomUUID(), sequence: 1, relation: 'public.synthetic', rows: 1, plaintext: Buffer.from('synthetic retained legacy evidence') }
    const sealed = sealPart(ORG, programme.id, part, SECRET)
    const manifest = { version: ORGANIZATION_EXPORT_PURPOSE, organizationId: ORG, programmeId: programme.id,
      parts: [{ sequence: 1, relation: part.relation, rows: 1, bytes: sealed.bytes, sha256: sealed.sha256 }],
      relations: { exported: [{ relation: part.relation, key: 'organization_id', rows: 1, withheldColumns: [] }], unreadable: [], failed: [], unattributed: [] },
      attachments: { documents: 0, read: 0, failures: [], bytes: 0 }, gaps: ['row_visibility_bounded_by_tenant_rls'], organizationComplete: false }
    await raw(ADMIN, sql`INSERT INTO public.ue_tenant_exit_export_parts
      (id,organization_id,programme_id,sequence,relation,row_count,plaintext_sha256,plaintext_bytes,nonce,tag,ciphertext)
      VALUES(${part.id}::uuid,${ORG}::uuid,${programme.id}::uuid,1,${part.relation},1,${sealed.sha256},${sealed.bytes},${sealed.nonce},${sealed.tag},${sealed.ciphertext})`)
    const manifestText = JSON.stringify(manifest)
    await raw(ADMIN, sql`UPDATE public.ue_tenant_exit_programmes SET phase='exported',exported_by=${ADMIN},exported_at=clock_timestamp(),
      manifest=${manifestText}::jsonb,export_parts=1,manifest_sha256=encode(sha256(convert_to(${manifestText}::jsonb::text,'UTF8')),'hex'),
      content_sha256=${contentDigest([part.plaintext])} WHERE id=${programme.id}::uuid`)
    const retained = await as(ADMIN, tx => exit.readTenantExit(tx as never, actor(ADMIN), programme.id))
    const now = Date.now(), obligationId = randomUUID()
    const plan: TenantExitClosurePlan = {
      schema: 'ue.exit-closure-plan.v1', state: 'active', organizationId: ORG, programmeId: programme.id, initiatedBy: ADMIN,
      exportManifestSha256: retained.manifest_sha256!, informationInventory: { versionId: adoptedInventory.versionId, contentSha256: adoptedInventory.contentSha256 },
      transfer: { operationId: randomUUID(), enrollmentVersionId: randomUUID(), recipientId: 'synthetic-recipient', destinationId: 'synthetic-destination', objectSetSha256: 'b'.repeat(64) },
      effectiveAt: Date.parse(retained.effective_at), expiresAt: now + 86_400_000,
      organizationOnly: true, globalAccountTermination: false, retainedRecordsDeletionAuthorized: false,
      accessSurfaces: EXIT_ACCESS_SURFACES.map(surface => ({ surface, organizationId: ORG, handling: 'terminate', residualObligationId: null,
        sourceInstrument: 'Controlled institution-specific access plan; coverage not proved' })),
      residualObligations: [{ obligationId, kind: 'legal_hold', recordId: randomUUID(), authority: { versionId: randomUUID(), contentSha256: 'c'.repeat(64) },
        responsiblePrincipalId: TREASURER, handling: 'retain_and_review', reviewAt: now + 3_600_000 }],
      sourceInstrument: 'Controlled adopted closure plan; no actual provider/access/obligation proof',
    }
    const key = EXIT_CLOSURE_PLAN_PREFIX + programme.id, adopted = await adopt(key, plan)
    const binding = { id: retained.id, proposedBy: retained.proposed_by, approvalRequestId: retained.approval_request_id,
      phase: retained.phase, effectiveAt: retained.effective_at, manifestSha256: retained.manifest_sha256 }
    expect(await as(ADMIN, tx => readTenantExitClosurePlan(tx as never, actor(ADMIN), binding)))
      .toMatchObject({ state: 'adopted', versionId: adopted.versionId, terminationAuthorized: false, residualReconciliationVerified: false,
        disposalAuthorized: false, globalAccountTermination: false, residualObligations: [{ obligationId, responsiblePrincipalId: TREASURER }] })
    await expect(as(ADMIN, tx => exit.revokeTenantExitAccess(tx as never, actor(ADMIN), programme.id))).rejects.toMatchObject({ code: 'wrong_phase' })
    await adopt(INFORMATION_INVENTORY_KEY, { ...inventory, basis: 'Controlled superseding inventory invalidates the previous closure-plan binding' })
    expect(await as(ADMIN, tx => readTenantExitClosurePlan(tx as never, actor(ADMIN), binding))).toMatchObject({ state: 'information_inventory_unverified', terminationAuthorized: false })
    await adopt(key, { ...plan, state: 'revoked' })
    expect(await as(ADMIN, tx => readTenantExitClosurePlan(tx as never, actor(ADMIN), binding))).toMatchObject({ state: 'revoked', terminationAuthorized: false })
    expect((await rows('SELECT count(*)::int n FROM user_management.organization_users WHERE organization_id=$1 AND is_active IS NOT FALSE', [ORG]))[0].n).toBeGreaterThan(0)
    expect(savepointHarness.audits.map(entry => entry.action)).not.toContain('tenant_exit.access_revoked')
    await as(ADMIN, tx => exit.cancelTenantExit(tx as never, actor(ADMIN), programme.id, { reason: 'Cancel planning-only closure native fixture' }))
  })

})
