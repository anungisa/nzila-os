/** Transport for an independently adopted OIDC issuer. Discovery and token
 * redirects are refused; a token request never forwards its credentials. */
export type OidcDiscovery = Readonly<{
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  jwks_uri: string
}>
const MAX_JSON_BYTES = 256 * 1024
async function boundedJson(response: Response): Promise<unknown> {
  if (Number(response.headers.get('content-length') ?? 0) > MAX_JSON_BYTES) throw Error('OIDC response exceeds transport limit')
  const reader = response.body?.getReader()
  if (!reader) throw Error('OIDC response body is missing')
  const chunks: Uint8Array[] = []; let bytes = 0
  try {
    for (;;) {
      const next = await reader.read(); if (next.done) break
      bytes += next.value.byteLength
      if (bytes > MAX_JSON_BYTES) throw Error('OIDC response exceeds transport limit')
      chunks.push(next.value)
    }
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock() }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
}

export function validateOidcDiscovery(issuerRaw: string, value: unknown): OidcDiscovery {
  const issuer = new URL(issuerRaw)
  if (issuer.protocol !== 'https:' || issuer.username || issuer.password) throw Error('Invalid OIDC issuer')
  if (!value || typeof value !== 'object') throw Error('OIDC discovery is incomplete')
  const body = value as Partial<OidcDiscovery>
  if (body.issuer !== issuerRaw && body.issuer !== issuerRaw.replace(/\/$/, '')) throw Error('OIDC discovery issuer mismatch')
  for (const endpoint of [body.authorization_endpoint, body.token_endpoint, body.jwks_uri]) {
    if (typeof endpoint !== 'string' || !endpoint) throw Error('OIDC discovery is incomplete')
    const parsed = new URL(endpoint)
    // Retain the existing approved same-host HTTPS architecture, including
    // provider-declared ports and paths. No endpoint comes from the callback.
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hostname !== issuer.hostname)
      throw Error('OIDC endpoints must remain on the approved issuer host')
  }
  return Object.freeze({ issuer: body.issuer, authorization_endpoint: body.authorization_endpoint!,
    token_endpoint: body.token_endpoint!, jwks_uri: body.jwks_uri! })
}

export async function discoverOidcIssuer(issuerRaw: string, fetcher: typeof fetch = fetch): Promise<OidcDiscovery> {
  const issuer = new URL(issuerRaw)
  if (issuer.protocol !== 'https:' || issuer.username || issuer.password) throw Error('Invalid OIDC issuer')
  const wellKnown = new URL(`${issuer.pathname.replace(/\/$/, '')}/.well-known/openid-configuration`, issuer)
  const response = await fetcher(wellKnown, { redirect: 'error', cache: 'no-store',
    signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json' } })
  try {
    if (!response.ok) throw Error('OIDC discovery failed')
    return validateOidcDiscovery(issuerRaw, await boundedJson(response))
  } finally { await response.body?.cancel().catch(() => undefined) }
}

export async function exchangeOidcToken(issuerRaw: string, discovery: OidcDiscovery,
  body: URLSearchParams, fetcher: typeof fetch = fetch): Promise<{ id_token: string }> {
  const admitted = validateOidcDiscovery(issuerRaw, discovery)
  const response = await fetcher(admitted.token_endpoint, { method: 'POST', redirect: 'error', cache: 'no-store',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body, signal: AbortSignal.timeout(8000) })
  try {
    if (!response.ok) throw Error('OIDC token exchange failed')
    const tokens = await boundedJson(response) as { id_token?: unknown }
    if (typeof tokens.id_token !== 'string' || !tokens.id_token) throw Error('OIDC identity token is missing')
    return { id_token: tokens.id_token }
  } finally { await response.body?.cancel().catch(() => undefined) }
}
