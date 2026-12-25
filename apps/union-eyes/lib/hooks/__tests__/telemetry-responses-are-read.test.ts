import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * A browser keeps a request open, and its connection occupied, until the response body is read. A sender that ignores the answer
 * therefore leaves the page permanently "loading" for assistive technology checks and uses up the few connections a host allows.
 */
const app = resolve(__dirname, '../../..')
const sources = (dir: string): string[] => readdirSync(join(app, dir), { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name)
  if (entry.isDirectory()) return ['node_modules', '__tests__', '.next', 'api'].includes(entry.name) ? [] : sources(path)
  return /\.tsx?$/.test(entry.name) && !/\.(test|spec|d)\.tsx?$/.test(entry.name) ? [path] : []
})
const reads = /\.(?:text|json|blob|arrayBuffer|formData)\(\)|\.body\b/

/** The statement that starts at `void fetch(`, up to its closing semicolon at the same depth. */
function statement(text: string, start: number): string {
  let depth = 0
  for (let i = start; i < text.length; i++) {
    if ('([{'.includes(text[i]!)) depth++
    else if (')]}'.includes(text[i]!)) depth--
    else if (text[i] === ';' && depth === 0) return text.slice(start, i)
    if (depth < 0) return text.slice(start, i)
  }
  return text.slice(start)
}

describe('background requests', () => {
  const files = ['app', 'components', 'lib/hooks', 'hooks'].flatMap((dir) => { try { return sources(dir) } catch { return [] } })

  it('reads the answer of every request the page does not wait for', () => {
    const detached = files.flatMap((file) => {
      const text = readFileSync(join(app, file), 'utf8')
      return [...text.matchAll(/\bvoid fetch\(/g)].map((match) => ({ file, code: statement(text, match.index) }))
    })
    expect(detached.length).toBeGreaterThan(5)
    expect(detached.filter(({ code }) => !reads.test(code)).map(({ file }) => file)).toEqual([])
  })

  it('reads the answer of each pilot event', () => {
    expect(readFileSync(join(app, 'lib/hooks/use-pilot-tracking.ts'), 'utf8')).toMatch(/const response = await fetch\("\/api\/pilot\/events"[\s\S]+?await response\.text\(\)/)
  })
})
