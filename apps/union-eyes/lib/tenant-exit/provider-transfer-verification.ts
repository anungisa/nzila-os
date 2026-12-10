import { createHash, verify, type KeyObject } from 'node:crypto'
import { z } from 'zod'
import { PART_MAX_BYTES, type StoredPart } from './organization-export'
import { readOrganizationManifest, verifyOrganizationExport } from './organization-export-verification'

const MAX_OBJECTS = 1024
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024
const READBACK_DEADLINE_MS = 30_000
const PURPOSE = 'ue_tenant_exit_provider_transfer_witness_v1'
const sha256 = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex')
const digest = z.string().regex(/^[0-9a-f]{64}$/)
const principal = z.string().min(1).max(200).regex(/^[A-Za-z0-9._:@-]+$/)
const instant = z.int().positive().max(8_640_000_000_000_000)
const etag = z.string().max(256).regex(/^"[\x21\x23-\x7e]+"$/)
const attemptSchema = z.strictObject({
  organizationId: z.uuid(),
  programmeId: z.uuid(),
  operationId: z.uuid(),
  authorizationId: z.uuid(),
  manifestSha256: digest,
  partCount: z.int().min(1).max(MAX_OBJECTS),
  providerPrincipalId: principal,
  destinationId: principal,
  recipientId: principal,
  initiatedBy: principal,
  witnessId: principal,
  witnessKeySha256: digest,
  authorizedAt: instant,
  expiresAt: instant,
  requiredRetentionUntil: instant,
})
const locatorSchema = z.strictObject({
  objectId: z.uuid(),
  versionId: z.string().max(256).regex(/^[A-Za-z0-9._:+-]+$/),
  etag,
})
const witnessSchema = z.strictObject({
  witnessId: principal,
  observedAt: instant,
  signature: z.string().regex(/^[0-9a-f]{128}$/),
})

/** Load this identity and window from the governed transfer attempt, never from a proof or HTTP body. */
export type ProviderTransferAttempt = Readonly<z.infer<typeof attemptSchema>>
type ObjectLocator = Readonly<z.infer<typeof locatorSchema>>
type ReadTarget = Readonly<Pick<ProviderTransferAttempt,
  'organizationId' | 'programmeId' | 'operationId' | 'manifestSha256' | 'destinationId'> & {
  objectId: string
  versionId: string
}>

/** Server-owned, destination-scoped adapter. Resolve IDs inside its configured account; never accept URLs or latest-version aliases. */
export interface ProviderTransferReader {
  providerPrincipalId: string
  destinationId: string
  inspectImmutableVersion(target: ReadTarget, signal: AbortSignal): Promise<{
    versionId: string
    etag: string
    bytes: number
    immutability: 'locked' | 'unlocked' | 'unknown'
    lockedUntil: number | null
  } | null>
  /** Condition on this exact version/ETag; stop the read at maxBytes and honor signal. No HEAD/ack fallback. */
  readImmutableVersion(target: ReadTarget, options: Readonly<{
    ifMatch: string
    maxBytes: number
    signal: AbortSignal
  }>): Promise<{ versionId: string; etag: string; bytes: Uint8Array } | null>
}

type ObjectCommitment = ObjectLocator & { readonly sha256: string; readonly bytes: number }

/** V1 transfer wire image: envelope version, GCM nonce, GCM tag, ciphertext. Never packs plaintext or a key. */
export function encodeProviderTransferPart(part: StoredPart) {
  if (!/^[0-9a-f]{24}$/.test(part.nonce) || !/^[0-9a-f]{32}$/.test(part.tag) ||
      !(part.ciphertext instanceof Uint8Array) || part.ciphertext.length < 1 ||
      part.ciphertext.length > PART_MAX_BYTES || part.ciphertext.length !== part.plaintext_bytes) {
    throw new TypeError('Invalid provider transfer envelope')
  }
  return Buffer.concat([
    Buffer.from([1]),
    Buffer.from(part.nonce, 'hex'),
    Buffer.from(part.tag, 'hex'),
    part.ciphertext,
  ])
}

