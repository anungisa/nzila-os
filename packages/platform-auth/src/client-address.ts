/**
 * The network address of whoever sent a request, read only as far as the deployment vouches for it.
 *
 * A caller may send any header. Each reverse proxy in front of the application appends to X-Forwarded-For the address it received
 * the connection from, so with N of them the caller's address is the Nth entry from the end; everything to its left, and any
 * single-address header (cf-connecting-ip, x-real-ip), is whatever the caller typed. TRUSTED_PROXY_HOPS says how many proxies there
 * are (default 1). Rate limits, lockouts and audit records all read this, so that nobody chooses their own bucket, fills somebody
 * else's, or signs an audit entry with another address.
 *
 * A deployment whose ingress can also be reached around its front door has one proxy fewer on that way in. TRUSTED_FRONT_DOOR_ID, the
 * identifier Azure Front Door puts on every request it forwards, tells the two apart: without it on the request, the front door is not
 * counted.
 *
 * No dependency: it also runs in the edge proxy.
 */
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/
const IPV6 = /^[0-9a-f:]+(?:%[0-9a-z]+)?$/i

/** The address without the port some proxies add, or null when the text is not an address. */
function address(value: string | undefined): string | null {
  const text = (value ?? '').trim()
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(text)?.[1]
  const bare = bracketed ?? (/^[\d.]+:\d+$/.test(text) ? text.slice(0, text.indexOf(':')) : text)
  if (IPV4.test(bare)) return bare.split('.').every((part) => Number(part) <= 255) ? bare : null
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(bare)?.[1]
  if (mapped) return address(mapped)
  return bare.length <= 45 && bare.includes(':') && IPV6.test(bare) ? bare : null
}

export function trustedProxyHops(env: Record<string, string | undefined> = process.env): number {
  const parsed = Number(env.TRUSTED_PROXY_HOPS ?? '1')
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 5 ? parsed : 1
}

/** How many proxies vouch for this request: all of them, or all but the front door when the request did not come through it. */
export function proxyHopsOf(headers: { get(name: string): string | null }, hops: number = trustedProxyHops(), env: Record<string, string | undefined> = process.env): number {
  const frontDoor = env.TRUSTED_FRONT_DOOR_ID?.trim().toLowerCase()
  if (!frontDoor || hops < 2) return hops
  return headers.get('x-azure-fdid')?.trim().toLowerCase() === frontDoor ? hops : hops - 1
}

export function trustedClientAddress(headers: { get(name: string): string | null }, hops: number = proxyHopsOf(headers)): string | null {
  const chain = (headers.get('x-forwarded-for') ?? '').split(',').map((entry) => entry.trim()).filter(Boolean)
  // Fewer entries than proxies: every entry was appended by a proxy, so the first is the farthest one vouched for.
  if (chain.length > 0) return address(chain[Math.max(0, chain.length - hops)])
  // No proxy appended anything: a direct connection, as on a workstation.
  return address(headers.get('x-real-ip') ?? undefined)
}
