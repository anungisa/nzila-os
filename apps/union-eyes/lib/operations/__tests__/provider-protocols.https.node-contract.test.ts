import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:https'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { privacyReceiptTranscript } from '../privacy-notice-delivery-contract'
import { parseEmailCanaryConfiguration, emailCanaryReceiptPayload } from '../email-canary'
import { messageClassInboxPayload } from '../message-class-qualification'

/** Actual TLS/HTTP transport between an independent child client and loopback
 * synthetic provider servers. Not Azure WORM, inbox delivery, native database,
 * governed institutional adoption or independent-party acceptance evidence. */
const fixture = fileURLToPath(new URL('./provider-protocol-client.fixture.mts', import.meta.url))
const app = fileURLToPath(new URL('../../../', import.meta.url))
const bearer = 'synthetic-local-provider-token-with-no-external-authority'
const keys = generateKeyPairSync('ed25519')
const publicKey = keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
const publicKeyPem = keys.publicKey.export({ format: 'pem', type: 'spki' }).toString()
const canaryNow = Math.floor(Date.now() / 3_600_000) * 3_600_000 + 1000
const organizationId = randomUUID()
const content = 'Synthetic protocol test only.'
const notice = { organizationId, noticeId: randomUUID(), assessmentVersionId: randomUUID(), planVersionId: randomUUID(), providerId: 'synthetic.provider', recipientId: 'synthetic.recipient', contentDigest: createHash('sha256').update(content).digest('hex'), content }
const expectedBytes = Buffer.from('synthetic encrypted fixture envelope')
const target = { organizationId, programmeId: randomUUID(), operationId: randomUUID(), objectId: randomUUID(), manifestSha256: 'b'.repeat(64), requiredRetentionUntil: Date.now() + 600_000 }
type Mode = 'normal' | 'redirect' | 'oversize' | 'chunked-oversize' | 'bad-signature' | 'wrong-binding' | 'missing' | 'unlocked' | 'short-retention' | 'wrong-version' | 'truncate' | 'drop-after-persist' | 'privacy-error-stream' | 'privacy-missing-stream' | 'institution-error-stream' | 'institution-ack-stream' | 'institution-missing-stream' | 'canary-error-stream' | 'canary-missing-stream' | 'canary-oversize' | 'canary-chunked-oversize' | 'canary-bad-signature' | 'canary-wrong-binding' | 'oidc-discovery-redirect' | 'oidc-token-redirect' | 'oidc-discovery-error' | 'oidc-discovery-oversize' | 'oidc-discovery-chunked-oversize' | 'oidc-token-error' | 'oidc-token-oversize' | 'oidc-token-chunked-oversize' | 'message-class-error-stream' | 'message-class-missing-stream' | 'message-class-oversize' | 'message-class-chunked-oversize' | 'message-class-bad-signature' | 'message-class-wrong-binding'
let mode: Mode = 'normal'
let directory: string
let server: Server
let rogue: Server
let origin: string
let rogueOrigin: string
let client: ChildProcess | undefined
let notices = new Map<string, typeof notice>()
let objects = new Map<string, { bytes: Buffer; etag: string }>()
let posts = 0
let puts = 0
let effects = 0
let oidcTokenRequests = 0
let oidcTokenBody = ''
let narSdkRequests = 0
let narSharedKeyObserved = false
let rogueHits = 0
let closedWhileStreaming = false
const requests: Array<{ method: string; url: string; authorization: boolean; ifNoneMatch?: string; ifMatch?: string }> = []

