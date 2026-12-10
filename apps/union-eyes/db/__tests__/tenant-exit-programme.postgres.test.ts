/**
 * The governed tenant exit on the combined schema, as the real roles (OPS-07; platform 0129, on the legal holds of 0128).
 *
 * Proves, against native PostgreSQL with FORCE row-level security:
 *   - a proposal stands only on its own open, critical, two-approval kernel request; authorization waits for the kernel to
 *     satisfy it; a retried operation id is the same programme and a second live programme is refused;
 *   - the export reads the organization's own records and live document bytes, never another organization's, seals them into parts
 *     bound by the manifest digest, accounts for every relation it could not read or attribute, withholds credential columns, and
 *     never claims organizational completeness while a gap remains;
 *   - delivery needs the digest of every decrypted part in order (not the manifest digest); parts are insert-only;
 *   - access is revoked only on or after the effective date, only after the tenant-plane access paths are ended and every member's
 *     access is gone, and the disposal it records is held while a live legal hold exists; nothing is ever deleted;
 *   - another organization reads none of it.
 *
 * The auth-plane member revocation is a port: production offboards each member through revokeMemberAccess (member-revocation.ts);
 * here the operator ends the fixture memberships, so that leg is not native auth-gateway evidence.
 * Skipped unless UE_AUTHORITY_COMBINED_URL points at an ADMIN connection to a disposable, fully bootstrapped database.
 */
