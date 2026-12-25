/** Union Eyes documents link only to files that exist, and the trust-centre pages cite only files that exist. */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(__dirname, '../..')

const documents = execFileSync('git', ['ls-files', '--', 'apps/union-eyes/*.md', 'docs/union-eyes/*.md',
  // What a buyer receives.
  'docs/categories/stakeholders/commercial/*.md', 'docs/categories/stakeholders/buyers/*.md', 'docs/categories/stakeholders/public/*.md'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n')
  .filter((file) => file && existsSync(join(ROOT, file)))

/** Relative links of a document whose target does not exist. Code spans and code blocks are not links. */
export function deadLinks(file: string, text: string, exists: (path: string) => boolean = existsSync): string[] {
  const prose = text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '')
  return [...prose.matchAll(/\[[^\]]*\]\(\s*<?([^)\s>]+)>?[^)]*\)/g)]
    .map((match) => match[1]!)
    .filter((link) => !/^(?:[a-z]+:|#)/i.test(link))
    .filter((link) => {
      const target = decodeURIComponent(link.replace(/[#?].*$/, ''))
      if (!target) return false
      return !exists(target.startsWith('/') ? join(ROOT, target) : resolve(ROOT, dirname(file), target))
    })
}

describe('Union Eyes documents', () => {
  it('reads the documents', () => {
    expect(documents.length).toBeGreaterThan(100)
  })

  it('has no dead relative link', () => {
    const found = documents.map((file) => [file, deadLinks(file, readFileSync(join(ROOT, file), 'utf8'))] as const)
    expect(found.filter(([, links]) => links.length > 0)).toEqual([])
  })

  it('finds a dead link and ignores anchors, web links and code', () => {
    const text = '[a](./gone.md) [b](#here) [c](https://example.org) `[d](./code.md)`\n```\n[e](./block.md)\n```\n[f](./kept.md#part)'
    expect(deadLinks('docs/x.md', text, (path) => path.endsWith('kept.md'))).toEqual(['./gone.md'])
  })

  it('cites only existing files in the data-residency overview', () => {
    const page = readFileSync(join(ROOT, 'apps/union-eyes/docs/trust-center/DATA_RESIDENCY_AND_INFRASTRUCTURE_OVERVIEW.md'), 'utf8')
    const cited = [...page.matchAll(/`((?:apps|docs|infrastructure|packages|tooling|scripts|governance|ops)\/[^`*\s]+)`/g)].map((match) => match[1]!)
    expect(cited.length).toBeGreaterThan(0)
    // Trust-centre pages cite files from the repository root or from the application folder.
    expect(cited.filter((path) => !existsSync(join(ROOT, path)) && !existsSync(join(ROOT, 'apps/union-eyes', path)))).toEqual([])
  })
})