const listen = (value: Server) => new Promise<string>((resolve, reject) => {
  value.once('error', reject)
  value.listen(0, '127.0.0.1', () => {
    const address = value.address()
    if (!address || typeof address === 'string') return reject(Error('LOOPBACK_ADDRESS_REQUIRED'))
    resolve('https://127.0.0.1:' + address.port)
  })
})
async function body(request: IncomingMessage) {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of request) {
    bytes += chunk.length
    if (bytes > 1024 * 1024 + 29) throw Error('SYNTHETIC_REQUEST_BOUNDS')
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}
function streamTooMuch(response: ServerResponse, declared: boolean) {
  if (declared) response.setHeader('content-length', 2 * 1024 * 1024)
  response.write(Buffer.alloc(32 * 1024, 65))
  const timer = setInterval(() => response.write(Buffer.alloc(32 * 1024, 65)), 20)
  response.once('close', () => { closedWhileStreaming = true; clearInterval(timer) })
}
async function serve(request: IncomingMessage, response: ServerResponse) {
  const url = request.url ?? '/'
  requests.push({ method: request.method ?? '', url, authorization: request.headers.authorization === 'Bearer ' + bearer, ifNoneMatch: request.headers['if-none-match'], ifMatch: request.headers['if-match'] })
  if (url.startsWith('/retainedsynthetic/ue-retained-outage')) {
    narSdkRequests++; narSharedKeyObserved = request.headers.authorization?.startsWith('SharedKey retainedsynthetic:') === true; request.resume()
    response.writeHead(503, { 'content-type': 'application/xml', 'x-ms-error-code': 'ServerBusy', 'x-ms-request-id': randomUUID() })
    response.end('<Error><Code>ServerBusy</Code><Message>Owned synthetic qualification outage.</Message></Error>'); return
  }
  if (url === '/.well-known/openid-configuration') {
    if (mode === 'oidc-discovery-redirect') { response.writeHead(307, { location: rogueOrigin + '/foreign-discovery' }).end(); return }
    if (mode === 'oidc-discovery-error' || mode === 'oidc-discovery-oversize' || mode === 'oidc-discovery-chunked-oversize') { if (mode === 'oidc-discovery-error') response.statusCode = 503; streamTooMuch(response, mode !== 'oidc-discovery-chunked-oversize'); return }
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ issuer: origin,
      authorization_endpoint: origin + '/authorize', token_endpoint: origin + '/token', jwks_uri: origin + '/jwks' })); return
  }
  if (url === '/token') {
    oidcTokenRequests++; oidcTokenBody = (await body(request)).toString('utf8')
    if (mode === 'oidc-token-redirect') { response.writeHead(307, { location: rogueOrigin + '/foreign-token' }).end(); return }
    if (mode === 'oidc-token-error' || mode === 'oidc-token-oversize' || mode === 'oidc-token-chunked-oversize') { if (mode === 'oidc-token-error') response.statusCode = 503; streamTooMuch(response, mode !== 'oidc-token-chunked-oversize'); return }
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id_token: 'synthetic.id.token' })); return
  }
  if (request.headers.authorization !== 'Bearer ' + bearer) { response.writeHead(401).end(); return }
  if (mode === 'redirect') { response.writeHead(307, { location: rogueOrigin + '/foreign' }).end(); return }
  if (url.startsWith('/v1/ue-email-message-classes/reminder/')) {
    if (mode === 'message-class-error-stream' || mode === 'message-class-missing-stream') { response.statusCode = mode === 'message-class-error-stream' ? 503 : 404; streamTooMuch(response, true); return }
    if (mode === 'message-class-oversize' || mode === 'message-class-chunked-oversize') { streamTooMuch(response, mode === 'message-class-oversize'); return }
    const config = parseEmailCanaryConfiguration(JSON.stringify({ schema: 'ue.email-canary.configuration.v1', provider: 'resend', syntheticRecipient: true,
      recipient: 'ue-canary+protocol@synthetic.example', from: 'sender@synthetic.example', inboxProviderId: 'synthetic.inbox', inboxOrigin: origin, inboxPublicKey: publicKeyPem }), bearer, 'synthetic-local-canary-challenge-with-no-external-authority')
    const h = (value: string) => createHash('sha256').update(value).digest('hex')
    const unsigned = { schema: 'ue.message-class-inbox-receipt.v1' as const, messageClass: 'reminder' as const, objectId: target.objectId,
      candidate: 'a'.repeat(40), planSha256: 'b'.repeat(64), configSha256: config.configSha256, inboxProviderId: config.inboxProviderId,
      recipientSha256: h(mode === 'message-class-wrong-binding' ? 'foreign@example.invalid' : config.recipient), subjectSha256: h('Actual synthetic reminder class'),
      textSha256: h('Synthetic reminder only.'), htmlSha256: h('<p>Synthetic reminder only.</p>'), providerMessageId: 'c4b7c15f-2adf-4ab3-b628-a17f26be5bc8',
      matchingInboxMessages: 1 as const, inboxMessageId: 'independent-synthetic-class-object', receivedAt: new Date(canaryNow).toISOString() }
    const signature = sign(null, Buffer.from(messageClassInboxPayload(unsigned)), mode === 'message-class-bad-signature' ? generateKeyPairSync('ed25519').privateKey : keys.privateKey).toString('base64')
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...unsigned, signature })); return
  }
  if (url.startsWith('/v1/ue-email-canaries/')) {
    if (mode === 'canary-error-stream' || mode === 'canary-missing-stream') { response.statusCode = mode === 'canary-error-stream' ? 503 : 404; streamTooMuch(response, true); return }
    if (mode === 'canary-oversize' || mode === 'canary-chunked-oversize') { streamTooMuch(response, mode === 'canary-oversize'); return }
    const config = parseEmailCanaryConfiguration(JSON.stringify({ schema: 'ue.email-canary.configuration.v1', provider: 'resend', syntheticRecipient: true,
      recipient: 'ue-canary+protocol@synthetic.example', from: 'sender@synthetic.example', inboxProviderId: 'synthetic.inbox', inboxOrigin: origin, inboxPublicKey: publicKeyPem }), bearer, 'synthetic-local-canary-challenge-with-no-external-authority')
    const canaryId = url.split('/').at(-1)!, hash = (value: string) => createHash('sha256').update(value).digest('hex')
    const unsigned = { schema: 'ue.email-canary.inbox-receipt.v1' as const, provider: 'resend' as const, inboxProviderId: config.inboxProviderId, configSha256: config.configSha256, canaryId,
      sourceSha: 'a'.repeat(40), recipientSha256: hash(mode === 'canary-wrong-binding' ? 'ue-canary+foreign@synthetic.example' : config.recipient),
      subjectSha256: hash('Union Eyes controlled synthetic email canary ' + canaryId), textSha256: hash('Synthetic operational canary only. No member or case data. Canary: ' + canaryId),
      providerMessageId: 'c4b7c15f-2adf-4ab3-b628-a17f26be5bc8', inboxMessageId: 'synthetic.inbox.message', receivedAt: new Date(canaryNow).toISOString() }
    const signature = sign(null, Buffer.from(emailCanaryReceiptPayload(unsigned)), mode === 'canary-bad-signature' ? generateKeyPairSync('ed25519').privateKey : keys.privateKey).toString('base64')
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...unsigned, signature })); return
  }
  if (url.startsWith('/v1/privacy-notices')) {
    if (request.method === 'POST') {
      posts++
      const incoming = JSON.parse((await body(request)).toString()) as typeof notice
      if (request.headers['idempotency-key'] !== incoming.noticeId) { response.writeHead(400).end(); return }
      if (createHash('sha256').update(incoming.content).digest('hex') !== incoming.contentDigest) { response.writeHead(400).end(); return }
      if (!notices.has(incoming.noticeId)) { notices.set(incoming.noticeId, incoming); effects++ }
      if (mode === 'drop-after-persist' && posts === 1) { request.socket.destroy(); return }
      response.writeHead(202).end(); return
    }
    if (mode === 'privacy-error-stream' || mode === 'privacy-missing-stream') { response.statusCode = mode === 'privacy-error-stream' ? 503 : 404; streamTooMuch(response, true); return }
    if (mode === 'oversize' || mode === 'chunked-oversize') { response.setHeader('content-type', 'application/json'); streamTooMuch(response, mode === 'oversize'); return }
    if (mode === 'missing' || !notices.has(notice.noticeId)) { response.writeHead(404).end(); return }
    const n = notices.get(notice.noticeId)!
    const unsigned = { schema: 'ue.privacy-delivery-receipt.v1' as const, organizationId: n.organizationId, noticeId: n.noticeId, assessmentVersionId: n.assessmentVersionId, planVersionId: n.planVersionId, providerId: n.providerId, recipientId: mode === 'wrong-binding' ? 'synthetic.foreign-recipient' : n.recipientId, contentDigest: n.contentDigest, receiptId: 'synthetic.receipt', deliveredAt: new Date().toISOString(), status: 'delivered' as const }
    const signature = sign(null, Buffer.from(privacyReceiptTranscript(unsigned)), mode === 'bad-signature' ? generateKeyPairSync('ed25519').privateKey : keys.privateKey).toString('base64')
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...unsigned, signature })); return
  }
  if (!url.startsWith('/destinations/synthetic.destination/objects/')) { response.writeHead(404).end(); return }
  if (request.method === 'PUT') {
    puts++
    if (mode === 'institution-error-stream') { await body(request); response.statusCode = 503; streamTooMuch(response, true); return }
    if (request.headers['if-none-match'] !== '*') { response.writeHead(400).end(); return }
    if (objects.has(url)) { response.writeHead(409).end(); return }
    const bytes = await body(request)
    objects.set(url, { bytes, etag: '"' + createHash('sha256').update(bytes).digest('hex') + '"' }); effects++
    if (mode === 'drop-after-persist' && puts === 1) { request.socket.destroy(); return }
    if (mode === 'institution-ack-stream') { response.statusCode = 201; streamTooMuch(response, true); return }
    response.writeHead(201).end(); return
  }
  const object = objects.get(url)
  if (!object) { response.writeHead(404).end(); return }
  response.setHeader('x-object-version', mode === 'wrong-version' ? 'wrong.version' : target.operationId + ':' + target.objectId)
  response.setHeader('etag', object.etag)
  response.setHeader('x-immutability', mode === 'unlocked' ? 'unlocked' : 'locked')
  response.setHeader('x-retention-until', mode === 'short-retention' ? target.requiredRetentionUntil - 1 : target.requiredRetentionUntil)
  if (request.method === 'HEAD') { response.setHeader('content-length', object.bytes.length); response.writeHead(200).end(); return }
  if (mode === 'institution-missing-stream') { response.statusCode = 404; streamTooMuch(response, true); return }
  if (request.headers['if-match'] !== object.etag) { response.writeHead(412).end(); return }
  if (mode === 'oversize') { streamTooMuch(response, true); return }
  response.setHeader('content-length', object.bytes.length + (mode === 'truncate' ? 1 : 0))
  response.writeHead(200).end(object.bytes)
}
async function run(action: string, options: { trusted?: boolean; etag?: string; origin?: string } = {}) {
  const input = path.join(directory, randomUUID() + '.json')
  writeFileSync(input, JSON.stringify({ action, origin: options.origin ?? origin, publicKey, publicKeyPem, canaryNow, bearer, notice, target, expectedBytes: expectedBytes.toString('base64'), etag: options.etag }), { mode: 0o600 })
  const env: NodeJS.ProcessEnv = { ...process.env, TSX_TSCONFIG_PATH: path.join(app, 'tsconfig.json'), ...(options.trusted === false ? {} : { NODE_EXTRA_CA_CERTS: path.join(directory, 'cert.pem') }) }
  delete env.NODE_TLS_REJECT_UNAUTHORIZED
  if (options.trusted === false) delete env.NODE_EXTRA_CA_CERTS
  client = spawn(process.execPath, ['--import', 'tsx', fixture, input], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
  let stderr = ''
  client.stderr!.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-4096) })
  return await new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('SYNTHETIC_CLIENT_DEADLINE')), action === 'nar-outage' ? 45_000 : 10_000)
    client!.once('error', error => { clearTimeout(timer); reject(error) })
    client!.once('message', result => { clearTimeout(timer); resolve(result as Record<string, unknown>) })
    client!.once('exit', code => { clearTimeout(timer); if (code !== null) reject(Error('SYNTHETIC_CLIENT_EXIT:' + code + '\n' + stderr)) })
  })
}
const objectUrl = () => '/destinations/synthetic.destination/objects/' + target.objectId + '/versions/' + encodeURIComponent(target.operationId + ':' + target.objectId)
function stored() { objects.set(objectUrl(), { bytes: expectedBytes, etag: '"synthetic-etag"' }) }
async function expectStreamClosed() {
  const deadline = Date.now() + 2000
  while (!closedWhileStreaming && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20))
  expect(closedWhileStreaming).toBe(true)
}

