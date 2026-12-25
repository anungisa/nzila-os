import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { buildOrganizationExport, contentDigest, EXPORT_MAX_PARTS, ORGANIZATION_EXPORT_PURPOSE, sealPart, type OrganizationExportManifest, type StoredPart } from '../organization-export'
import { readOrganizationManifest, verifyOrganizationExport, verifyOrganizationExportIncrementally } from '../organization-export-verification'

function fixture(count = 3) {
  const organizationId = randomUUID(), programmeId = randomUUID(), secret = 'synthetic-owned-export-key-0123456789012345'
  const bytes = Array.from({ length: count }, (_, index) => Buffer.from(`synthetic row ${index}\n`))
  const stored: StoredPart[] = bytes.map((plaintext, index) => {
    const part = { id: randomUUID(), sequence: index + 1, relation: 'public.synthetic', rows: index === 0 ? count : 0, plaintext }
    const sealed = sealPart(organizationId, programmeId, part, secret)
    return { id: part.id, sequence: part.sequence, relation: part.relation, row_count: part.rows,
      nonce: sealed.nonce, tag: sealed.tag, ciphertext: sealed.ciphertext, plaintext_sha256: sealed.sha256, plaintext_bytes: sealed.bytes }
  })
  const manifest: OrganizationExportManifest = {
    version: ORGANIZATION_EXPORT_PURPOSE, organizationId, programmeId,
    parts: stored.map(part => ({ sequence: part.sequence, relation: part.relation, rows: part.row_count, bytes: part.plaintext_bytes, sha256: part.plaintext_sha256 })),
    relations: { exported: [{ relation: 'public.synthetic', key: 'organization_id', rows: count, withheldColumns: [] }], unreadable: [], failed: [], unattributed: [] },
    attachments: { documents: 0, read: 0, bytes: 0, failures: [] }, gaps: ['row_visibility_bounded_by_tenant_rls'], organizationComplete: false,
  }
  return { stored, manifest, binding: { organizationId, programmeId, partCount: count }, secret, digest: contentDigest(bytes) }
}

it('verifies actual AES-GCM parts in exact order with a single in-flight bounded reader', async () => {
  const f = fixture(32)
  let active = 0
  const load = vi.fn(async sequence => {
    active++; expect(active).toBe(1)
    await Promise.resolve(); active--
    return f.stored[sequence - 1]
  })
  const result = await verifyOrganizationExportIncrementally(f.binding, f.manifest, f.stored.length, load, f.digest, f.secret)
  expect(result).toEqual(verifyOrganizationExport(f.binding, f.manifest, f.stored, f.digest, f.secret))
  expect(result).toMatchObject({ partsVerified: 32, contentBound: true })
  expect(load.mock.calls.map(call => call[0])).toEqual(Array.from({ length: 32 }, (_, index) => index + 1))
})

it.each(['extra', 'missing', 'noninteger', 'excessive', 'invalid-manifest', 'foreign'])(
  'refuses %s inventory before reading any ciphertext', async kind => {
    const f = fixture(), load = vi.fn(async () => f.stored[0])
    const count = kind === 'extra' ? 4 : kind === 'missing' ? 2 : kind === 'noninteger' ? 1.5 : kind === 'excessive' ? EXPORT_MAX_PARTS + 1 : 3
    const manifest = kind === 'invalid-manifest' ? null : f.manifest
    const binding = kind === 'foreign' ? { ...f.binding, organizationId: randomUUID() } : f.binding
    expect(await verifyOrganizationExportIncrementally(binding, manifest, count, load, f.digest, f.secret)).toMatchObject({ contentBound: false, partsVerified: 0 })
    expect(load).not.toHaveBeenCalled()
  },
)

it.each(['sequence', 'digest', 'ciphertext', 'missing', 'key', 'aggregate'])(
  'refuses %s mismatch without a partial aggregate success', async kind => {
    const f = fixture()
    const load = async (sequence: number) => {
      const part = f.stored[sequence - 1]
      if (sequence !== 2) return part
      if (kind === 'missing') return null
      if (kind === 'sequence') return { ...part, sequence: 3 }
      if (kind === 'digest') return { ...part, plaintext_sha256: 'f'.repeat(64) }
      if (kind === 'ciphertext') { const ciphertext = Buffer.from(part.ciphertext); ciphertext[0] ^= 1; return { ...part, ciphertext } }
      return part
    }
    expect(await verifyOrganizationExportIncrementally(f.binding, f.manifest, 3, load,
      kind === 'aggregate' ? 'f'.repeat(64) : f.digest, kind === 'key' ? f.secret + 'wrong' : f.secret))
      .toMatchObject({ contentBound: false })
  },
)

it('propagates a storage interruption and allows a complete deterministic retry', async () => {
  const f = fixture()
  await expect(verifyOrganizationExportIncrementally(f.binding, f.manifest, 3, async sequence => {
    if (sequence === 2) throw new Error('owned read interruption')
    return f.stored[sequence - 1]
  }, f.digest, f.secret)).rejects.toThrow('owned read interruption')
  expect(await verifyOrganizationExportIncrementally(f.binding, f.manifest, 3, async sequence => f.stored[sequence - 1], f.digest, f.secret))
    .toMatchObject({ partsVerified: 3, contentBound: true })
})

it('bounds manifest cardinality even when the declared total byte count is small', () => {
  const f = fixture()
  const manifest = { ...f.manifest, parts: Array.from({ length: EXPORT_MAX_PARTS + 1 }, (_, i) => ({ ...f.manifest.parts[0], sequence: i + 1 })) }
  expect(readOrganizationManifest(manifest, { ...f.binding, partCount: EXPORT_MAX_PARTS + 1 })).toBeNull()
})


it('refuses legacy catalog heuristics before any catalog, protected row or blob read', async () => {
  const execute = vi.fn(async () => { throw new Error('protected source must never be read') })
  const reader = vi.fn(async () => Buffer.from('protected bytes'))
  await expect(buildOrganizationExport({ execute } as never, randomUUID(), randomUUID(), reader))
    .rejects.toMatchObject({ code: 'export_classification_unavailable' })
  expect(execute).not.toHaveBeenCalled(); expect(reader).not.toHaveBeenCalled()
})
