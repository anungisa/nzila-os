import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const app = join(import.meta.dirname, '../..')
const routes = execFileSync('git', ['grep', '-lF', 'buildUnionEvidencePack(', '--', 'app', 'actions', 'services'], { cwd: app, encoding: 'utf8' })
  .trim().split('\n').filter((file) => !/__tests__|\.test\./.test(file))

/** A route's evidence shares the request's transaction or process. Started and left behind, it is lost when either ends.
 * This reads the source; evidence-settlement.test.ts proves when settlement finishes in each mode. */
describe('no route leaves its evidence promise behind', () => {
  it('covers the routes that seal evidence', () => expect(routes.length).toBeGreaterThan(10))
  it.each(routes)('%s waits for its evidence', (file) => {
    const calls = [...readFileSync(join(app, file), 'utf8').matchAll(/^(.*)buildUnionEvidencePack\(/gm)].map((match) => match[1]!.trim())
    expect(calls.length).toBeGreaterThan(0)
    for (const before of calls) expect(before).toMatch(/(?:await|return|await settleUnionEvidencePack\()$/)
  })
})
