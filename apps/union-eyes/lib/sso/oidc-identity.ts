import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose'
import type { OidcDiscovery } from './oidc-transport'

/**
 * Accepts an identity token only when the approved issuer signed it, recently, for this client and this sign-in attempt.
 * A token issued to several audiences must name this client as the party it was issued to (OpenID Connect Core 3.1.3.7).
 */
export async function verifyOidcIdentity(token: string, expected: { discovery: OidcDiscovery; clientId: string; nonce: string }): Promise<JWTPayload & { sub: string }> {
  const { payload } = await jwtVerify(token, createRemoteJWKSet(new URL(expected.discovery.jwks_uri)), {
    issuer: expected.discovery.issuer, audience: expected.clientId, maxTokenAge: '10 minutes', requiredClaims: ['exp'],
  })
  const { sub } = payload
  if (payload.nonce !== expected.nonce || typeof sub !== 'string' || !sub) throw new Error('OIDC subject or nonce is invalid')
  if (payload.azp === undefined ? Array.isArray(payload.aud) && payload.aud.length > 1 : payload.azp !== expected.clientId)
    throw new Error('OIDC token was issued to another client')
  return { ...payload, sub }
}