export function providerTransferObjectSetDigest(objects: readonly ObjectCommitment[]) {
  return sha256(JSON.stringify(objects.map(({ objectId, versionId, etag: tag, sha256: hash, bytes }) =>
    [objectId, versionId, tag, hash, bytes])))
}

export function providerTransferWitnessKeyDigest(key: KeyObject) {
  if (key.type !== 'public' || key.asymmetricKeyType !== 'ed25519') throw new TypeError('Ed25519 public key required')
  return sha256(key.export({ type: 'spki', format: 'der' }))
}

/** The independent recipient-side witness signs this only after observing receipt of the entire object set. */
export function providerTransferWitnessMessage(attempt: ProviderTransferAttempt, objectSetSha256: string, observedAt: number) {
  return Buffer.from(JSON.stringify([
    PURPOSE, attempt.organizationId, attempt.programmeId, attempt.operationId, attempt.authorizationId,
    attempt.manifestSha256, attempt.partCount, objectSetSha256,
    attempt.providerPrincipalId, attempt.destinationId, attempt.recipientId, attempt.initiatedBy,
    attempt.witnessId, attempt.witnessKeySha256,
    attempt.authorizedAt, attempt.expiresAt, attempt.requiredRetentionUntil, observedAt,
  ]))
}

type Refusal =
  | 'transfer_binding_invalid' | 'export_binding_invalid' | 'witness_invalid'
  | 'provider_object_missing' | 'provider_object_mismatch' | 'provider_read_unavailable'
type Verification =
  | { status: 'unverified'; reason: Refusal }
  | { status: 'verified'; organizationId: string; programmeId: string; operationId: string;
      manifestSha256: string; objectSetSha256: string;
      objectCount: number; witnessId: string; observedAt: number; verifiedAt: number }

const refuse = (reason: Refusal): Verification => ({ status: 'unverified', reason })

interface VerificationInput {
  attempt: ProviderTransferAttempt
  /** The exact PostgreSQL manifest::text whose digest was retained with the export. */
  manifestText: string
  contentSha256: string
  storedParts: StoredPart[]
  exportKey: string
  /** Version pins recorded for this attempt. The pins themselves are not evidence. */
  objectVersions: unknown
  witness: unknown
}

interface VerificationPorts {
  provider: ProviderTransferReader
  /** Independently enrolled public key; receipt and provider cannot supply or substitute it. */
  witnessKey: Readonly<{ witnessId: string; publicKey: KeyObject }>
}

/**
 * Corroborates transfer of this export, not institution-wide coverage or permission to change phase.
 * The caller must separately enforce current authorization and persist evidence/audit under an operation fence.
 */
