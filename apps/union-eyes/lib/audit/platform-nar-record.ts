import { DECISION_DOMAINS } from '@nzila/decision-core'
import type { auditRecords } from '@nzila/db/schema'
import { canonicalStringify, verifyNarRecord, type NarRecord, type NarStorageRef } from '@nzila/nar'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'

type Ledger = typeof auditRecords.$inferSelect
export type PlatformLedgerRow = Omit<Ledger, 'narV2Envelope' | 'narPreparedDecision'> & Partial<Pick<Ledger, 'narV2Envelope' | 'narPreparedDecision'>>

const text = z.string().min(1)
const proofPayload = z.looseObject({
  id: text, organizationId: text, domain: z.enum(DECISION_DOMAINS), resourceType: text, resourceId: text,
  actor: z.looseObject({ id: text, type: z.enum(['user', 'system', 'api']), role: text.optional(), authorityScope: z.array(text).optional() }),
  input: z.json(),
  policy: z.looseObject({ id: text, version: text, domain: text }),
  outcome: z.looseObject({
    status: z.enum(['approved', 'rejected', 'pending', 'escalated']),
    reasonCode: z.string().optional(), explanationTrace: z.array(z.string()).optional(),
  }),
  createdAt: z.iso.datetime({ offset: true }),
})
const digest = (value: unknown) => createHash('sha256').update(canonicalStringify(value)).digest('hex')
const iso = (value: Date | null): string | undefined =>
  value instanceof Date && Number.isFinite(value.getTime()) ? value.toISOString() : undefined

/** Decode the actual ledger representation; immutable storage fields are signed, not externally attested here. */
export async function authenticatePlatformNarRow(row: PlatformLedgerRow): Promise<{
  mismatches: string[]
  keyStatus?: 'current_key' | 'historical_key' | 'unavailable'
  record?: NarRecord
}> {
  const payload = proofPayload.safeParse(row.payload)
  const createdAt = iso(row.createdAt)
  if (!payload.success || !createdAt) return { mismatches: [payload.success ? 'createdAt' : 'payload'] }
  const { data: d } = payload
  const mismatches: string[] = []
  if (row.decisionRecordId !== d.id || row.organizationId !== d.organizationId ||
      row.resourceType !== d.resourceType || row.resourceId !== d.resourceId ||
      row.actorId !== d.actor.id || row.actorType !== d.actor.type ||
      row.policyId !== d.policy.id || row.policyVersion !== d.policy.version ||
      row.inputHash !== digest(d.input) || row.outcomeHash !== digest(d.outcome)) mismatches.push('payloadBinding')

  const { storageType, storageUri, immutable, retentionUntil } = row
  let storage: NarStorageRef | undefined
  if ([storageType, storageUri, immutable, retentionUntil].some((value) => value !== null)) {
    const retention = iso(retentionUntil)
    if ((storageType === 'azure_blob' || storageType === 'local_sandbox') &&
        typeof storageUri === 'string' && storageUri.length > 0 && typeof immutable === 'boolean' && retention) {
      storage = { type: storageType, uri: storageUri, immutable, retentionUntil: retention }
    } else {
      mismatches.push('storage')
    }
  }
  if (mismatches.length) return { mismatches }
  const record: NarRecord = {
    id: row.id, decisionRecordId: row.decisionRecordId, organizationId: row.organizationId,
    decisionType: row.decisionType, actionType: row.actionType, actorId: row.actorId, actorType: d.actor.type,
    resourceType: row.resourceType, resourceId: row.resourceId, policyId: row.policyId,
    policyVersion: row.policyVersion, inputHash: row.inputHash, outcomeHash: row.outcomeHash, createdAt,
    payload: d, storage,
    seal: {
      algorithm: 'sha256', keyId: row.keyId, hash: row.narHash, signature: row.narSignature,
      previousHash: row.previousHash ?? undefined, signedAt: createdAt,
    },
  }
  if (row.narV2Envelope !== undefined && row.narV2Envelope !== null) {
    const { verifyGovernedPreparedReceipt } = await import('./nar-prepared-runtime')
    const envelope = row.narV2Envelope as { record?: unknown }
    if (!row.narPreparedDecision || row.narPreparedDecision !== row.decisionRecordId ||
        !isDeepStrictEqual(envelope.record, JSON.parse(JSON.stringify(record)))) return { mismatches: ['v2Binding'] }
    try { await verifyGovernedPreparedReceipt(row.narV2Envelope); return { mismatches: [], keyStatus: 'historical_key', record } }
    catch(error) {
      const credential=error as {name?:string;code?:string}|null
      return credential?.name==='NarExactCredentialError'&&credential.code==='NAR_EXACT_CREDENTIAL_UNAVAILABLE'
        ? { mismatches: ['keyId'], keyStatus: 'unavailable' } : { mismatches: ['v2Governance'] }
    }
  }
  const verification = await verifyNarRecord(record)
  if (verification.computedHash !== row.narHash) mismatches.push('hash')
  if (verification.keyStatus === 'unavailable') mismatches.push('keyId')
  else if (!verification.signatureValid) mismatches.push('signature')
  if (!verification.valid && !mismatches.length) mismatches.push('seal')
  return { mismatches, keyStatus: verification.keyStatus, ...(verification.valid && { record }) }
}
