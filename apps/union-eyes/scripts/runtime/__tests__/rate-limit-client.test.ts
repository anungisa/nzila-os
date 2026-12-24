import type { APIRequestContext } from '@playwright/test'
import { describe, expect, it, vi } from 'vitest'
import { honouringRateLimits } from '../../../e2e/helpers/rate-limit-client'

const answer = (status: number, code?: string, retryAfter?: string) => ({
  status: () => status, json: async () => ({ code }), text: async () => `${code}`, headers: () => (retryAfter ? { 'retry-after': retryAfter } : {}),
})
const client = (...answers: ReturnType<typeof answer>[]) => {
  const post = vi.fn(async (_url: string, _options?: unknown) => answers.shift()!)
  const wait = vi.fn(async (_ms: number) => undefined)
  return { post, wait, api: honouringRateLimits({ post } as unknown as APIRequestContext, wait) }
}

describe('runtime journey client', () => {
  it('waits as long as the edge limit asks, then sends the same request again', async () => {
    const { api, post, wait } = client(answer(429, 'API_RATE_LIMIT_EXCEEDED', '7'), answer(201))
    expect((await api.post('/api/cases/intake', { data: { a: 1 } })).status()).toBe(201)
    expect(wait).toHaveBeenCalledExactlyOnceWith(7250)
    expect(post.mock.calls[1]).toEqual(post.mock.calls[0])
  })
  it('returns a persistent limit to the journey instead of retrying forever', async () => {
    const limited = () => answer(429, 'API_RATE_LIMIT_EXCEEDED', '1')
    const { api, post } = client(limited(), limited(), limited())
    expect((await api.post('/x')).status()).toBe(429)
    expect(post).toHaveBeenCalledTimes(3)
  })
  it.each([
    ['a business limit', answer(429, 'RATE_LIMIT_EXCEEDED', '5')],
    ['a limit without a wait', answer(429, 'API_RATE_LIMIT_EXCEEDED')],
    ['a refusal', answer(403, 'API_RATE_LIMIT_EXCEEDED', '5')],
    ['a server fault', answer(500)],
  ])('hands %s straight to the journey', async (_name, response) => {
    const { api, post, wait } = client(response)
    expect(await api.post('/x')).toBe(response)
    expect(post).toHaveBeenCalledTimes(1)
    expect(wait).not.toHaveBeenCalled()
  })
})
