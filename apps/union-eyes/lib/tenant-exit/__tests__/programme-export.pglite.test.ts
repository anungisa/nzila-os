/** Component proof with the real guards and envelope; the approval fixture is not a canonical kernel/session proof. */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { buildOrganizationExport, contentDigest, sealPart, type OrganizationExportManifest } from '../organization-export'
import { cancelTenantExit, deliverTenantExit, exportTenantExit, readTenantExit, readTenantExitPart, revokeTenantExitAccess, verifyTenantExit } from '../programme'

const { failAudit } = vi.hoisted(() => ({ failAudit: { value: false } }))
vi.mock('@/lib/authority/store/mutations', () => ({ openApprovalRequest: vi.fn() }))
vi.mock('@/lib/authority/store/route-adapter', () => ({ drizzleExecutor: vi.fn() }))
vi.mock('@/lib/audit/atomic-audit', async () => {
  const { sql } = await import('drizzle-orm')
  return {
    persistAtomicAudit: async (tx: RLSTx, entry: { action: string; resourceId: string }) => {
      if (failAudit.value) throw new Error('Mandatory audit unavailable')
      await tx.execute(sql`INSERT INTO public.fixture_audits (programme_id, action)
        VALUES (${entry.resourceId}::uuid, ${entry.action})`)
    },
  }
})

const pg = new PGlite()
const db = drizzle(pg)
const actor = { organizationId: randomUUID(), userId: 'fixture-admin' }
const secret = 'fixture-tenant-exit-key-0123456789abcdef'
const attachment = Buffer.from('Synthetic attachment')
const readAttachment = async () => attachment
const recipient = 'Fixture successor'
const run = <T,>(work: (tx: RLSTx) => Promise<T>) => db.transaction(async (tx) => {
  await tx.execute(sql`SELECT set_config('app.current_user_id', ${actor.userId}, true)`)
  return work(tx as unknown as RLSTx)
})

async function authorizedProgramme() {
  const id = randomUUID()
  const approval = randomUUID()
  await run(async (tx) => {
    await tx.execute(sql`INSERT INTO public.ue_authority_approval_requests
      VALUES (${approval}::uuid, ${actor.organizationId}::uuid, 'tenant_exit', ${id}::uuid, 'open', 'critical', 2, ${actor.userId})`)
    await tx.execute(sql`INSERT INTO public.ue_tenant_exit_programmes
      (id, organization_id, operation_id, reason, effective_at, proposed_by, approval_request_id)
      VALUES (${id}::uuid, ${actor.organizationId}::uuid, gen_random_uuid(), 'Fixture organization exit', now() - interval '1 day', ${actor.userId}, ${approval}::uuid)`)
    await tx.execute(sql`UPDATE public.ue_authority_approval_requests SET status = 'satisfied' WHERE id = ${approval}::uuid`)
    await tx.execute(sql`UPDATE public.ue_tenant_exit_programmes SET phase = 'authorized', authorized_by = ${actor.userId},
      authorized_at = clock_timestamp() WHERE id = ${id}::uuid`)
  })
  return id
}

beforeAll(async () => {
  await pg.exec(`
    CREATE TABLE organizations (id uuid PRIMARY KEY);
    INSERT INTO organizations VALUES ('${actor.organizationId}');
    CREATE TABLE ue_authority_approval_requests (id uuid PRIMARY KEY, organization_id uuid, subject_type text,
      subject_id uuid, status text, risk_class text, required_approvals integer, proposed_by text);
    CREATE TABLE documents (id uuid, organization_id uuid, blob_path text, deleted_at timestamptz);
    INSERT INTO documents VALUES (gen_random_uuid(), '${actor.organizationId}', 'fixture.pdf', NULL);
    CREATE TABLE fixture_audits (programme_id uuid, action text);
    CREATE TABLE ue_integration_sources (organization_id uuid, status text);
    CREATE TABLE ue_integration_source_credentials (organization_id uuid, status text);
    CREATE TABLE integration_api_keys (organization_id uuid, revoked_at timestamptz, is_active boolean);
    CREATE TABLE integration_credential_bindings (organization_id uuid, revoked_at timestamptz);
    CREATE TABLE scim_configurations (organization_id uuid, revoked_at timestamptz);
    CREATE TABLE ue_support_access_grants (organization_id uuid, status text, revoked_at timestamptz, expires_at timestamptz);
    CREATE TABLE ue_legal_holds (organization_id uuid, released_at timestamptz);
  `)
  await pg.exec(readFileSync(new URL('../../../db/migrations-platform/0129_governed_tenant_exit.sql', import.meta.url), 'utf8'))
})
afterAll(async () => { await pg.close() })

