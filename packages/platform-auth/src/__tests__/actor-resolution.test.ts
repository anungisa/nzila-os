import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ACTOR_RESOLUTION_TTL_MS, forgetActorResolutions, resolveActorOnce, withActorResolution, withoutActorResolution,
} from '../actor-resolution'

afterEach(() => vi.useRealTimers())

describe('per-request actor resolution', () => {
  it('asks once per credential inside a request and every time outside one', async () => {
    const resolve = vi.fn(async () => ({ userId: 'u' }))
    await resolveActorOnce('session:a', resolve)
    await resolveActorOnce('session:a', resolve)
    expect(resolve).toHaveBeenCalledTimes(2)
    await withActorResolution(async () => {
      await Promise.all([resolveActorOnce('session:a', resolve), resolveActorOnce('session:a', resolve)])
      await resolveActorOnce('session:b', resolve)
    })
    expect(resolve).toHaveBeenCalledTimes(4)
  })

  it('shares nothing between two requests, even at the same time', async () => {
    const answer = (userId: string) => withActorResolution(async () => {
      await Promise.resolve()
      return resolveActorOnce('session:same', async () => ({ userId }))
    })
    expect(await Promise.all([answer('first'), answer('second')])).toEqual([{ userId: 'first' }, { userId: 'second' }])
  })

  it('never remembers a refusal or a failure', async () => {
    const refused = vi.fn(async () => null)
    const failed = vi.fn(async () => { throw new Error('unavailable') })
    const anonymous = vi.fn(async () => ({ userId: null }))
    await withActorResolution(async () => {
      await resolveActorOnce('r', refused); await resolveActorOnce('r', refused)
      await expect(resolveActorOnce('f', failed)).rejects.toThrow('unavailable')
      await expect(resolveActorOnce('f', failed)).rejects.toThrow('unavailable')
      const signedIn = (value: { userId: string | null }) => value.userId !== null
      await resolveActorOnce('a', anonymous, signedIn); await resolveActorOnce('a', anonymous, signedIn)
    })
    for (const call of [refused, failed, anonymous]) expect(call).toHaveBeenCalledTimes(2)
  })

  it('answers live inside a principal transaction, whose session change also clears the request', async () => {
    const resolve = vi.fn(async () => ({ userId: 'u' }))
    await withActorResolution(async () => {
      await resolveActorOnce('s', resolve)
      await withoutActorResolution(() => resolveActorOnce('s', resolve))
      expect(resolve).toHaveBeenCalledTimes(2)
      await resolveActorOnce('s', resolve)
      expect(resolve).toHaveBeenCalledTimes(2)
      await withoutActorResolution(async () => forgetActorResolutions())
      await resolveActorOnce('s', resolve); await resolveActorOnce('s', resolve)
      expect(resolve).toHaveBeenCalledTimes(4)
    })
  })

  it('keeps one deadline for answers built from other answers', async () => {
    vi.useFakeTimers()
    const session = vi.fn(async () => 'session')
    const actor = vi.fn(async () => ({ from: await resolveActorOnce('session', session) }))
    await withActorResolution(async () => {
      await resolveActorOnce('session', session)
      vi.advanceTimersByTime(ACTOR_RESOLUTION_TTL_MS - 1)
      await resolveActorOnce('auth', actor)
      expect(session).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(1)
      await resolveActorOnce('auth', actor)
    })
    expect(session).toHaveBeenCalledTimes(2)
    expect(actor).toHaveBeenCalledTimes(2)
  })

  it('remembers nothing more once the request changed a session, including a lookup already under way', async () => {
    let release = () => {}
    const slow = vi.fn(() => new Promise<string>((resolve) => { release = () => resolve('old') }))
    const live = vi.fn(async () => 'new')
    await withActorResolution(async () => {
      const racing = resolveActorOnce('s', slow)
      forgetActorResolutions()
      release(); await racing
      await resolveActorOnce('s', live)
      await withActorResolution(() => resolveActorOnce('s', live))
    })
    expect(live).toHaveBeenCalledTimes(2)
  })

  it('asks again after the time limit and in detached work', async () => {
    vi.useFakeTimers()
    const resolve = vi.fn(async () => ({ userId: 'u' }))
    let detached: () => Promise<unknown> = async () => undefined
    await withActorResolution(async () => {
      await resolveActorOnce('s', resolve)
      vi.advanceTimersByTime(ACTOR_RESOLUTION_TTL_MS)
      await resolveActorOnce('s', resolve)
      expect(resolve).toHaveBeenCalledTimes(2)
      const { AsyncResource } = await import('node:async_hooks')
      detached = AsyncResource.bind(() => resolveActorOnce('s', resolve))
    })
    await detached(); await detached()
    expect(resolve).toHaveBeenCalledTimes(4)
  })
})