import { createHash, randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { insertOrganization } from './page-reads-seed'

const URL = process.env.UE_AUTHORITY_COMBINED_URL
const SECRET = 'tenant-exit-native-test-secret-0123456789abcdef'

vi.mock('@/db/db', async () => ({ db: (await import('./native-savepoint-harness')).ambientDb }))
vi.mock('@/db', async () => ({ db: (await import('./native-savepoint-harness')).ambientDb }))
vi.mock('@/lib/db/with-rls-context', async () => (await import('./native-savepoint-harness')).contextModule)
vi.mock('@/lib/audit/atomic-audit', async () => ({ persistAtomicAudit: (await import('./native-savepoint-harness')).recordAudit }))

const { savepointHarness, RUNTIME_ROLE } = await import('./native-savepoint-harness')
const exit = await import('@/lib/tenant-exit/programme')
const holds = await import('@/lib/retention/legal-holds')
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
  /** The operator stands in for the auth plane: it ends the fixture memberships, as revokeMemberAccess does for each member. */
  const endMemberships = (leave = 0) => async (organizationId: string) => {
    const live = Number((await rows(`SELECT count(*)::int n FROM user_management.organization_users WHERE organization_id = $1 AND is_active IS NOT FALSE`, [organizationId]))[0].n)
    await admin.query(`UPDATE user_management.organization_users SET is_active = false WHERE organization_id = $1 AND user_id NOT IN (SELECT user_id FROM user_management.organization_users WHERE organization_id = $1 ORDER BY user_id LIMIT $2)`, [organizationId, leave])
    return { live, remaining: Number((await rows(`SELECT count(*)::int n FROM user_management.organization_users WHERE organization_id = $1 AND is_active IS NOT FALSE`, [organizationId]))[0].n) }
  }
  const proposal = (effectiveAt: Date) => ({ operationId: randomUUID(), reason: 'The institution is leaving the platform under its board resolution', effectiveAt: effectiveAt.toISOString(), namedApproverIds: [VICE, TREASURER] })
  const approve = async (approvalRequestId: string) => {
    for (const approver of [VICE, TREASURER])
      await as(approver, (tx) => recordApprovalDecision(drizzleExecutor(tx as never), kernelDeps, { organizationId: ORG, approvalRequestId, approverUserId: approver, decision: 'approved' }))
  }
  const download = async (programmeId: string, parts: number) => {
    const plaintexts: Buffer[] = []
    for (let sequence = 1; sequence <= parts; sequence++)
      plaintexts.push((await as(ADMIN, (tx) => exit.readTenantExitPart(tx as never, actor(ADMIN), programmeId, sequence, SECRET))).bytes)
    return plaintexts
  }
  /** Proposed, approved, authorized, exported and delivered: the programme then awaits revocation. */
  const delivered = async (effectiveAt: Date) => {
    const { programme } = await as(ADMIN, (tx) => exit.proposeTenantExit(tx as never, actor(ADMIN), proposal(effectiveAt)))
    await approve(programme.approval_request_id)
    await as(ADMIN, (tx) => exit.authorizeTenantExit(tx as never, actor(ADMIN), programme.id))
    const exported = await as(ADMIN, (tx) => exit.exportTenantExit(tx as never, actor(ADMIN), programme.id, ports))
    const content = createHash('sha256').update(Buffer.concat(await download(programme.id, exported.export_parts!))).digest('hex')
    await as(ADMIN, (tx) => exit.deliverTenantExit(tx as never, actor(ADMIN), programme.id, { recipient: 'Successor provider (synthetic)', receiptSha256: content }))
    return programme.id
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

  it('exports the organization\'s own records and document bytes into sealed parts, accounts for every gap, and delivers only on the content digest', async () => {
    const { programme } = await as(ADMIN, (tx) => exit.proposeTenantExit(tx as never, actor(ADMIN), proposal(new Date(Date.now() - 60_000))))
    await approve(programme.approval_request_id)
    await as(ADMIN, (tx) => exit.authorizeTenantExit(tx as never, actor(ADMIN), programme.id))
    const exported = await as(ADMIN, (tx) => exit.exportTenantExit(tx as never, actor(ADMIN), programme.id, ports))
    expect(exported.phase).toBe('exported')
    const manifest = exported.manifest as unknown as Awaited<ReturnType<typeof import('@/lib/tenant-exit/organization-export').buildOrganizationExport>>['manifest']
    expect(manifest.relations.exported.find((r) => r.relation === 'public.documents')).toMatchObject({ key: 'organization_id', rows: 2 })
    expect(manifest.relations.exported.find((r) => r.relation === 'public.integration_api_keys')).toMatchObject({ withheldColumns: ['key_hash'] })
    expect(manifest.attachments).toMatchObject({ documents: 2, read: 1, bytes: ATTACHMENT.length })
    expect(manifest.attachments.failures).toEqual([expect.objectContaining({ reason: 'attachment_unreadable' })])
    expect(manifest.relations.unreadable.length).toBeGreaterThan(0)
    expect(manifest.gaps).toEqual(expect.arrayContaining(['row_visibility_bounded_by_tenant_rls', 'unreadable_relations', 'attachment_failures']))
    expect(manifest.organizationComplete).toBe(false)
    expect(exported.manifest_sha256).toBe((await rows(`SELECT encode(sha256(convert_to(manifest::text, 'UTF8')), 'hex') d FROM ue_tenant_exit_programmes WHERE id = $1`, [programme.id]))[0].d)
    const plaintexts = await download(programme.id, exported.export_parts!)
    const text = Buffer.concat(plaintexts.filter((_, i) => !manifest.parts[i].relation.startsWith('attachment:'))).toString('utf8')
    expect(text).toContain('Exit attachment')
    expect(text).not.toContain(`Foreign document ${tag}`)
    expect(text).not.toContain('a'.repeat(64))
    expect(plaintexts.some((p) => p.equals(ATTACHMENT))).toBe(true)
    // Parts are written only while authorized and never changed; another organization reads none of them.
    // The runtime holds no UPDATE or DELETE on parts at all; even the operator meets the guard.
    await refused(raw(ADMIN, sql`UPDATE public.ue_tenant_exit_export_parts SET row_count = row_count + 1 WHERE programme_id = ${programme.id}::uuid`), 'permission denied')
    await refused(admin.query(`UPDATE ue_tenant_exit_export_parts SET row_count = row_count + 1 WHERE programme_id = $1`, [programme.id]), 'UE_TENANT_EXIT_PART_IMMUTABLE')
    await refused(admin.query(`DELETE FROM ue_tenant_exit_export_parts WHERE programme_id = $1`, [programme.id]), 'UE_TENANT_EXIT_PART_IMMUTABLE')
    await refused(raw(ADMIN, sql`INSERT INTO public.ue_tenant_exit_export_parts (organization_id, programme_id, sequence, relation, row_count, plaintext_sha256, plaintext_bytes, nonce, tag, ciphertext)
      VALUES (${ORG}::uuid, ${programme.id}::uuid, 999, 'public.forged', 0, ${'0'.repeat(64)}, 1, ${'0'.repeat(24)}, ${'0'.repeat(32)}, '\\x00'::bytea)`), 'UE_TENANT_EXIT_PART_REFUSED')
    await expect(as(OUTSIDER, (tx) => exit.readTenantExitPart(tx as never, actor(OUTSIDER, FOREIGN), programme.id, 1, SECRET), FOREIGN)).rejects.toMatchObject({ code: 'not_found' })
    expect(await as(OUTSIDER, (tx) => exit.listTenantExits(tx as never, actor(OUTSIDER, FOREIGN)), FOREIGN)).toEqual([])
    // The manifest digest, or any digest short of every part's bytes, is not a receipt.
    for (const receipt of [exported.manifest_sha256!, createHash('sha256').update(Buffer.concat(plaintexts.slice(1))).digest('hex')])
      await expect(as(ADMIN, (tx) => exit.deliverTenantExit(tx as never, actor(ADMIN), programme.id, { recipient: 'Successor provider (synthetic)', receiptSha256: receipt }))).rejects.toMatchObject({ code: 'receipt_mismatch' })
    const content = createHash('sha256').update(Buffer.concat(plaintexts)).digest('hex')
    expect((await as(ADMIN, (tx) => exit.deliverTenantExit(tx as never, actor(ADMIN), programme.id, { recipient: 'Successor provider (synthetic)', receiptSha256: content }))).phase).toBe('delivered')
    expect((await as(ADMIN, (tx) => exit.verifyTenantExit(tx as never, actor(ADMIN), programme.id, SECRET))).export)
      .toEqual({ parts: exported.export_parts, partsVerified: exported.export_parts, manifestBound: true, contentBound: true })
    expect(savepointHarness.audits.filter((a) => a.action === 'tenant_exit.part_downloaded').length).toBeGreaterThanOrEqual(exported.export_parts!)
    expect((await as(ADMIN, (tx) => exit.cancelTenantExit(tx as never, actor(ADMIN), programme.id, { reason: 'Superseded by the revocation proof programme' }))).phase).toBe('cancelled')
  })

  it('revokes access only when effective and nothing remains, records disposal as held under a live legal hold, and never deletes', async () => {
    // Not yet effective: neither the service nor a raw statement revokes it.
    const early = await delivered(new Date(Date.now() + 86_400_000))
    await expect(as(ADMIN, (tx) => exit.revokeTenantExitAccess(tx as never, actor(ADMIN), early, { revokeMembers: endMemberships() }))).rejects.toMatchObject({ code: 'not_effective' })
    await refused(raw(ADMIN, sql`UPDATE public.ue_tenant_exit_programmes SET phase = 'access_revoked', revoked_by = ${ADMIN}, revoked_at = clock_timestamp(), revocation = '{}', disposition_state = 'authorized'
      WHERE id = ${early}::uuid`), 'UE_TENANT_EXIT_REVOCATION_REFUSED')
    await as(ADMIN, (tx) => exit.cancelTenantExit(tx as never, actor(ADMIN), early, { reason: 'Replaced by an effective programme' }))

    const id = await delivered(new Date(Date.now() - 60_000))
    // An administrator cannot simply declare access revoked while an integration key, SCIM or an inbound source is still live.
    await refused(raw(ADMIN, sql`UPDATE public.ue_tenant_exit_programmes SET phase = 'access_revoked', revoked_by = ${ADMIN}, revoked_at = clock_timestamp(), revocation = '{}', disposition_state = 'authorized'
      WHERE id = ${id}::uuid`), 'UE_TENANT_EXIT_ACCESS_REMAINS')
    const hold = await as(ADMIN, (tx) => holds.placeLegalHold(tx as never, actor(ADMIN), { dataClasses: ['case_file'], reason: 'Pending arbitration requires preservation', legalAuthority: 'Arbitration notice 2026-14' }))
    // A member whose access could not be ended refuses the step, and the tenant-plane revocations roll back with it.
    await expect(as(ADMIN, (tx) => exit.revokeTenantExitAccess(tx as never, actor(ADMIN), id, { revokeMembers: endMemberships(1) }))).rejects.toMatchObject({ code: 'members_remain' })
    expect((await rows(`SELECT count(*)::int n FROM integration_api_keys WHERE organization_id = $1 AND revoked_at IS NULL`, [ORG]))[0].n).toBe(1)
    await admin.query(`UPDATE user_management.organization_users SET is_active = true WHERE organization_id = $1`, [ORG])

    const revoked = await as(ADMIN, (tx) => exit.revokeTenantExitAccess(tx as never, actor(ADMIN), id, { revokeMembers: endMemberships() }))
    expect(revoked).toMatchObject({ phase: 'access_revoked', disposition_state: 'held', held_by: [hold.id] })
    expect(revoked.revocation).toMatchObject({ tenantPlane: { inboundSources: 1, inboundCredentials: 1, integrationApiKeys: 1, scimConfigurations: 1 }, members: { remaining: 0 }, holdsChecked: 1 })
    expect((await rows(`SELECT count(*)::int n FROM user_management.organization_users WHERE organization_id = $1 AND is_active IS NOT FALSE`, [ORG]))[0].n).toBe(0)
    expect(await rows(`SELECT status FROM ue_integration_sources WHERE organization_id = $1`, [ORG])).toEqual([{ status: 'revoked' }])
    // No member remains to open the organization's tenant context, so the residue is read by the operator.
    expect(await rows(`SELECT (SELECT count(*)::int FROM ue_integration_source_credentials WHERE organization_id = $1 AND status = 'active') creds,
      (SELECT count(*)::int FROM integration_api_keys WHERE organization_id = $1 AND revoked_at IS NULL) keys,
      (SELECT count(*)::int FROM scim_configurations WHERE organization_id = $1 AND revoked_at IS NULL) scim`, [ORG])).toEqual([{ creds: 0, keys: 0, scim: 0 }])
    await expect(as(ADMIN, (tx) => exit.readTenantExit(tx as never, actor(ADMIN), id))).rejects.toBeDefined()
    // Nothing of the organization was deleted, the record is final, and the disposal it states cannot be rewritten.
    expect((await rows(`SELECT count(*)::int n FROM documents WHERE organization_id = $1`, [ORG]))[0].n).toBe(2)
    await refused(admin.query(`UPDATE ue_tenant_exit_programmes SET disposition_state = 'authorized', held_by = NULL WHERE id = $1`, [id]), 'UE_TENANT_EXIT')
    expect(savepointHarness.audits.map((a) => a.action)).toEqual(expect.arrayContaining(['tenant_exit.access_revoked']))
  })
})
