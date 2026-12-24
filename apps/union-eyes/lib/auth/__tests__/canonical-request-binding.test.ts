import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ enabled: vi.fn(), bind: vi.fn() }))
vi.mock('../canonical-bootstrap', () => ({ currentStateContextEnabled: m.enabled }))
vi.mock('../canonical-context', () => ({ withCanonicalApiContext: m.bind }))

import { withRequestBinding } from '../canonical-request-binding'

describe('withRequestBinding', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    m.enabled.mockReturnValue(true)
    m.bind.mockImplementation(async (operation: () => Promise<unknown>) => operation())
  })

  it('runs the whole handler inside one binding', async () => {
    let inside = false
    m.bind.mockImplementation(async (operation: () => Promise<unknown>) => { inside = true; try { return await operation() } finally { inside = false } })
    const handler = vi.fn(async () => inside)
    expect(await withRequestBinding(handler)).toBe(true)
    expect(m.bind).toHaveBeenCalledOnce()
    expect(handler).toHaveBeenCalledOnce()
  })

  it('leaves the refusal to the handler when no binding can be established', async () => {
    m.bind.mockRejectedValue(new Error('UNAUTHENTICATED'))
    const handler = vi.fn(async () => 401)
    expect(await withRequestBinding(handler)).toBe(401)
    expect(handler).toHaveBeenCalledOnce()
  })

  it('never runs a started handler twice, so a failure after a write cannot repeat it', async () => {
    m.bind.mockImplementation(async (operation: () => Promise<unknown>) => { await operation(); throw new Error('bridge retirement failed') })
    const handler = vi.fn(async () => 201)
    await expect(withRequestBinding(handler)).rejects.toThrow('bridge retirement failed')
    expect(handler).toHaveBeenCalledOnce()
  })

  it('does not bind outside the current-state runtime', async () => {
    m.enabled.mockReturnValue(false)
    expect(await withRequestBinding(async () => 'plain')).toBe('plain')
    expect(m.bind).not.toHaveBeenCalled()
  })
})
