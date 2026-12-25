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

const enrolled = vi.hoisted(() => ({ versions: new Map<string, Record<string, unknown>>(), approvals: new Map<string, Record<string, unknown>>() }))
vi.mock('@/lib/authority/store/route-adapter', () => ({ drizzleExecutor: () => ({}) }))
vi.mock('@/lib/operations/control-authority', () => ({ requireOperationalAdministrator: vi.fn(async () => {}) }))
vi.mock('@/lib/authority/store/governance-instruments', async original => ({ ...(await original<typeof import('@/lib/authority/store/governance-instruments')>()),
  readInstrumentHistory: async (_exec: unknown, input: { key: string }) => ({ current: enrolled.versions.get(input.key) ?? null }) }))
vi.mock('@/lib/authority/store/facts', () => ({ loadIssuanceApproval: async (_exec: unknown, _org: string, id: string) => enrolled.approvals.get(id) ?? null }))
import { requireOperationalAdministrator } from '@/lib/operations/control-authority'
import { instrumentContentHash } from '@/lib/authority/store/governance-instruments'
import { readCurrentTransferEnrollment } from '../transfer-enrollment'
import { TRANSFER_ENROLLMENT_PREFIX, transferEnrollmentPolicyProblem } from '../transfer-enrollment-contract'
import { transferIdentityChallengeMessage } from '../provider-transfer-verification'

const sha256 = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex')
const keyPair = generateKeyPairSync('ed25519')

