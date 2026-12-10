import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  contentDigest,
  ORGANIZATION_EXPORT_PURPOSE,
  sealPart,
  type OrganizationExportManifest,
  type StoredPart,
} from '../organization-export'
import {
  encodeProviderTransferPart,
  providerTransferObjectSetDigest,
  providerTransferWitnessKeyDigest,
  providerTransferWitnessMessage,
  verifyProviderTransfer,
  type ProviderTransferAttempt,
  type ProviderTransferReader,
} from '../provider-transfer-verification'

const sha256 = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex')
const keyPair = generateKeyPairSync('ed25519')

function fixture() {
  const organizationId = randomUUID()
  const programmeId = randomUUID()
  const exportKey = randomBytes(32).toString('hex')
  const plaintexts = [Buffer.from('synthetic fixture row\n'), Buffer.from('synthetic fixture attachment')]
  const relation = 'public.fixture'
  const attachment = `attachment:${randomUUID()}`
  const storedParts: StoredPart[] = plaintexts.map((plaintext, index) => {
    const part = { id: randomUUID(), sequence: index + 1, relation: [relation, attachment][index], rows: 1, plaintext }
    const sealed = sealPart(organizationId, programmeId, part, exportKey)
    return {
      id: part.id, sequence: part.sequence, relation: part.relation, row_count: part.rows,
      plaintext_sha256: sealed.sha256, plaintext_bytes: sealed.bytes, nonce: sealed.nonce, tag: sealed.tag,
      ciphertext: sealed.ciphertext,
    }
  })
  const manifest: OrganizationExportManifest = {
    version: ORGANIZATION_EXPORT_PURPOSE, organizationId, programmeId,
    parts: storedParts.map((part) => ({
      sequence: part.sequence, relation: part.relation, rows: part.row_count,
      bytes: part.plaintext_bytes, sha256: part.plaintext_sha256,
    })),
    relations: { exported: [{ relation, key: 'organization_id', rows: 1, withheldColumns: [] }], unreadable: [], failed: [], unattributed: [] },
    attachments: { documents: 1, read: 1, failures: [], bytes: plaintexts[1].length },
    gaps: ['row_visibility_bounded_by_tenant_rls'], organizationComplete: false,
  }
  const manifestText = JSON.stringify(manifest)
  const now = Date.now()
  const attempt: ProviderTransferAttempt = {
    organizationId, programmeId, operationId: randomUUID(), authorizationId: randomUUID(),
    partCount: storedParts.length, manifestSha256: sha256(manifestText), providerPrincipalId: 'fixture-provider',
    destinationId: 'fixture-destination', recipientId: 'fixture-successor', initiatedBy: 'fixture-sender',
    witnessId: 'fixture-recipient-observer', witnessKeySha256: providerTransferWitnessKeyDigest(keyPair.publicKey),
    authorizedAt: now - 1000, expiresAt: now + 60_000,
    requiredRetentionUntil: now + 60_000 * 60,
  }
  const objectVersions = storedParts.map((part, index) => ({
    objectId: part.id, versionId: `v${index + 1}`, etag: `"fixture-${index + 1}"`,
  }))
  const destination = new Map(objectVersions.map((entry, index) => [
    entry.objectId, { ...entry, bytes: encodeProviderTransferPart(storedParts[index]) },
  ]))
  const inspect = vi.fn<ProviderTransferReader['inspectImmutableVersion']>(async ({ objectId }) => {
    const object = destination.get(objectId)
    return object ? {
      versionId: object.versionId, etag: object.etag, bytes: object.bytes.length,
      immutability: 'locked', lockedUntil: attempt.requiredRetentionUntil,
    } : null
  })
  const read = vi.fn<ProviderTransferReader['readImmutableVersion']>(async ({ objectId }, { ifMatch, maxBytes }) => {
    const object = destination.get(objectId)
    return object?.etag === ifMatch && object.bytes.length <= maxBytes ? {
      versionId: object.versionId, etag: object.etag, bytes: Uint8Array.from(object.bytes),
    } : null
  })
  const ports = {
    provider: { destinationId: attempt.destinationId, providerPrincipalId: attempt.providerPrincipalId,
      inspectImmutableVersion: inspect, readImmutableVersion: read },
    witnessKey: { witnessId: attempt.witnessId, publicKey: keyPair.publicKey },
  }
  const objectSetSha256 = providerTransferObjectSetDigest([...destination.values()].map(({ bytes, ...entry }) => ({
    ...entry, bytes: bytes.length, sha256: sha256(bytes),
  })))
  function witnessFor(a = attempt, observedAt = now, key = keyPair.privateKey) {
    return {
      witnessId: a.witnessId, observedAt,
      signature: sign(null, providerTransferWitnessMessage(a, objectSetSha256, observedAt), key).toString('hex'),
    }
  }
  const input = { attempt, manifestText, contentSha256: contentDigest(plaintexts), storedParts, exportKey,
    objectVersions, witness: witnessFor() }
  return { input, ports, inspect, read, destination, objectSetSha256, witnessFor, now }
}

