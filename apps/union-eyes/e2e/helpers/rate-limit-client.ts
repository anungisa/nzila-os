import type { APIRequestContext, APIResponse } from '@playwright/test'

const VERBS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'fetch'] as const
const EDGE_REFUSALS = new Set(['API_RATE_LIMIT_EXCEEDED', 'AUTH_IP_RATE_LIMIT_EXCEEDED'])

/** How long the application asked this client to wait, or null when the answer is not its own edge limit. */
async function requestedWaitSeconds(response: APIResponse): Promise<number | null> {
  if (response.status() !== 429) return null
  const code = await response.json().then((body: { code?: string }) => body.code, () => undefined)
  const seconds = Number(response.headers()['retry-after'])
  return code && EDGE_REFUSALS.has(code) && seconds > 0 && seconds <= 60 ? seconds : null
}

/** Every fixture person shares one address, so quick journeys can reach the application's per-address limit. Wait as
 * long as the application asks and send the request again. The limit refuses before any handler runs, so nothing is
 * repeated. Specs about the limits themselves use the unwrapped client. */
export function honouringRateLimits(
  context: APIRequestContext,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): APIRequestContext {
  return new Proxy(context, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property, target)
      if (typeof value !== 'function') return value
      if (!(VERBS as readonly PropertyKey[]).includes(property)) return value.bind(target)
      return async (...args: unknown[]) => {
        for (let attempt = 1; ; attempt++) {
          const response = (await value.apply(target, args)) as APIResponse
          const seconds = attempt < 3 ? await requestedWaitSeconds(response) : null
          if (seconds === null) return response
          // Kept in the run's output: a journey that needed the wait must say so, including when the limiter itself is down.
          process.stderr.write(`[runtime journey] waited ${seconds} s for ${await response.text().catch(() => '429')}\n`)
          await wait(seconds * 1000 + 250)
        }
      }
    },
  })
}
