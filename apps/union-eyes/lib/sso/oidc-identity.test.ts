// @vitest-environment node
/** Real keys, real signatures and the real verifier; only the issuer's published key document is served locally. */
import { exportJWK, exportSPKI, generateKeyPair, SignJWT, UnsecuredJWT, type JWTPayload } from 'jose'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { verifyOidcIdentity } from './oidc-identity'

const issuer = 'https://issuer.synthetic.example', clientId = 'synthetic-client', nonce = 'attempt-nonce'
const discovery = { issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` }
let trusted: Awaited<ReturnType<typeof generateKeyPair>>, stranger: typeof trusted
const served = vi.fn()
const now = () => Math.floor(Date.now() / 1000)
const claims = (change: JWTPayload = {}): JWTPayload =>
  ({ iss: issuer, aud: clientId, sub: 'person-1', nonce, iat: now(), exp: now() + 300, amr: ['mfa'], ...change })
const sign = (payload: JWTPayload, key = trusted.privateKey) => new SignJWT(payload).setProtectedHeader({ alg: 'RS256', kid: 'current' }).sign(key)
const verify = (token: string) => verifyOidcIdentity(token, { discovery, clientId, nonce })

beforeAll(async () => {
  [trusted, stranger] = await Promise.all([generateKeyPair('RS256', { extractable: true }), generateKeyPair('RS256', { extractable: true })])
  const keys = [{ ...await exportJWK(trusted.publicKey), kid: 'current', alg: 'RS256', use: 'sig' }]
  served.mockImplementation(async (url: string | URL) => String(url) === discovery.jwks_uri ? Response.json({ keys }) : new Response(null, { status: 404 }))
  vi.stubGlobal('fetch', served)
})
afterAll(() => vi.unstubAllGlobals())

it('accepts a token the approved issuer signed for this client and this attempt', async () => {
  expect(await verify(await sign(claims()))).toMatchObject({ sub: 'person-1', amr: ['mfa'] })
  expect(await verify(await sign(claims({ aud: [clientId, 'other'], azp: clientId })))).toMatchObject({ sub: 'person-1' })
  expect(served).toHaveBeenCalled()
})

it.each<[string, JWTPayload]>([
  ['another issuer', { iss: 'https://other.synthetic.example' }],
  ['another client', { aud: 'other' }],
  ['another sign-in attempt', { nonce: 'replayed' }],
  ['no nonce', { nonce: undefined }],
  ['no subject', { sub: undefined }],
  ['an empty subject', { sub: '' }],
  ['a past expiry', { exp: now() - 60 }],
  ['no expiry', { exp: undefined }],
  ['no issue time', { iat: undefined }],
  ['an old issue time', { iat: now() - 3600 }],
  ['several audiences and no authorized party', { aud: [clientId, 'other'] }],
  ['another authorized party', { azp: 'other' }],
])('refuses a correctly signed token with %s', async (_name, change) => {
  await expect(verify(await sign(claims(change)))).rejects.toThrow()
})

it('refuses a token signed by a key the issuer did not publish', async () => {
  await expect(verify(await sign(claims(), stranger.privateKey))).rejects.toThrow(/signature/)
})

it('refuses an altered, unsigned or public-key-as-secret token', async () => {
  const [header, , signature] = (await sign(claims())).split('.')
  const altered = Buffer.from(JSON.stringify(claims({ sub: 'person-2' }))).toString('base64url')
  await expect(verify(`${header}.${altered}.${signature}`)).rejects.toThrow(/signature/)
  await expect(verify(new UnsecuredJWT(claims()).encode())).rejects.toThrow()
  const secret = new TextEncoder().encode(await exportSPKI(trusted.publicKey))
  await expect(verify(await new SignJWT(claims()).setProtectedHeader({ alg: 'HS256', kid: 'current' }).sign(secret))).rejects.toThrow()
})