afterEach(() => vi.useRealTimers())

describe('governed exit transfer verification', () => {
  it('requires independently signed receipt and conditionally reads every encrypted version in the manifest order', async () => {
    const { input, ports, inspect, read, destination, objectSetSha256 } = fixture()
    const { organizationId, programmeId, operationId, manifestSha256, destinationId, witnessId } = input.attempt
    await expect(verifyProviderTransfer(input, ports)).resolves.toEqual({
      status: 'verified', organizationId, programmeId, operationId, manifestSha256, objectSetSha256,
      objectCount: 2, witnessId, observedAt: input.witness.observedAt, verifiedAt: expect.any(Number),
    })
    for (const [index, { objectId, versionId, etag }] of input.objectVersions.entries()) {
      const target = { organizationId, programmeId, operationId, manifestSha256, destinationId, objectId, versionId }
      expect(inspect).toHaveBeenNthCalledWith(index + 1, target, expect.any(AbortSignal))
      expect(read).toHaveBeenNthCalledWith(index + 1, target, {
        ifMatch: etag, maxBytes: destination.get(objectId)!.bytes.length, signal: inspect.mock.calls[index][1],
      })
    }
  })

  it('refuses foreign, replayed, fabricated or non-independent witnesses before provider access', async () => {
    const { input, ports, inspect, witnessFor, now } = fixture()
    const { attempt } = input
    const rogueKey = generateKeyPairSync('ed25519')
    const witnesses = [
      { status: 'accepted', receiptSha256: input.contentSha256 },
      witnessFor({ ...attempt, organizationId: randomUUID() }),
      witnessFor({ ...attempt, programmeId: randomUUID() }),
      witnessFor({ ...attempt, operationId: randomUUID() }),
      witnessFor({ ...attempt, authorizationId: randomUUID() }),
      witnessFor({ ...attempt, manifestSha256: 'f'.repeat(64) }),
      witnessFor({ ...attempt, recipientId: 'another-recipient' }),
      witnessFor({ ...attempt, destinationId: 'another-destination' }),
      witnessFor(attempt, attempt.authorizedAt - 1),
      witnessFor(attempt, now, rogueKey.privateKey),
    ]
    for (const witness of witnesses) {
      await expect(verifyProviderTransfer({ ...input, witness }, ports)).resolves.toEqual({
        status: 'unverified', reason: 'witness_invalid',
      })
    }
    await expect(verifyProviderTransfer({ ...input, witness: witnessFor(attempt, now, rogueKey.privateKey) },
      { ...ports, witnessKey: { ...ports.witnessKey, publicKey: rogueKey.publicKey } })).resolves.toEqual({
      status: 'unverified', reason: 'witness_invalid',
    })
    for (const witnessId of [attempt.initiatedBy, attempt.providerPrincipalId]) {
      const dependent = { ...attempt, witnessId }
      await expect(verifyProviderTransfer({ ...input, attempt: dependent, witness: witnessFor(dependent) },
        { ...ports, witnessKey: { ...ports.witnessKey, witnessId } })).resolves.toEqual({
        status: 'unverified', reason: 'transfer_binding_invalid',
      })
    }
    expect(inspect).not.toHaveBeenCalled()
  })

  it('refuses a changed canonical manifest, damaged ciphertext, and mismatched or unpinned object versions', async () => {
    const { input, ports, inspect } = fixture()
    const forged = Buffer.from(input.storedParts[0].ciphertext)
    forged[0] ^= 1
    for (const change of [
      { manifestText: `${input.manifestText}\n` },
      { storedParts: [{ ...input.storedParts[0], ciphertext: forged }, input.storedParts[1]] },
    ]) {
      await expect(verifyProviderTransfer({ ...input, ...change }, ports)).resolves.toEqual({
        status: 'unverified', reason: 'export_binding_invalid',
      })
    }
    await expect(verifyProviderTransfer({ ...input, objectVersions: input.objectVersions.toReversed() }, ports))
      .resolves.toEqual({ status: 'unverified', reason: 'transfer_binding_invalid' })
    await expect(verifyProviderTransfer({ ...input, objectVersions: [
      { ...input.objectVersions[0], versionId: 'replacement' }, input.objectVersions[1],
    ] }, ports)).resolves.toEqual({ status: 'unverified', reason: 'witness_invalid' })
    expect(inspect).not.toHaveBeenCalled()
  })

  it('does not equate a successful read, provider acknowledgement, or unlocked metadata with verified delivery', async () => {
    const { input, ports, inspect, read, destination } = fixture()
    const { objectId, versionId, etag } = input.objectVersions[1]
    const bytes = Buffer.from(destination.get(objectId)!.bytes)
    bytes[bytes.length - 1] ^= 1
    read.mockResolvedValueOnce({ ...input.objectVersions[0], bytes: destination.get(input.objectVersions[0].objectId)!.bytes })
      .mockResolvedValueOnce({ versionId, etag, bytes })
    await expect(verifyProviderTransfer(input, ports)).resolves.toEqual({
      status: 'unverified', reason: 'provider_object_mismatch',
    })
    expect(read).toHaveBeenCalledTimes(2)

    read.mockClear()
    const first = input.objectVersions[0]
    inspect.mockResolvedValueOnce({
      versionId: first.versionId, etag: first.etag, bytes: destination.get(first.objectId)!.bytes.length,
      immutability: 'unlocked', lockedUntil: input.attempt.requiredRetentionUntil,
    })
    await expect(verifyProviderTransfer(input, ports)).resolves.toEqual({
      status: 'unverified', reason: 'provider_object_mismatch',
    })
    expect(read).not.toHaveBeenCalled()

    read.mockResolvedValueOnce({ versionId: first.versionId, etag: first.etag, bytes: new Uint8Array() })
    await expect(verifyProviderTransfer(input, ports)).resolves.toEqual({
      status: 'unverified', reason: 'provider_object_mismatch',
    })
    destination.delete(objectId)
    await expect(verifyProviderTransfer(input, ports)).resolves.toEqual({
      status: 'unverified', reason: 'provider_object_missing',
    })
  })

  it('fails closed if the provider is unavailable or the read deadline expires without a response', async () => {
    vi.useFakeTimers()
    const { input, ports, inspect, read } = fixture()
    inspect.mockRejectedValueOnce(Error('unavailable'))
    await expect(verifyProviderTransfer(input, ports)).resolves.toEqual({
      status: 'unverified', reason: 'provider_read_unavailable',
    })
    inspect.mockImplementationOnce(() => new Promise(() => undefined))
    const verifying = verifyProviderTransfer(input, ports)
    await vi.advanceTimersByTimeAsync(31_000)
    await expect(verifying).resolves.toEqual({ status: 'unverified', reason: 'provider_read_unavailable' })
    expect(inspect.mock.calls[1][1].aborted).toBe(true)
    expect(read).not.toHaveBeenCalled()
  })
})
