import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ sendMessage: vi.fn(), auditAIInvocation: vi.fn(), Unavailable: class extends Error {} }))
vi.mock('@/lib/api/with-api', async () => (await import('./support/with-api-stub')).frameworkModule)
vi.mock('@/lib/ai/chatbot-service', () => ({ ChatbotService: class { sendMessage = m.sendMessage }, ChatbotUnavailableError: m.Unavailable }))
vi.mock('@/lib/audit-logger', () => ({ auditAIInvocation: m.auditAIInvocation }))
vi.mock('@/lib/ai/ai-feature-guard', () => ({ guardAiFeature: vi.fn(async () => null) }))
vi.mock('@nzila/policies', () => ({ enforceAISafety: vi.fn() }))

const { resetCaller } = await import('./support/with-api-stub')
const { POST } = await import('../chatbot/messages/route')
const send = () => {
  return (POST as unknown as (request: Request) => Promise<Response>)(new Request('http://localhost/api/chatbot/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: '11111111-1111-4111-8111-111111111111', content: 'Question', useRAG: false }),
  }))
}

describe('the record that the assistant answered', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetCaller()
    m.auditAIInvocation.mockResolvedValue('audit-1')
  })

  it('is written once there is an answer, and the answer names it', async () => {
    m.sendMessage.mockResolvedValue({ id: 'message-1', content: 'Answer' })
    const response = await send()
    expect(response.status).toBe(200)
    expect(m.auditAIInvocation).toHaveBeenCalledOnce()
    expect(m.sendMessage.mock.invocationCallOrder[0]).toBeLessThan(m.auditAIInvocation.mock.invocationCallOrder[0])
    expect(JSON.stringify(await response.json())).toContain('audit-1')
  })

  it('is not written when the assistant gave no answer', async () => {
    m.sendMessage.mockRejectedValue(new m.Unavailable('provider down'))
    const response = await send()
    expect(response.status).toBeGreaterThanOrEqual(500)
    expect(m.auditAIInvocation).not.toHaveBeenCalled()
  })
})
