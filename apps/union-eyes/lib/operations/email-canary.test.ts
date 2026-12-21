/** Synthetic signature/transport units only: no actual email/provider acceptance. */
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { configuredEmailCanaryInbox, emailCanaryReceiptPayload, parseEmailCanaryConfiguration,
  probeControlledEmailCanary, runEmailCanary, type EmailCanaryEnvelope, type EmailCanaryReceipt } from './email-canary'
import type { ResendSendContext } from '@/lib/email-service'

const keys = generateKeyPairSync('ed25519'), otherKeys = generateKeyPairSync('ed25519')
const sha = (value: string) => createHash('sha256').update(value).digest('hex')
const token = 'synthetic-inbox-token-with-no-external-authority', key = 'synthetic-challenge-key-with-no-external-authority'
const sourceSha = 'a'.repeat(40), at = Date.parse('2026-12-21T15:10:00.000Z')
const input = { schema: 'ue.email-canary.configuration.v1', provider: 'resend', syntheticRecipient: true,
  recipient: 'ue-canary@synthetic.example', from: 'sender@synthetic.example', inboxProviderId: 'synthetic.inbox',
  inboxOrigin: 'https://inbox.synthetic.example', inboxPublicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString() }
const config = () => parseEmailCanaryConfiguration(JSON.stringify(input), token, key)
const signed = (value: Omit<EmailCanaryReceipt, 'signature'>, foreign = false) => ({ ...value,
  signature: sign(null, Buffer.from(emailCanaryReceiptPayload(value)), foreign ? otherKeys.privateKey : keys.privateKey).toString('base64') })
