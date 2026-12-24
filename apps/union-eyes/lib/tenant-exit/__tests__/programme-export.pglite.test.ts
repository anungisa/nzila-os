/** Component proof with the real guards and envelope; the approval fixture is not a canonical kernel/session proof. */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { contentDigest, sealPart, ORGANIZATION_EXPORT_PURPOSE, type OrganizationExportManifest } from '../organization-export'
import { cancelTenantExit, deliverTenantExit, exportTenantExit, readTenantExit, readTenantExitPart, tenantExitRevocationBlockers, verifyTenantExit } from '../programme'

const { failAudit } = vi.hoisted(() => ({ failAudit: { value: false } }))
vi.mock('@/lib/authority/store/mutations', () => ({ openApprovalRequest: vi.fn() }))
vi.mock('@/lib/authority/store/route-adapter', () => ({ drizzleExecutor: vi.fn() }))
vi.mock('../closure-plan', () => ({ readTenantExitClosurePlan: vi.fn(async () => ({ state: 'adoption_required',
  terminationAuthorized: false, residualReconciliationVerified: false, disposalAuthorized: false, globalAccountTermination: false })) }))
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
  it('refuses authorized programme capture before any blob read and rolls back without export parts', async () => {
    const id = await authorizedProgramme(), reader = vi.fn(readAttachment)
    await expect(run(tx => exportTenantExit(tx, actor, id, { secret, readAttachment: reader })))
      .rejects.toMatchObject({ code: 'export_classification_unavailable' })
    expect(reader).not.toHaveBeenCalled()
    expect((await pg.query('SELECT 1 FROM ue_tenant_exit_export_parts WHERE programme_id=$1', [id])).rows).toEqual([])
    expect(await run(tx => readTenantExit(tx, actor, id))).toMatchObject({ phase: 'authorized' })
    failAudit.value = true
    try { await expect(run(tx => cancelTenantExit(tx, actor, id, { reason: 'Cancel unavailable capture' }))).rejects.toThrow('Mandatory audit unavailable') }
    finally { failAudit.value = false }
    expect(await run(tx => readTenantExit(tx, actor, id))).toMatchObject({ phase: 'authorized' })
    await run(tx => cancelTenantExit(tx, actor, id, { reason: 'Cancel unavailable capture' }))
  })

  it('reads the blockers from the events stored for this programme alone', async () => {
    const id = await authorizedProgramme()
    const record = (programme: string, event: string) => run((tx) => tx.execute(sql`INSERT INTO public.ue_tenant_exit_lifecycle_events
      VALUES (${actor.organizationId}::uuid, ${programme}::uuid, ${event})`))
    const blockers = async () => (await run((tx) => verifyTenantExit(tx, actor, id, secret))).revocationBlockers
    const all = ['export_classification_unavailable', 'complete_organization_export_unverified', 'organization_access_coverage_unverified', 'governed_obligations_unverified']
    // Without the lifecycle storage nothing is proven.
    expect(await blockers()).toEqual(all)
    await pg.exec('CREATE TABLE ue_tenant_exit_lifecycle_events (organization_id uuid, programme_id uuid, event_type text)')
    await record(randomUUID(), 'termination_verified')
    expect(await blockers()).toEqual(all)
    await record(id, 'termination_started')
    expect(await blockers()).toEqual(all)
    await record(id, 'termination_verified')
    expect(await blockers()).toEqual(all.filter((blocker) => blocker !== 'organization_access_coverage_unverified'))
    await run((tx) => cancelTenantExit(tx, actor, id, { reason: 'End the fixture programme' }))
  })

  it.each([
    ['export_classification_unavailable', 'capture_checkpoint'],
    ['complete_organization_export_unverified', 'transfer_verified'],
    ['organization_access_coverage_unverified', 'termination_verified'],
    ['governed_obligations_unverified', 'closure_verified'],
  ])('clears %s only on a %s event', (blocker, event) => {
    const every = ['capture_checkpoint', 'transfer_prepared', 'transfer_verified', 'transfer_refused', 'termination_started', 'termination_verified', 'custody_accepted', 'closure_verified']
    const blockers = (events: string[], extra = {}) => tenantExitRevocationBlockers({ events: new Set(events), exported: true, contentBound: true, ...extra })
    expect(blockers(every)).toEqual([])
    expect(blockers(every.filter((name) => name !== event))).toEqual([blocker])
    expect(blockers([event])).not.toContain(blocker)
  })

  it('keeps the export blockers when the export is not sealed or its parts no longer match', () => {
    const events = new Set(['capture_checkpoint', 'transfer_verified', 'termination_verified', 'closure_verified'])
    expect(tenantExitRevocationBlockers({ events, exported: true, contentBound: false })).toEqual(['complete_organization_export_unverified'])
    expect(tenantExitRevocationBlockers({ events, exported: false, contentBound: false }))
      .toEqual(['export_classification_unavailable', 'complete_organization_export_unverified'])
  })

  it.each([
    { mismatch: 'descriptor', manifestBound: true, manifestMatchesParts: false },
    { mismatch: 'ciphertext', manifestBound: true, manifestMatchesParts: true },
    { mismatch: 'aggregate digest', manifestBound: true, manifestMatchesParts: true },
    { mismatch: 'coverage claim', manifestBound: false, manifestMatchesParts: false },
  ])('refuses a stored receipt with an invalid $mismatch', async ({ mismatch, manifestBound, manifestMatchesParts }) => {
    const id = await authorizedProgramme()
    const { receiptSha256 } = await run(async (tx) => {
      // Synthetic retained legacy evidence, not an admitted product capture.
      const parts = [{ id: randomUUID(), sequence: 1, relation: 'public.synthetic', rows: 1, plaintext: Buffer.from('synthetic historical evidence') }]
      const manifest: OrganizationExportManifest = { version: ORGANIZATION_EXPORT_PURPOSE, organizationId: actor.organizationId, programmeId: id,
        parts: parts.map(p => ({ sequence: p.sequence, relation: p.relation, rows: p.rows, bytes: p.plaintext.length, sha256: contentDigest([p.plaintext]) })),
        relations: { exported: [{ relation: 'public.synthetic', key: 'organization_id', rows: 1, withheldColumns: [] }], unreadable: [], failed: [], unattributed: [] },
        attachments: { documents: 0, read: 0, bytes: 0, failures: [] }, gaps: ['row_visibility_bounded_by_tenant_rls'], organizationComplete: false }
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
        .rejects.toMatchObject({ code: 'export_classification_unavailable' })
    await expect(run((tx) => deliverTenantExit(tx, actor, id, { recipient, receiptSha256 }, secret)))
      .rejects.toMatchObject({ code: 'export_classification_unavailable' })
    expect(await run((tx) => verifyTenantExit(tx, actor, id, secret))).toMatchObject({
      phase: 'exported', export: { manifestBound, manifestMatchesParts, contentBound: false, receiptBound: false },
    })
    expect((await pg.query('SELECT 1 FROM fixture_audits WHERE programme_id = $1', [id])).rows).toEqual([])
    await run((tx) => cancelTenantExit(tx, actor, id, { reason: 'End the fixture programme' }))
  })
})