describe('organization exit content admission', () => {
  it('records a receipt only for the exact ordered contents and does not advance if the mandatory audit fails', async () => {
    const id = await authorizedProgramme()
    const exported = await run((tx) => exportTenantExit(tx, actor, id, { secret, readAttachment }))
    expect(exported.manifest).toMatchObject({ organizationComplete: false, attachments: { read: 1 } })
    const plaintexts = await run(async (tx) => {
      const verified: Buffer[] = []
      for (let sequence = 1; sequence <= exported.export_parts!; sequence++)
        verified.push((await readTenantExitPart(tx, actor, id, sequence, secret)).bytes)
      return verified
    })
    expect(plaintexts.some((part) => part.equals(attachment))).toBe(true)
    const receiptSha256 = contentDigest(plaintexts)
    for (const wrong of [exported.manifest_sha256!, contentDigest(plaintexts.toReversed())])
      await expect(run((tx) => deliverTenantExit(tx, actor, id, { recipient, receiptSha256: wrong }, secret)))
        .rejects.toMatchObject({ code: 'receipt_mismatch' })
    await expect(run((tx) => deliverTenantExit(tx, actor, id, { recipient, receiptSha256 }, `${secret}-wrong`)))
      .rejects.toMatchObject({ code: 'export_verification_failed' })

    failAudit.value = true
    try {
      await expect(run((tx) => deliverTenantExit(tx, actor, id, { recipient, receiptSha256 }, secret)))
        .rejects.toThrow('Mandatory audit unavailable')
    } finally {
      failAudit.value = false
    }
    expect(await run((tx) => readTenantExit(tx, actor, id))).toMatchObject({ phase: 'exported' })
    const delivered = await run((tx) => deliverTenantExit(tx, actor, id, { recipient, receiptSha256 }, secret))
    expect(delivered).toMatchObject({ phase: 'delivered', recipient })
    expect(delivered).not.toHaveProperty('content_sha256')
    expect(delivered).not.toHaveProperty('receipt_sha256')
    expect((await run((tx) => verifyTenantExit(tx, actor, id, secret))).export)
      .toMatchObject({ manifestBound: true, manifestMatchesParts: true, contentBound: true, receiptBound: true })

    await expect(run((tx) => revokeTenantExitAccess(tx, actor, id)))
      .rejects.toMatchObject({ code: 'revocation_verification_unavailable' })
    expect(await run((tx) => verifyTenantExit(tx, actor, id, secret)))
      .toMatchObject({ phase: 'delivered', liveHolds: 0, externalTransferVerified: false, disposalAuthorizedNow: false, deletionExecutedByProduct: false })
    await pg.query('INSERT INTO ue_legal_holds VALUES ($1, NULL)', [actor.organizationId])
    await expect(run((tx) => revokeTenantExitAccess(tx, actor, id)))
      .rejects.toMatchObject({ code: 'revocation_verification_unavailable' })
    expect(await run((tx) => verifyTenantExit(tx, actor, id, secret)))
      .toMatchObject({ phase: 'delivered', liveHolds: 1, disposalAuthorizedNow: false })
    const audits = await pg.query<{ action: string }>('SELECT action FROM fixture_audits WHERE programme_id = $1', [id])
    expect(audits.rows.filter(({ action }) => action === 'tenant_exit.delivered')).toHaveLength(1)
    expect(audits.rows).not.toContainEqual({ action: 'tenant_exit.access_revoked' })
    await run((tx) => cancelTenantExit(tx, actor, id, { reason: 'End the fixture programme' }))
  })

  it.each([
    { mismatch: 'descriptor', manifestBound: true, manifestMatchesParts: false },
    { mismatch: 'ciphertext', manifestBound: true, manifestMatchesParts: true },
    { mismatch: 'aggregate digest', manifestBound: true, manifestMatchesParts: true },
    { mismatch: 'coverage claim', manifestBound: false, manifestMatchesParts: false },
  ])('refuses a stored receipt with an invalid $mismatch', async ({ mismatch, manifestBound, manifestMatchesParts }) => {
    const id = await authorizedProgramme()
    const { receiptSha256 } = await run(async (tx) => {
      const { parts, manifest } = await buildOrganizationExport(tx, actor.organizationId, id, readAttachment)
      for (const part of parts) {
        const sealed = sealPart(actor.organizationId, id, part, secret)
        if (mismatch === 'ciphertext' && part.sequence === 1) sealed.ciphertext[0] ^= 1
        await tx.execute(sql`INSERT INTO public.ue_tenant_exit_export_parts
          (id, organization_id, programme_id, sequence, relation, row_count, plaintext_sha256, plaintext_bytes, nonce, tag, ciphertext)
          VALUES (${part.id}::uuid, ${actor.organizationId}::uuid, ${id}::uuid, ${part.sequence}, ${part.relation}, ${part.rows},
            ${sealed.sha256}, ${sealed.bytes}, ${sealed.nonce}, ${sealed.tag}, ${sealed.ciphertext})`)
      }
      const storedManifest: OrganizationExportManifest = {
        ...manifest,
        parts: mismatch === 'descriptor'
          ? manifest.parts.map((part) => part.sequence === 1 ? { ...part, sha256: 'f'.repeat(64) } : part)
          : manifest.parts,
        ...(mismatch === 'coverage claim' ? { organizationComplete: true, gaps: [] } : {}),
      }
      const json = JSON.stringify(storedManifest)
      const receiptSha256 = mismatch === 'aggregate digest' ? 'f'.repeat(64) : contentDigest(parts.map((part) => part.plaintext))
      await tx.execute(sql`UPDATE public.ue_tenant_exit_programmes SET phase = 'exported', exported_by = ${actor.userId},
        exported_at = clock_timestamp(), manifest = ${json}::jsonb, export_parts = ${parts.length},
        manifest_sha256 = encode(sha256(convert_to(${json}::jsonb::text, 'UTF8')), 'hex'), content_sha256 = ${receiptSha256}
        WHERE id = ${id}::uuid`)
      return { receiptSha256 }
    })
    if (mismatch !== 'aggregate digest')
      await expect(run((tx) => readTenantExitPart(tx, actor, id, 1, secret)))
        .rejects.toMatchObject({ code: 'export_verification_failed' })
    await expect(run((tx) => deliverTenantExit(tx, actor, id, { recipient, receiptSha256 }, secret)))
      .rejects.toMatchObject({ code: 'export_verification_failed' })
    expect(await run((tx) => verifyTenantExit(tx, actor, id, secret))).toMatchObject({
      phase: 'exported', export: { manifestBound, manifestMatchesParts, contentBound: false, receiptBound: false },
    })
    expect((await pg.query('SELECT 1 FROM fixture_audits WHERE programme_id = $1', [id])).rows).toEqual([])
    await run((tx) => cancelTenantExit(tx, actor, id, { reason: 'End the fixture programme' }))
  })
})