describe('actual local TLS provider protocol interoperability (not external provider qualification)', () => {
  beforeAll(async () => {
    directory = mkdtempSync(path.join(tmpdir(), 'ue-provider-https-')); chmodSync(directory, 0o700)
    writeFileSync(path.join(directory, 'openssl.cnf'), '[req]\ndistinguished_name=dn\nx509_extensions=extensions\nprompt=no\n[dn]\nCN=localhost\n[extensions]\nbasicConstraints=critical,CA:true\nkeyUsage=critical,digitalSignature,keyEncipherment,keyCertSign\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n')
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-config', path.join(directory, 'openssl.cnf'), '-keyout', path.join(directory, 'key.pem'), '-out', path.join(directory, 'cert.pem')], { stdio: 'ignore' })
    chmodSync(path.join(directory, 'key.pem'), 0o600)
    const tls = { key: readFileSync(path.join(directory, 'key.pem')), cert: readFileSync(path.join(directory, 'cert.pem')) }
    rogue = createServer(tls, (_request, response) => { rogueHits++; response.writeHead(200).end() })
    rogue.on('tlsClientError', () => {})
    rogueOrigin = await listen(rogue)
    server = createServer(tls, (request, response) => { void serve(request, response).catch(() => response.destroy()) })
    server.on('tlsClientError', () => {})
    origin = await listen(server)
  })
  beforeEach(() => { mode = 'normal'; notices = new Map(); objects = new Map(); posts = 0; puts = 0; effects = 0; oidcTokenRequests = 0; oidcTokenBody = ''; narSdkRequests = 0; narSharedKeyObserved = false; rogueHits = 0; closedWhileStreaming = false; requests.length = 0 })
  afterEach(async () => {
    if (client && client.exitCode === null) { const exited = new Promise(resolve => client!.once('exit', resolve)); client.kill(); await exited }
    client = undefined
    server.closeAllConnections(); rogue.closeAllConnections()
  })
  afterAll(async () => {
    await Promise.all([new Promise<void>(resolve => server.close(() => resolve())), new Promise<void>(resolve => rogue.close(() => resolve()))])
    rmSync(directory, { recursive: true })
  })
  it.each(['privacy-read', 'institution-read', 'canary-read', 'oidc'] as const)('uses actual %s adapter TLS and rejects an untrusted certificate before HTTP authorization', async action => { const result = await run(action, { trusted: false }); expect(result.accepted).toBe(false); expect(requests).toHaveLength(0) })
  it('sends a real notice and verifies only the matching independently held fixture signing key', async () => { const result = await run('privacy'); expect(result.receiptVerified).toBe(true); expect(effects).toBe(1); expect(requests.every(r => r.authorization)).toBe(true) })
  it('retries a lost privacy response with the same actual idempotency key and one fixture effect', async () => { mode = 'drop-after-persist'; const result = await run('privacy-retry'); expect(result.firstRejected).toBe(true); expect(result.receiptVerified).toBe(true); expect(posts).toBe(2); expect(effects).toBe(1) })
  it('refuses a privacy redirect before credentials or body reach another server', async () => { mode = 'redirect'; expect((await run('privacy')).accepted).toBe(false); expect(rogueHits).toBe(0) })
  it.each(['privacy', 'institution', 'canary-read'] as const)('refuses a %s origin containing an unapproved path before HTTP', async action => { expect((await run(action, { origin: origin + '/unapproved' })).accepted).toBe(false); expect(requests).toHaveLength(0) })
  it('does not accept a correctly shaped privacy receipt signed by another key', async () => { mode = 'bad-signature'; expect((await run('privacy')).receiptVerified).toBe(false) })
  it('does not accept a validly signed receipt for a different recipient', async () => { mode = 'wrong-binding'; expect((await run('privacy')).receiptVerified).toBe(false) })
  it('keeps a missing privacy receipt unverified', async () => { mode = 'missing'; const result = await run('privacy-read'); expect(result.missing).toBe(true); expect(result.receiptVerified).toBe(false) })
  it.each(['oversize', 'chunked-oversize'] as const)('cancels a privacy %s response while the client remains alive', async value => { mode = value; const result = await run('privacy-read'); expect(result.accepted).toBe(false); expect(result.refusal).toBe('PRIVACY_DELIVERY_PROVIDER_RESPONSE_INVALID'); await expectStreamClosed() })
  it.each(['privacy-error-stream', 'privacy-missing-stream'] as const)('cancels a %s response before returning to the caller', async value => { mode = value; const result = await run('privacy-read'); expect(result.receiptVerified).not.toBe(true); if (value === 'privacy-error-stream') expect(result.refusal).toBe('PRIVACY_DELIVERY_PROVIDER_UNAVAILABLE'); else expect(result.missing).toBe(true); await expectStreamClosed() })
  it('writes and conditionally reads the exact institution object version over TLS', async () => { const result = await run('institution'); expect(result.exactBytes).toBe(true); expect(effects).toBe(1); expect(requests.find(r => r.method === 'PUT')?.ifNoneMatch).toBe('*'); expect(requests.find(r => r.method === 'GET')?.ifMatch).toBe(objects.get(objectUrl())!.etag) })
  it('recovers an interrupted institution write without a second fixture object effect', async () => { mode = 'drop-after-persist'; const result = await run('institution-retry'); expect(result.firstRejected).toBe(true); expect(result.exactBytes).toBe(true); expect(puts).toBe(2); expect(effects).toBe(1) })
  it.each(['unlocked', 'short-retention', 'wrong-version'] as const)('refuses institution %s metadata', async value => { mode = value; expect((await run('institution')).accepted).toBe(false) })
  it('refuses institution redirects before credentials or bytes reach another server', async () => { mode = 'redirect'; expect((await run('institution')).accepted).toBe(false); expect(rogueHits).toBe(0) })
  it('uses If-Match and refuses stale ETags without a latest-version fallback', async () => { stored(); expect((await run('institution-read', { etag: '"stale"' })).accepted).toBe(false); expect(requests).toHaveLength(1); expect(requests[0].ifMatch).toBe('"stale"'); expect(requests[0].url).toContain('/versions/') })
  it('refuses truncated institution data without accepting the earlier metadata', async () => { stored(); mode = 'truncate'; expect((await run('institution-read')).accepted).toBe(false) })
  it('cancels oversized institution metadata before leaving a provider stream open', async () => { stored(); mode = 'oversize'; const result = await run('institution-read'); expect(result.accepted).toBe(false); expect(result.refusal).toBe('EXIT_PROVIDER_OBJECT_BOUNDS'); await expectStreamClosed() })
  it('cancels an institution upload error response while the client remains alive', async () => { mode = 'institution-error-stream'; expect((await run('institution')).refusal).toBe('EXIT_PROVIDER_UPLOAD_UNAVAILABLE'); await expectStreamClosed() })
  it('discards an institution upload acknowledgement before exact readback', async () => { mode = 'institution-ack-stream'; const result = await run('institution'); expect(result.exactBytes).toBe(true); await expectStreamClosed() })
  it('cancels an institution missing-object body without claiming bytes were verified', async () => { stored(); mode = 'institution-missing-stream'; const result = await run('institution-read'); expect(result.exactBytes).toBe(false); await expectStreamClosed() })
  it('authenticates signed exact canary inbox readback through the real adapter without sending email', async () => { const result = await run('canary-verified'); expect(result).toMatchObject({ accepted: true, inboxVerified: true, sends: 0 }); expect(requests).toHaveLength(1); expect(requests[0].authorization).toBe(true) })
  it.each(['canary-bad-signature', 'canary-wrong-binding'] as const)('refuses %s instead of accepting an inbox declaration', async value => { mode = value; expect(await run('canary-verified')).toMatchObject({ accepted: false, inboxVerified: false, sends: 0 }) })
  it('refuses a canary inbox redirect before credentials reach another server', async () => { mode = 'redirect'; expect((await run('canary-read')).accepted).toBe(false); expect(rogueHits).toBe(0) })
  it.each(['canary-error-stream', 'canary-missing-stream', 'canary-oversize', 'canary-chunked-oversize'] as const)('cancels %s while the actual canary adapter process remains alive', async value => { mode = value; const result = await run('canary-read'); if (value === 'canary-missing-stream') expect(result).toMatchObject({ accepted: true, missing: true }); else expect(result.accepted).toBe(false); await expectStreamClosed() })
  it('uses actual same-host OIDC discovery and token transport without claiming JWT authentication', async () => { expect(await run('oidc')).toMatchObject({ accepted: true, tokenResponseRead: true, jwtAuthenticationClaimed: false }); expect(oidcTokenRequests).toBe(1); expect(Object.fromEntries(new URLSearchParams(oidcTokenBody))).toEqual({ grant_type: 'authorization_code', code: 'synthetic-owned-authorization-code', client_id: 'synthetic-owned-client', client_secret: 'synthetic-owned-client-secret' }) })
  it('refuses actual OIDC discovery307 before following a foreign discovery URL or sending a token request', async () => { mode = 'oidc-discovery-redirect'; expect((await run('oidc')).accepted).toBe(false); expect(oidcTokenRequests).toBe(0); expect(rogueHits).toBe(0) })
  it('refuses actual OIDC token307 before credentials or authorization code reach another server', async () => { mode = 'oidc-token-redirect'; expect((await run('oidc')).accepted).toBe(false); expect(oidcTokenRequests).toBe(1); expect(oidcTokenBody).toContain('synthetic-owned-client-secret'); expect(rogueHits).toBe(0) })
  it.each(['oidc-discovery-error', 'oidc-discovery-oversize', 'oidc-discovery-chunked-oversize', 'oidc-token-error', 'oidc-token-oversize', 'oidc-token-chunked-oversize'] as const)('cancels %s through the actual OIDC adapter while its client remains alive', async value => { mode = value; expect((await run('oidc')).accepted).toBe(false); expect(oidcTokenRequests).toBe(value.startsWith('oidc-token') ? 1 : 0); expect(rogueHits).toBe(0); await expectStreamClosed() })
  it('message-class inbox verifies actual TLS readback bound to the class, native object and exact message content', async () => { const result = await run('message-class'); expect(result).toMatchObject({ accepted: true, inboxVerified: true, providerAccepted: true, receiverEffectCount: 1, actualExternalMailClaimed: false }); expect(requests).toHaveLength(1); expect(requests[0].authorization).toBe(true); expect(posts).toBe(0) })
  it('message-class inbox rejects an untrusted certificate before HTTP authorization', async () => { expect((await run('message-class', { trusted: false })).accepted).toBe(false); expect(requests).toHaveLength(0) })
  it.each(['message-class-bad-signature', 'message-class-wrong-binding'] as const)('message-class inbox refuses %s instead of accepting a provider ID echo', async value => { mode = value; expect((await run('message-class')).accepted).toBe(false) })
  it('message-class inbox refuses redirects before credentials reach another server', async () => { mode = 'redirect'; expect((await run('message-class')).accepted).toBe(false); expect(rogueHits).toBe(0) })
  it('message-class inbox refuses unapproved configured paths before HTTP', async () => { expect((await run('message-class', { origin: origin + '/unapproved' })).accepted).toBe(false); expect(requests).toHaveLength(0) })
  it.each(['message-class-error-stream', 'message-class-missing-stream', 'message-class-oversize', 'message-class-chunked-oversize'] as const)('message-class inbox cancels %s while the actual reader remains alive', async value => { mode = value; const result = await run('message-class'); expect(result.accepted).toBe(false); if (value === 'message-class-missing-stream') expect(result.missing).toBe(true); await expectStreamClosed() })
  it('measures the actual unchanged Azure SDK503 retry path against the owned strict-TLS endpoint', async context => { const result = await run('nar-outage'); Object.assign(context.task.meta, { actualAzureSdkOutage: { elapsedMs: result.sdkElapsedMs, httpRequests: narSdkRequests, finalHttpStatus: result.sdkHttpStatus, effects, providerQualified: false } }); expect(result).toMatchObject({ accepted: false, sdkHttpStatus: 503, providerQualified: false }); expect(Number(result.sdkElapsedMs)).toBeLessThan(40_000); expect(narSdkRequests).toBeGreaterThan(0); expect(narSharedKeyObserved).toBe(true); expect(effects).toBe(0); expect(rogueHits).toBe(0) }, 50_000)
})
