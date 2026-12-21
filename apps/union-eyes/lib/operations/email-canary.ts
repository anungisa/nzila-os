/** A server-configured synthetic canary. Provider acceptance and an independently
 * authenticated controlled inbox observation are separate requirements. */
import { createHash, createHmac, createPublicKey, verify, type KeyObject } from 'node:crypto'
import { z } from 'zod'
import type { ResendSendContext, SendEmailResult } from '@/lib/email-service'

const HOUR = 60 * 60_000
const RECEIPT_SCHEMA = 'ue.email-canary.inbox-receipt.v1' as const
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const hashSchema = z.string().regex(/^[a-f0-9]{64}$/)
const address = z.string().trim().toLowerCase().email().max(320)
const configurationSchema = z.object({
  schema: z.literal('ue.email-canary.configuration.v1'), provider: z.literal('resend'),
  syntheticRecipient: z.literal(true), recipient: address, from: address,
  inboxProviderId: z.string().regex(/^[a-z][a-z0-9_.-]{2,99}$/),
  inboxOrigin: z.string().max(2048), inboxPublicKey: z.string().min(32).max(2048),
}).strict()
const receiptSchema = z.object({
  schema: z.literal(RECEIPT_SCHEMA), provider: z.literal('resend'),
  inboxProviderId: z.string(), configSha256: hashSchema, canaryId: hashSchema,
  sourceSha: z.string().regex(/^[a-f0-9]{40}$/), recipientSha256: hashSchema,
  subjectSha256: hashSchema, textSha256: hashSchema, providerMessageId: z.guid(),
  inboxMessageId: z.string().regex(/^[A-Za-z0-9_.:@-]{1,160}$/),
  receivedAt: z.iso.datetime({ offset: true }), signature: z.string().max(128),
}).strict()
export type EmailCanaryReceipt = z.infer<typeof receiptSchema>
export type EmailCanaryConfiguration = ReturnType<typeof parseEmailCanaryConfiguration>
export type EmailCanaryEnvelope = { from: string; to: string; subject: string; text: string }
export type EmailCanaryPorts = {
  send: (mail: EmailCanaryEnvelope, context: ResendSendContext) => Promise<SendEmailResult>
  read: (canaryId: string) => Promise<unknown | null>
  now?: () => number
}

export function parseEmailCanaryConfiguration(raw: string, token: string, challengeKey: string) {
  const config = configurationSchema.parse(JSON.parse(raw))
  const origin = new URL(config.inboxOrigin)
  if (origin.protocol !== 'https:' || origin.origin !== config.inboxOrigin || origin.username || origin.password
      || !/^ue-canary(?:[+._-][a-z0-9-]+)?@/.test(config.recipient)
      || token.length < 32 || token.length > 8192 || /[\r\n]/.test(token)
      || challengeKey.length < 32 || challengeKey.length > 4096) throw Error('UE_EMAIL_CANARY_CONFIGURATION_INVALID')
  const publicKey = createPublicKey(config.inboxPublicKey)
  if (publicKey.asymmetricKeyType !== 'ed25519') throw Error('UE_EMAIL_CANARY_INBOX_IDENTITY_INVALID')
  const publicKeyDer = publicKey.export({ type: 'spki', format: 'der' })
  const configSha256 = digest(JSON.stringify({ schema: config.schema, provider: config.provider,
    syntheticRecipient: true, recipient: config.recipient, from: config.from,
    inboxProviderId: config.inboxProviderId, inboxOrigin: config.inboxOrigin, inboxPublicKeySha256: digest(publicKeyDer) }))
  return Object.freeze({ ...config, token, challengeKey, publicKey, configSha256 })
}

