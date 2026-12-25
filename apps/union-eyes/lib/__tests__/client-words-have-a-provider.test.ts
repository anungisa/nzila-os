// @vitest-environment node
/**
 * `useTranslations` throws when nothing above it provides messages, and on the server that is a 500 for the whole page.
 * The root layout draws outside every provider, and the home page's provider carries only the navigation and the footer.
 * Component tests supply their own messages, so only following the imports shows this.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const root = path.resolve(__dirname, '../..')
const read = (file: string) => readFileSync(path.join(root, file), 'utf8')

function resolved(from: string, specifier: string): string | null {
  const base = specifier.startsWith('@/') ? specifier.slice(2) : specifier.startsWith('.') ? path.posix.join(path.posix.dirname(from), specifier) : null
  if (base === null) return null
  return ['', '.tsx', '.ts', '/index.tsx', '/index.ts'].map(end => base + end).find(file => existsSync(path.join(root, file)) && statSync(path.join(root, file)).isFile()) ?? null
}

function reachable(entry: string): string[] {
  const seen = new Set([entry])
  for (const file of seen) {
    if (!/\.tsx?$/.test(file)) continue
    for (const { fileName } of ts.preProcessFile(read(file)).importedFiles) {
      const next = resolved(file, fileName)
      if (next) seen.add(next)
    }
  }
  return [...seen].filter(file => /\.tsx?$/.test(file))
}

const namespaces = (file: string) => [...read(file).matchAll(/\buseTranslations\((?:'([^']*)'|"([^"]*)")?\)/g)].map(match => match[1] ?? match[2] ?? '')

describe('words a client component asks for', () => {
  it('nothing the root layout draws asks for words from a provider it does not have', () => {
    const files = reachable('app/layout.tsx')
    expect(files).toContain('components/pilot/demo-mode-overlay.tsx')
    expect(files.filter(file => namespaces(file).length > 0)).toEqual([])
  })

  it('the home page asks its browser catalog only for the navigation and the footer', () => {
    const asked = reachable('app/[locale]/page.tsx').flatMap(file => namespaces(file).map(namespace => ({ file, namespace })))
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.filter(({ namespace }) => !/^marketing\.(nav|footer)(\.|$)/.test(namespace))).toEqual([])
  })
})
