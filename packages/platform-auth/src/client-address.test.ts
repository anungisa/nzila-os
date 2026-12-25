import { describe, expect, it } from 'vitest'
import { trustedClientAddress, trustedProxyHops } from './client-address'

const from = (headers: Record<string, string>, hops?: number) => trustedClientAddress(new Headers(headers), hops)

describe('the client address a limiter, a lockout or an audit record may use', () => {
  it('is the one the proxy appended, never the one the caller typed', () => {
    expect(from({ 'x-forwarded-for': '6.6.6.6, 203.0.113.9' })).toBe('203.0.113.9')
    expect(from({ 'x-forwarded-for': '1.1.1.1, 2.2.2.2, 203.0.113.9' })).toBe('203.0.113.9')
    expect(from({ 'x-forwarded-for': '6.6.6.6, 203.0.113.9, 10.0.0.4' }, 2)).toBe('203.0.113.9')
  })

  it('ignores a single-address header a caller sends beside what the proxy appended', () => {
    expect(from({ 'cf-connecting-ip': '6.6.6.6', 'x-real-ip': '7.7.7.7', 'x-forwarded-for': '203.0.113.9' })).toBe('203.0.113.9')
    expect(from({ 'cf-connecting-ip': '6.6.6.6' })).toBeNull()
  })

  it('reads the farthest entry when there are fewer entries than proxies', () => {
    expect(from({ 'x-forwarded-for': '203.0.113.9' }, 2)).toBe('203.0.113.9')
  })

  it('takes a port or brackets off, and answers nothing for what is not an address', () => {
    expect(from({ 'x-forwarded-for': '203.0.113.9:44321' })).toBe('203.0.113.9')
    expect(from({ 'x-forwarded-for': '[2001:db8::1]:443' })).toBe('2001:db8::1')
    expect(from({ 'x-forwarded-for': '::ffff:203.0.113.9' })).toBe('203.0.113.9')
    for (const text of ['unknown', '999.1.1.1', '<script>', 'a'.repeat(400), ':'.repeat(80)]) expect(from({ 'x-forwarded-for': text })).toBeNull()
    expect(from({})).toBeNull()
  })

  it('reads the number of proxies from the environment, one when it is absent or absurd', () => {
    expect(trustedProxyHops({ TRUSTED_PROXY_HOPS: '2' })).toBe(2)
    for (const value of [undefined, '', '0', '-1', '99', 'two']) expect(trustedProxyHops({ TRUSTED_PROXY_HOPS: value })).toBe(1)
  })
})