/** Exact signing bytes for the independently operated controlled inbox. */
export function emailCanaryReceiptPayload(receipt: Omit<EmailCanaryReceipt, 'signature'> | EmailCanaryReceipt) {
  return JSON.stringify({ schema: receipt.schema, provider: receipt.provider, inboxProviderId: receipt.inboxProviderId,
    configSha256: receipt.configSha256, canaryId: receipt.canaryId, sourceSha: receipt.sourceSha,
    recipientSha256: receipt.recipientSha256, subjectSha256: receipt.subjectSha256, textSha256: receipt.textSha256,
    providerMessageId: receipt.providerMessageId, inboxMessageId: receipt.inboxMessageId, receivedAt: receipt.receivedAt })
}

function verifiedInboxReceipt(raw: unknown, expected: {
  config: EmailCanaryConfiguration; canaryId: string; sourceSha: string; mail: EmailCanaryEnvelope
  windowStart: number; now: number; providerMessageId?: string
}) {
  const receipt = receiptSchema.parse(raw), { config } = expected
  const signature = Buffer.from(receipt.signature, 'base64')
  const at = Date.parse(receipt.receivedAt)
  if (receipt.signature !== signature.toString('base64') || signature.length !== 64
      || receipt.inboxProviderId !== config.inboxProviderId || receipt.configSha256 !== config.configSha256
      || receipt.canaryId !== expected.canaryId || receipt.sourceSha !== expected.sourceSha
      || receipt.recipientSha256 !== digest(expected.mail.to) || receipt.subjectSha256 !== digest(expected.mail.subject)
      || receipt.textSha256 !== digest(expected.mail.text)
      || (expected.providerMessageId !== undefined && receipt.providerMessageId !== expected.providerMessageId)
      || at < expected.windowStart || at >= expected.windowStart + HOUR || at > expected.now + 120_000
      || !verify(null, Buffer.from(emailCanaryReceiptPayload(receipt)), config.publicKey as KeyObject, signature)) {
    throw Error('UE_EMAIL_CANARY_INBOX_READBACK_INVALID')
  }
  return receipt
}

/** The inbox port is fixed by server configuration, never by a request body.
 * Every response body is cancelled, including error and oversized responses. */
export function configuredEmailCanaryInbox(config: EmailCanaryConfiguration, fetcher: typeof fetch = fetch) {
  return async (canaryId: string): Promise<unknown | null> => {
    if (!/^[a-f0-9]{64}$/.test(canaryId)) throw Error('UE_EMAIL_CANARY_ID_INVALID')
    const response = await fetcher(config.inboxOrigin + '/v1/ue-email-canaries/' + canaryId, {
      headers: { authorization: 'Bearer ' + config.token }, redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    })
    try {
      if (response.status === 404) return null
      if (!response.ok || Number(response.headers.get('content-length') ?? 0) > 16_384) throw Error('UE_EMAIL_CANARY_INBOX_UNAVAILABLE')
      const reader = response.body?.getReader()
      if (!reader) throw Error('UE_EMAIL_CANARY_INBOX_RESPONSE_INVALID')
      const chunks: Uint8Array[] = []; let bytes = 0
      try {
        for (;;) {
          const next = await reader.read(); if (next.done) break
          bytes += next.value.byteLength
          if (bytes > 16_384) throw Error('UE_EMAIL_CANARY_INBOX_RESPONSE_INVALID')
          chunks.push(next.value)
        }
      } finally { await reader.cancel().catch(() => undefined); reader.releaseLock() }
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
    } finally { await response.body?.cancel().catch(() => undefined) }
  }
}

/** Stable hourly content/key makes concurrent and interrupted submissions the
 * same provider operation. A signed pre-read recovers an earlier lost response. */
