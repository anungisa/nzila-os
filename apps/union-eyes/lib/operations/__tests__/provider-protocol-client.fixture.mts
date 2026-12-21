import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { configuredPrivacyNoticeProvider } = require('../privacy-notice-provider') as typeof import('../privacy-notice-provider')
const { verifyPrivacyDeliveryReceipt } = require('../privacy-notice-delivery-contract') as typeof import('../privacy-notice-delivery-contract')
const { createPinnedInstitutionProvider } = require('../../tenant-exit/institution-provider') as typeof import('../../tenant-exit/institution-provider')
const { parseEmailCanaryConfiguration, configuredEmailCanaryInbox, runEmailCanary } = require('../email-canary') as typeof import('../email-canary')

interface Input {
  action: 'privacy' | 'privacy-retry' | 'privacy-read' | 'institution' | 'institution-retry' | 'institution-read' | 'canary-read' | 'canary-verified'
  origin: string
  publicKey: string
  bearer: string
  notice: { organizationId: string; noticeId: string; assessmentVersionId: string; planVersionId: string; providerId: string; recipientId: string; contentDigest: string; content: string }
  target: { organizationId: string; programmeId: string; operationId: string; objectId: string; manifestSha256: string; requiredRetentionUntil: number }
  expectedBytes: string
  etag?: string
  publicKeyPem: string
  canaryNow: number
}

const input = JSON.parse(readFileSync(process.argv[2], 'utf8')) as Input
process.on('message', () => {})
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const result = await (async () => {
  try {
    if (input.action.startsWith('canary')) {
      const config = parseEmailCanaryConfiguration(JSON.stringify({ schema: 'ue.email-canary.configuration.v1', provider: 'resend', syntheticRecipient: true,
        recipient: 'ue-canary+protocol@synthetic.example', from: 'sender@synthetic.example', inboxProviderId: 'synthetic.inbox', inboxOrigin: input.origin, inboxPublicKey: input.publicKeyPem }), input.bearer, 'synthetic-local-canary-challenge-with-no-external-authority')
      const read = configuredEmailCanaryInbox(config)
      if (input.action === 'canary-read') { const raw = await read('c'.repeat(64)); return { accepted: true, missing: raw === null } }
      let sends = 0
      const observed = await runEmailCanary(config, 'a'.repeat(40), { read, now: () => input.canaryNow,
        send: async () => { sends++; throw Error('SYNTHETIC_MAIL_SEND_MUST_NOT_RUN') } })
      return { accepted: observed.state === 'ok', inboxVerified: observed.inboxVerified, sends }
    }
    if (input.action.startsWith('privacy')) {
      process.env.UE_PRIVACY_NOTICE_DELIVERY_ENABLED = '1'
      process.env.UE_PRIVACY_NOTICE_PROVIDER_ORIGIN = input.origin
      process.env.UE_PRIVACY_NOTICE_PROVIDER_ID = input.notice.providerId
      process.env.UE_PRIVACY_NOTICE_PROVIDER_TOKEN = input.bearer
      const provider = configuredPrivacyNoticeProvider()!
      let firstRejected = false
      if (input.action === 'privacy-retry') {
        try { await provider.send(input.notice) } catch { firstRejected = true }
      }
      if (input.action !== 'privacy-read') await provider.send(input.notice)
      const raw = await provider.read(input.notice)
      const { organizationId, noticeId, assessmentVersionId, planVersionId, providerId, recipientId, contentDigest } = input.notice
      const receipt = verifyPrivacyDeliveryReceipt(raw, { organizationId, noticeId, assessmentVersionId, planVersionId, providerId, recipientId, contentDigest }, input.publicKey)
      return { accepted: true, missing: raw === null, receiptVerified: receipt !== null, firstRejected }
    }
    const provider = createPinnedInstitutionProvider({ origin: input.origin, providerPrincipalId: 'synthetic.provider', destinationId: 'synthetic.destination', bearer: input.bearer })
    const bytes = Buffer.from(input.expectedBytes, 'base64')
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 5000)
    timeout.unref()
    const target = { ...input.target, destinationId: 'synthetic.destination', versionId: input.target.operationId + ':' + input.target.objectId }
    let firstRejected = false
    let version = { objectId: target.objectId, versionId: target.versionId, etag: input.etag ?? '"synthetic-etag"' }
    if (input.action === 'institution-retry') {
      try { await provider.writeImmutableVersion(input.target, bytes, controller.signal) } catch { firstRejected = true }
    }
    if (input.action !== 'institution-read') version = await provider.writeImmutableVersion(input.target, bytes, controller.signal)
    const read = await provider.readImmutableVersion(target, { ifMatch: version.etag, maxBytes: bytes.length, signal: controller.signal })
    return { accepted: true, firstRejected, exactBytes: !!read && sha(read.bytes) === sha(bytes), versionId: version.versionId }
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    return { accepted: false, refusal: /^[A-Z][A-Z0-9_]+$/.test(message) ? message : 'TRANSPORT_REFUSED' }
  }
})()

// Keep the actual client alive until the parent has observed connection cleanup.
// The parent terminates only this owned synthetic child after its assertions.
process.send?.(result)
if (!process.send) process.stdout.write(JSON.stringify(result) + '\n')