export async function verifyProviderTransfer(input: VerificationInput, ports: VerificationPorts): Promise<Verification> {
  const started = Date.now()
  const parsedAttempt = attemptSchema.safeParse(input.attempt)
  if (!parsedAttempt.success) return refuse('transfer_binding_invalid')
  const attempt = parsedAttempt.data
  if (attempt.authorizedAt > started || attempt.expiresAt <= started ||
      attempt.requiredRetentionUntil < attempt.expiresAt ||
      attempt.witnessId === attempt.initiatedBy || attempt.witnessId === attempt.providerPrincipalId ||
      ports.provider.providerPrincipalId !== attempt.providerPrincipalId || ports.provider.destinationId !== attempt.destinationId) {
    return refuse('transfer_binding_invalid')
  }

  const { manifestText, contentSha256, storedParts, exportKey } = input
  if (typeof manifestText !== 'string' || Buffer.byteLength(manifestText) > MAX_MANIFEST_BYTES ||
      sha256(manifestText) !== attempt.manifestSha256 || !digest.safeParse(contentSha256).success ||
      !Array.isArray(storedParts) || storedParts.length !== attempt.partCount ||
      typeof exportKey !== 'string' || exportKey.length < 32) return refuse('export_binding_invalid')
  const binding = { organizationId: attempt.organizationId, programmeId: attempt.programmeId, partCount: attempt.partCount }
  if (!Array.isArray(input.objectVersions) || input.objectVersions.length !== attempt.partCount)
    return refuse('transfer_binding_invalid')
  const versions: unknown[] = input.objectVersions
  const objects: ObjectCommitment[] = []
  const ids = new Set<string>()
  try {
    const manifest = readOrganizationManifest(JSON.parse(manifestText), binding)
    if (!manifest) return refuse('export_binding_invalid')
    for (const [index, part] of storedParts.entries()) {
      const locator = locatorSchema.safeParse(versions[index])
      if (!locator.success || locator.data.objectId !== part.id || ids.has(part.id))
        return refuse('transfer_binding_invalid')
      ids.add(part.id)
      if (part.ciphertext?.length !== manifest.parts[index].bytes) return refuse('export_binding_invalid')
      const envelope = encodeProviderTransferPart(part)
      objects.push({ ...locator.data, sha256: sha256(envelope), bytes: envelope.length })
    }
    if (!verifyOrganizationExport(binding, manifest, storedParts, contentSha256, exportKey).contentBound)
      return refuse('export_binding_invalid')
  } catch {
    return refuse('export_binding_invalid')
  }
  const objectSetSha256 = providerTransferObjectSetDigest(objects)
  const witness = witnessSchema.safeParse(input.witness)
  const { witnessKey } = ports
  if (!witness.success || witness.data.witnessId !== attempt.witnessId || witnessKey.witnessId !== attempt.witnessId ||
      witness.data.observedAt < attempt.authorizedAt || witness.data.observedAt > started) {
    return refuse('witness_invalid')
  }
  const { observedAt, signature } = witness.data
  try {
    if (providerTransferWitnessKeyDigest(witnessKey.publicKey) !== attempt.witnessKeySha256) return refuse('witness_invalid')
    if (!verify(null, providerTransferWitnessMessage(attempt, objectSetSha256, observedAt),
      witnessKey.publicKey, Buffer.from(signature, 'hex'))) return refuse('witness_invalid')
  } catch {
    return refuse('witness_invalid')
  }

  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const deadline = Math.min(READBACK_DEADLINE_MS, attempt.expiresAt - Date.now())
    if (deadline <= 0) return refuse('provider_read_unavailable')
    const timeout = new Promise<Verification>((resolve) => {
      timer = setTimeout(() => {
        controller.abort()
        resolve(refuse('provider_read_unavailable'))
      }, deadline)
    })
    return await Promise.race([timeout, readBack()])
  } catch {
    return refuse('provider_read_unavailable')
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }

  async function readBack(): Promise<Verification> {
    const { signal } = controller
    for (const entry of objects) {
      const target = Object.freeze({
        organizationId: attempt.organizationId, programmeId: attempt.programmeId, operationId: attempt.operationId,
        manifestSha256: attempt.manifestSha256, destinationId: attempt.destinationId,
        objectId: entry.objectId, versionId: entry.versionId,
      })
      signal.throwIfAborted()
      const metadata = await ports.provider.inspectImmutableVersion(target, signal)
      signal.throwIfAborted()
      if (metadata === null) return refuse('provider_object_missing')
      const lockedUntil = instant.safeParse(metadata.lockedUntil)
      if (metadata.versionId !== entry.versionId || metadata.etag !== entry.etag || metadata.bytes !== entry.bytes ||
          metadata.immutability !== 'locked' || !lockedUntil.success || lockedUntil.data < attempt.requiredRetentionUntil)
        return refuse('provider_object_mismatch')
      const object = await ports.provider.readImmutableVersion(target, { ifMatch: entry.etag, maxBytes: entry.bytes, signal })
      signal.throwIfAborted()
      if (object === null) return refuse('provider_object_missing')
      if (object.versionId !== entry.versionId || object.etag !== entry.etag || !(object.bytes instanceof Uint8Array) ||
          object.bytes.byteLength !== entry.bytes || sha256(object.bytes) !== entry.sha256)
        return refuse('provider_object_mismatch')
    }
    const verifiedAt = Date.now()
    if (verifiedAt >= attempt.expiresAt) return refuse('provider_read_unavailable')
    return {
      status: 'verified', organizationId: attempt.organizationId, programmeId: attempt.programmeId,
      operationId: attempt.operationId, manifestSha256: attempt.manifestSha256, objectSetSha256,
      objectCount: objects.length, witnessId: attempt.witnessId, observedAt, verifiedAt,
    }
  }
}