export async function runEmailCanary(config: EmailCanaryConfiguration, sourceSha: string, ports: EmailCanaryPorts) {
  const failed = (note: string, accepted = false) => ({ state: 'fail' as const, note,
    verification: 'CONTROLLED_SYNTHETIC_INBOX' as const, providerAccepted: accepted, inboxVerified: false })
  if (!/^[a-f0-9]{40}$/.test(sourceSha)) return failed('Controlled canary requires the exact current source identity')
  const now = ports.now ?? Date.now, started = now()
  if (!Number.isSafeInteger(started) || started < 0) return failed('Controlled canary clock could not be verified')
  const windowStart = Math.floor(started / HOUR) * HOUR
  const canaryId = createHmac('sha256', config.challengeKey)
    .update(JSON.stringify(['UE_CONTROLLED_EMAIL_CANARY_V1', sourceSha, config.configSha256, windowStart])).digest('hex')
  const mail = { from: config.from, to: config.recipient,
    subject: 'Union Eyes controlled synthetic email canary ' + canaryId,
    text: 'Synthetic operational canary only. No member or case data. Canary: ' + canaryId }
  const accepted = (raw: unknown, providerMessageId?: string) => {
    const receipt = verifiedInboxReceipt(raw, { config, canaryId, sourceSha, mail, windowStart, now: now(), providerMessageId })
    return { state: 'ok' as const, note: 'Exact controlled synthetic message independently read back from the adopted inbox',
      verification: 'CONTROLLED_SYNTHETIC_INBOX' as const, providerAccepted: true, inboxVerified: true,
      canaryId, configSha256: config.configSha256, providerMessageIdSha256: digest(receipt.providerMessageId),
      inboxReceiptSha256: digest(emailCanaryReceiptPayload(receipt)), receivedAt: receipt.receivedAt }
  }
  try {
    const previous = await ports.read(canaryId)
    if (previous !== null) return accepted(previous)
    if (now() >= windowStart + HOUR) return failed('Controlled canary window elapsed before submission')
    let result: SendEmailResult
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      result = await Promise.race([
        ports.send(mail, { feature: 'controlled-email-canary', correlationId: canaryId,
          idempotencyKey: 'ue-email-canary/' + canaryId, sensitiveContent: true, disableRetry: true,
          signal: controller.signal, notAfter: windowStart + HOUR }),
        new Promise<SendEmailResult>(resolve => { timer = setTimeout(() => {
          controller.abort(); resolve({ success: false, code: 'OUTCOME_UNKNOWN' })
        }, 8000) }),
      ])
    } catch { result = { success: false, code: 'OUTCOME_UNKNOWN' } }
    finally { if (timer) clearTimeout(timer); controller.abort() }
    const messageId = result.success && z.guid().safeParse(result.messageId).success ? result.messageId : undefined
    const observed = await ports.read(canaryId)
    if (observed !== null) return accepted(observed, messageId)
    return failed(messageId ? 'Provider accepted the canary; controlled inbox receipt remains unverified'
      : 'Canary submission is rejected or uncertain; controlled inbox receipt remains unverified', !!messageId)
  } catch { return failed('Controlled canary inbox identity, exact message or readback could not be verified') }
}

/** No configuration means no I/O. Cron authority invokes only this fixed
 * synthetic purpose; it cannot select another recipient, payload or origin. */
export async function probeControlledEmailCanary(sourceSha: string) {
  const failed = () => ({ state: 'fail' as const, note: 'Controlled synthetic email canary is not configured or could not be verified',
    verification: 'CONTROLLED_SYNTHETIC_INBOX' as const, providerAccepted: false, inboxVerified: false })
  try {
    const raw = process.env.UE_EMAIL_CANARY_CONFIGURATION
    if (!raw) return failed()
    const config = parseEmailCanaryConfiguration(raw, process.env.UE_EMAIL_CANARY_INBOX_TOKEN ?? '', process.env.EVIDENCE_SEAL_KEY ?? '')
    const { getFromEmail, sendResendEmail } = await import('@/lib/email-service')
    if (getFromEmail().trim().toLowerCase() !== config.from) return failed()
    return runEmailCanary(config, sourceSha, { send: sendResendEmail, read: configuredEmailCanaryInbox(config) })
  } catch { return failed() }
}