async function fixture() {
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
    authorizedAt: now - 1000, expiresAt: now + 120_000,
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
  const recipientKeys = generateKeyPairSync('ed25519'), destinationKeys = generateKeyPairSync('ed25519')
  const policy = { schema: 'ue.exit-transfer-enrollment.v1', state: 'active', organizationId, programmeId,
    operationId: attempt.operationId, manifestSha256: attempt.manifestSha256, initiatedBy: attempt.initiatedBy,
    providerPrincipalId: attempt.providerPrincipalId,
    recipient: { principalId: attempt.recipientId, enrollmentId: randomUUID(), spkiDerBase64: recipientKeys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') },
    destination: { principalId: attempt.destinationId, enrollmentId: randomUUID(), spkiDerBase64: destinationKeys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') },
    witnessId: attempt.witnessId, witnessKeySha256: attempt.witnessKeySha256,
    validFrom: now - 3000, expiresAt: attempt.expiresAt, minimumRetentionUntil: attempt.requiredRetentionUntil,
    sourceInstrument: 'Controlled independently adopted transfer enrollment fixture' }
  const approvalRequestId = randomUUID(), policyKey = TRANSFER_ENROLLMENT_PREFIX + attempt.operationId
  const version = { id: attempt.authorizationId, version: 1, content: policy, contentSha256: instrumentContentHash(policy),
    approvedAt: new Date(now - 2000).toISOString(), approvalRequestId, authoredBy: attempt.initiatedBy, approvedBy: 'independent-reviewer' }
  enrolled.versions.set(policyKey, version)
  enrolled.approvals.set(approvalRequestId, { status: 'satisfied', subjectType: 'instrument_version', subjectId: version.id, approvingLines: ['independent-reviewer'] })
  const readEnrollment = () => readCurrentTransferEnrollment({} as never, { organizationId, userId: attempt.initiatedBy }, attempt)
  const enrollment = await readEnrollment()
  if (!enrollment) throw Error('Controlled enrollment fixture failed')
  const identityFor = (challengeAttempt = attempt, observedAt = now) => ({
    enrollmentVersionId: enrollment.versionId, observedAt,
    recipientSignature: sign(null, transferIdentityChallengeMessage(challengeAttempt, enrollment, 'recipient', observedAt), recipientKeys.privateKey).toString('hex'),
    destinationSignature: sign(null, transferIdentityChallengeMessage(challengeAttempt, enrollment, 'destination', observedAt), destinationKeys.privateKey).toString('hex'),
  })
  const loadStoredPart = vi.fn(async (sequence: number, { maxBytes }: { maxBytes: number }) => {
    const part = storedParts[sequence - 1]
    return part?.ciphertext.length <= maxBytes ? part : null
  })
  const currentPorts = { ...ports, readCurrentEnrollment: readEnrollment, loadStoredPart }
  const input = { attempt, manifestText, contentSha256: contentDigest(plaintexts), storedPartCount: storedParts.length, exportKey,
    objectVersions, witness: witnessFor(), identityChallenge: identityFor() }
  return { input, ports: currentPorts, storedParts, inspect, read, destination, objectSetSha256, witnessFor, now, identityFor, policyKey, version, approvalRequestId }
}

afterEach(() => vi.useRealTimers())

describe('governed exit transfer verification', () => {
  it('requires independently signed receipt and conditionally reads every encrypted version in the manifest order', async () => {
    const { input, ports, inspect, read, destination, objectSetSha256, version } = await fixture()
    const { organizationId, programmeId, operationId, manifestSha256, destinationId, witnessId } = input.attempt
    await expect(verifyProviderTransfer(input, ports)).resolves.toEqual({
      status: 'verified', organizationId, programmeId, operationId, manifestSha256, objectSetSha256,
      objectCount: 2, witnessId, observedAt: input.witness.observedAt, verifiedAt: expect.any(Number),
      identityEnrollment: { versionId: version.id, contentSha256: version.contentSha256 }, institutionalContentAuthorityVerified: false,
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
    const { input, ports, inspect, witnessFor, now } = await fixture()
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
    const { input, ports, inspect, storedParts } = await fixture()
    const forged = Buffer.from(storedParts[0].ciphertext)
    forged[0] ^= 1
    for (const change of [
      { manifestText: `${input.manifestText}\n` },
      { storedPartCount: input.storedPartCount + 1 },
    ]) {
      await expect(verifyProviderTransfer({ ...input, ...change }, ports)).resolves.toEqual({
        status: 'unverified', reason: 'export_binding_invalid',
      })
    }
    ports.loadStoredPart.mockResolvedValueOnce({ ...storedParts[0], ciphertext: forged })
    await expect(verifyProviderTransfer(input, ports)).resolves.toEqual({ status: 'unverified', reason: 'export_binding_invalid' })
    await expect(verifyProviderTransfer({ ...input, objectVersions: input.objectVersions.toReversed() }, ports))
      .resolves.toEqual({ status: 'unverified', reason: 'transfer_binding_invalid' })
    await expect(verifyProviderTransfer({ ...input, objectVersions: [
      { ...input.objectVersions[0], versionId: 'replacement' }, input.objectVersions[1],
    ] }, ports)).resolves.toEqual({ status: 'unverified', reason: 'witness_invalid' })
    expect(inspect).not.toHaveBeenCalled()
  })

  it('does not equate a successful read, provider acknowledgement, or unlocked metadata with verified delivery', async () => {
    const { input, ports, inspect, read, destination } = await fixture()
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
    const { input, ports, inspect, read } = await fixture()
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


it.each(['missing', 'foreign-operation', 'foreign-recipient', 'changed-signature', 'role-swap', 'unenrolled-reader'])(
  'refuses %s identity challenge before provider reads', async kind => {
    const f = await fixture()
    const challenge = kind === 'missing' ? undefined
      : kind === 'foreign-operation' ? f.identityFor({ ...f.input.attempt, operationId: randomUUID() })
      : kind === 'foreign-recipient' ? f.identityFor({ ...f.input.attempt, recipientId: 'different-recipient' })
      : kind === 'changed-signature' ? { ...f.input.identityChallenge, recipientSignature: 'f'.repeat(128) }
      : kind === 'role-swap' ? { ...f.input.identityChallenge, recipientSignature: f.input.identityChallenge.destinationSignature, destinationSignature: f.input.identityChallenge.recipientSignature }
      : f.input.identityChallenge
    const ports = kind === 'unenrolled-reader' ? { ...f.ports, readCurrentEnrollment: undefined } : f.ports
    expect(await verifyProviderTransfer({ ...f.input, identityChallenge: challenge }, ports)).toEqual({ status: 'unverified', reason: 'recipient_destination_unverified' })
    expect(f.inspect).not.toHaveBeenCalled(); expect(f.read).not.toHaveBeenCalled()
  },
)

it.each(['hash', 'self-approval', 'superseded', 'revoked', 'wrong-approval', 'unknown-key', 'wrong-key-type'])(
  'refuses %s governing enrollment without falling back to an older policy', async kind => {
    const f = await fixture(), version = { ...f.version }
    if (kind === 'hash') version.contentSha256 = 'f'.repeat(64)
    if (kind === 'self-approval') version.approvedBy = version.authoredBy
    if (kind === 'superseded') version.id = randomUUID()
    if (kind === 'wrong-approval') enrolled.approvals.set(f.approvalRequestId, { status: 'satisfied', subjectType: 'instrument_version', subjectId: randomUUID(), approvingLines: ['independent-reviewer'] })
    if (kind === 'revoked') { version.content = { ...version.content, state: 'revoked' }; version.contentSha256 = instrumentContentHash(version.content) }
    if (kind === 'unknown-key') { version.content = { ...version.content, recipient: { ...version.content.recipient, spkiDerBase64: Buffer.from('not a public key'.repeat(5)).toString('base64') } }; version.contentSha256 = instrumentContentHash(version.content) }
    if (kind === 'wrong-key-type') { version.content = { ...version.content, recipient: { ...version.content.recipient, spkiDerBase64: generateKeyPairSync('x25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64') } }; version.contentSha256 = instrumentContentHash(version.content) }
    enrolled.versions.set(f.policyKey, version)
    expect(await verifyProviderTransfer(f.input, f.ports)).toEqual({ status: 'unverified', reason: 'recipient_destination_unverified' })
    expect(f.inspect).not.toHaveBeenCalled()
  },
)

it('requires fresh identity challenges inside the still-valid attempt and governing enrollment windows', async () => {
  const f = await fixture()
  vi.useFakeTimers(); vi.setSystemTime(f.now + 60_001)
  expect(await verifyProviderTransfer(f.input, f.ports)).toEqual({ status: 'unverified', reason: 'recipient_destination_unverified' })
  expect(f.inspect).not.toHaveBeenCalled()
})

it('revalidates governing enrollment after provider reads and refuses a concurrently revoked enrollment', async () => {
  const f = await fixture()
  const original = f.ports.readCurrentEnrollment
  let calls = 0
  const ports = { ...f.ports, readCurrentEnrollment: async () => ++calls >= 4 ? null : original() }
  expect(await verifyProviderTransfer(f.input, ports)).toEqual({ status: 'unverified', reason: 'recipient_destination_unverified' })
  expect(f.inspect).toHaveBeenCalledTimes(2); expect(f.read).toHaveBeenCalledTimes(2)
})


it('requires the current scoped administrator reader and refuses cross-organization enrollment', async () => {
  const f = await fixture()
  vi.mocked(requireOperationalAdministrator).mockRejectedValueOnce(Error('controlled administrator refusal'))
  expect(await verifyProviderTransfer(f.input, f.ports)).toEqual({ status: 'unverified', reason: 'recipient_destination_unverified' })
  expect(await verifyProviderTransfer(f.input, { ...f.ports, readCurrentEnrollment: () => readCurrentTransferEnrollment({} as never,
    { organizationId: randomUUID(), userId: f.input.attempt.initiatedBy }, f.input.attempt) })).toEqual({ status: 'unverified', reason: 'recipient_destination_unverified' })
  expect(f.inspect).not.toHaveBeenCalled()
})

it('reserves exact operation-bound policy keys and rejects malformed or substituted enrollment content', async () => {
  const f = await fixture()
  expect(transferEnrollmentPolicyProblem(f.policyKey, f.version.content)).toBeNull()
  expect(transferEnrollmentPolicyProblem(TRANSFER_ENROLLMENT_PREFIX + randomUUID(), f.version.content)).toBe('TRANSFER_ENROLLMENT_POLICY_INVALID')
  expect(transferEnrollmentPolicyProblem(f.policyKey, { ...f.version.content, exportAuthorized: true })).toBe('TRANSFER_ENROLLMENT_POLICY_INVALID')
  expect(transferEnrollmentPolicyProblem('ordinary-unrelated-policy', {})).toBeNull()
})


it('independently binds the adopted policy tuple even when both key holders sign a different recipient challenge', async () => {
  const f = await fixture()
  const attempt = { ...f.input.attempt, recipientId: 'unenrolled-recipient' }
  const input = { ...f.input, attempt, identityChallenge: f.identityFor(attempt), witness: f.witnessFor(attempt) }
  expect(await verifyProviderTransfer(input, f.ports)).toEqual({ status: 'unverified', reason: 'recipient_destination_unverified' })
  expect(f.inspect).not.toHaveBeenCalled(); expect(f.read).not.toHaveBeenCalled()
})

it('loads one exactly bounded immutable source part at a time before any provider read', async () => {
  const f = await fixture()
  let inFlight = 0, peak = 0
  f.ports.loadStoredPart.mockImplementation(async (sequence, { maxBytes }) => {
    ++inFlight
    peak = Math.max(peak, inFlight)
    expect(f.inspect).not.toHaveBeenCalled()
    expect(maxBytes).toBe(f.storedParts[sequence - 1].plaintext_bytes)
    await Promise.resolve()
    --inFlight
    return f.storedParts[sequence - 1]
  })
  expect(await verifyProviderTransfer(f.input, f.ports)).toMatchObject({ status: 'verified', objectCount: 2 })
  expect(peak).toBe(1)
  expect(f.ports.loadStoredPart.mock.calls.map(([sequence]) => sequence)).toEqual([1, 2])
})

it.each(['missing', 'oversized', 'foreign-sequence', 'unavailable'] as const)(
  'refuses %s bounded source storage before provider access and permits a clean retry', async kind => {
    const f = await fixture(), first = f.storedParts[0]
    if (kind === 'unavailable') f.ports.loadStoredPart.mockRejectedValueOnce(Error('controlled storage outage'))
    else f.ports.loadStoredPart.mockResolvedValueOnce(kind === 'missing' ? null
      : kind === 'oversized' ? { ...first, ciphertext: Buffer.concat([first.ciphertext, Buffer.from([0])]) }
      : { ...first, sequence: 2 })
    expect(await verifyProviderTransfer(f.input, f.ports)).toEqual({ status: 'unverified', reason: 'export_binding_invalid' })
    expect(f.inspect).not.toHaveBeenCalled()
    expect(f.read).not.toHaveBeenCalled()
    expect(await verifyProviderTransfer(f.input, f.ports)).toMatchObject({ status: 'verified' })
  },
)