function ports(options: { receipt?: (value: EmailCanaryReceipt) => unknown; accepted?: boolean; missing?: boolean; lostAck?: boolean } = {}) {
  const messageId = randomUUID(), saved = new Map<string, EmailCanaryReceipt>(); let current = ''
  const read = vi.fn(async (id: string): Promise<unknown | null> => {
    current = id; const value = saved.get(id)
    return value && !options.missing ? options.receipt ? options.receipt(value) : value : null
  })
  const send = vi.fn(async (mail: EmailCanaryEnvelope, _context: ResendSendContext) => {
    saved.set(current, signed({ schema: 'ue.email-canary.inbox-receipt.v1', provider: 'resend',
      inboxProviderId: input.inboxProviderId, configSha256: config().configSha256, canaryId: current, sourceSha,
      recipientSha256: sha(mail.to), subjectSha256: sha(mail.subject), textSha256: sha(mail.text),
      providerMessageId: messageId, inboxMessageId: 'synthetic-object', receivedAt: new Date(at).toISOString() }))
    if (options.lostAck) throw Error('synthetic lost acknowledgement')
    return options.accepted === false ? { success: false, statusCode: 503 } : { success: true, messageId }
  })
  return { send, read, now: () => at }
}
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.useRealTimers() })
describe('controlled canary exact independently signed inbox observation', () => {
  it('returns healthy only after exact signed readback, without address/content/credential/raw provider id', async () => {
    const p = ports(), report = await runEmailCanary(config(), sourceSha, p)
    expect(report).toMatchObject({ state: 'ok', providerAccepted: true, inboxVerified: true })
    expect(p.send).toHaveBeenCalledTimes(1)
    const [mail, context] = p.send.mock.calls[0]
    expect(context).toMatchObject({ disableRetry: true, sensitiveContent: true,
      idempotencyKey: 'ue-email-canary/' + context.correlationId, notAfter: Date.parse('2026-12-21T16:00:00Z') })
    expect(context.signal).toBeInstanceOf(AbortSignal)
    for (const value of [token, key, input.recipient, input.from, mail.text]) expect(JSON.stringify(report)).not.toContain(value)
  })
  it('does not treat accepted or rejected submission as actual inbox receipt', async () => {
    expect(await runEmailCanary(config(), sourceSha, ports({ missing: true }))).toMatchObject({ state: 'fail', providerAccepted: true, inboxVerified: false })
    expect(await runEmailCanary(config(), sourceSha, ports({ missing: true, accepted: false }))).toMatchObject({ state: 'fail', providerAccepted: false, inboxVerified: false })
  })
  it('recovers lost acknowledgement through actual readback and sends nothing on subsequent pre-read', async () => {
    const p = ports({ lostAck: true })
    expect(await runEmailCanary(config(), sourceSha, p)).toMatchObject({ state: 'ok' })
    expect(await runEmailCanary(config(), sourceSha, p)).toMatchObject({ state: 'ok' })
    expect(p.send).toHaveBeenCalledTimes(1)
  })
  it('uses identical payload and idempotency key for concurrent same-window invocations', async () => {
    const p = ports(), reports = await Promise.all([runEmailCanary(config(), sourceSha, p), runEmailCanary(config(), sourceSha, p)])
    expect(reports.every(value => value.state === 'ok')).toBe(true)
    expect(p.send).toHaveBeenCalledTimes(2)
    expect(p.send.mock.calls[0][0]).toEqual(p.send.mock.calls[1][0])
    expect(p.send.mock.calls[0][1].idempotencyKey).toBe(p.send.mock.calls[1][1].idempotencyKey)
  })
  it.each(['canaryId', 'sourceSha', 'recipientSha256', 'subjectSha256', 'textSha256', 'configSha256', 'inboxProviderId', 'providerMessageId'] as const)
    ('rejects independently signed but wrong %s', async field => {
      const p = ports({ receipt: value => signed({ ...value, [field]: field === 'providerMessageId' ? randomUUID() : field === 'sourceSha' ? 'b'.repeat(40) : 'b'.repeat(64) }) })
      expect(await runEmailCanary(config(), sourceSha, p)).toMatchObject({ state: 'fail', inboxVerified: false })
    })
  it.each(['old-window', 'future', 'foreign-key', 'unsigned-provider-state', 'extra-field', 'noncanonical-signature'])
    ('rejects %s rather than trusting a delivery label', async mode => {
      const p = ports({ receipt: value => {
        if (mode === 'unsigned-provider-state') return { status: 'delivered', id: value.providerMessageId }
        if (mode === 'extra-field') return { ...value, recipient: input.recipient }
        if (mode === 'noncanonical-signature') return { ...value, signature: value.signature + '\n' }
        return signed({ ...value, receivedAt: mode === 'old-window' ? '2026-12-21T14:59:00Z' : mode === 'future' ? '2026-12-21T15:13:00Z' : value.receivedAt }, mode === 'foreign-key')
      } })
      expect(await runEmailCanary(config(), sourceSha, p)).toMatchObject({ state: 'fail', inboxVerified: false })
    })
  it('fails before send on invalid pre-read and keeps provider errors credential-free', async () => {
    const send = vi.fn(), read = vi.fn(async (): Promise<unknown> => ({ status: 'delivered' }))
    expect(await runEmailCanary(config(), sourceSha, { send, read, now: () => at })).toMatchObject({ state: 'fail' })
    expect(send).not.toHaveBeenCalled()
    read.mockRejectedValueOnce(Error(token + input.recipient))
    expect(JSON.stringify(await runEmailCanary(config(), sourceSha, { send, read, now: () => at }))).not.toContain(token)
    expect(send).not.toHaveBeenCalled()
  })
  it('does not activate I/O for absent configuration or invalid source', async () => {
    vi.stubEnv('UE_EMAIL_CANARY_CONFIGURATION', '')
    const fetcher = vi.spyOn(globalThis, 'fetch')
    expect(await probeControlledEmailCanary(sourceSha)).toMatchObject({ state: 'fail' })
    expect(fetcher).not.toHaveBeenCalled()
    const p = ports(); expect(await runEmailCanary(config(), 'unknown', p)).toMatchObject({ state: 'fail' })
    expect(p.send).not.toHaveBeenCalled(); expect(p.read).not.toHaveBeenCalled()
  })
  it('aborts and bounds a hung sender instead of hanging the monitor or announcing acceptance', async () => {
    vi.useFakeTimers()
    const read = vi.fn(async () => null); let signal: AbortSignal | undefined
    const send = vi.fn((_mail: EmailCanaryEnvelope, context: ResendSendContext) => { signal = context.signal; return new Promise<never>(() => {}) })
    const result = runEmailCanary(config(), sourceSha, { send, read, now: () => at })
    await vi.advanceTimersByTimeAsync(8000)
    expect(await result).toMatchObject({ state: 'fail', providerAccepted: false, inboxVerified: false })
    expect(signal?.aborted).toBe(true)
  })
  it('refuses non-synthetic destinations, non-origin URLs and missing identity/credentials', () => {
    for (const altered of [{ ...input, syntheticRecipient: false }, { ...input, recipient: 'person@synthetic.example' },
      { ...input, inboxOrigin: 'http://inbox.synthetic.example' }, { ...input, inboxOrigin: 'https://inbox.synthetic.example/path' },
      { ...input, inboxOrigin: 'https://user:pass@inbox.synthetic.example' }, { ...input, inboxPublicKey: 'invalid public key' }])
      expect(() => parseEmailCanaryConfiguration(JSON.stringify(altered), token, key)).toThrow()
    expect(() => parseEmailCanaryConfiguration(JSON.stringify(input), '', key)).toThrow()
    expect(() => parseEmailCanaryConfiguration(JSON.stringify(input), token, '')).toThrow()
  })
})
describe('fixed-origin controlled inbox component transport', () => {
  it('selects only the adopted authenticated GET and refuses redirects before following another origin', async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 404 })), id = 'f'.repeat(64)
    expect(await configuredEmailCanaryInbox(config(), fetcher)(id)).toBeNull()
    expect(fetcher).toHaveBeenCalledWith(input.inboxOrigin + '/v1/ue-email-canaries/' + id,
      expect.objectContaining({ headers: { authorization: 'Bearer ' + token }, redirect: 'error', cache: 'no-store' }))
    await expect(configuredEmailCanaryInbox(config(), fetcher)('../foreign')).rejects.toThrow('ID_INVALID')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it.each([404, 503, 307])('cancels response body for HTTP %s', async status => {
    let cancelled = false
    const stream = new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1])) }, cancel() { cancelled = true } })
    const operation = configuredEmailCanaryInbox(config(), async () => new Response(stream, { status }))('f'.repeat(64))
    if (status === 404) expect(await operation).toBeNull(); else await expect(operation).rejects.toThrow()
    expect(cancelled).toBe(true)
  })
  it('bounds declared/chunked bodies and refuses malformed JSON and interrupted transport', async () => {
    for (const declared of [true, false]) {
      let cancelled = false
      const stream = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(16_385)) }, cancel() { cancelled = true } })
      await expect(configuredEmailCanaryInbox(config(), async () => new Response(stream,
        { headers: declared ? { 'content-length': '16385' } : {} }))('f'.repeat(64))).rejects.toThrow()
      expect(cancelled).toBe(true)
    }
    await expect(configuredEmailCanaryInbox(config(), async () => new Response('invalid-json'))('f'.repeat(64))).rejects.toThrow()
    await expect(configuredEmailCanaryInbox(config(), async () => { throw Error('synthetic interruption') })('f'.repeat(64))).rejects.toThrow()
  })
})
