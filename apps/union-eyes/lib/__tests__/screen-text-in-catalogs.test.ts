// @vitest-environment node
/**
 * UX-01: words a person reads come from the message catalogs, so they exist in both languages.
 * A screen that takes its words from `screens.*` holds none of its own. Every other file is counted against a ceiling that may only fall.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const root = path.resolve(__dirname, '../..')
const READ_ATTRIBUTES = /^(placeholder|title|aria-label|label|alt|description|subtitle|heading|message|emptyMessage|helperText|tooltip)$/
/** Lower it when a screen is converted; never raise it. */
const CEILING = 1316
/** Their headline is written side by side in both languages, broken over two lines. */
const BOTH_LANGUAGES_BESIDE = new Set(['app/[locale]/(marketing)/institutional-continuity/page.tsx', 'app/[locale]/(marketing)/organizational-continuity/page.tsx'])
/** Names and samples that are the same in every language. */
const SAME_EVERYWHERE = /^(UnionEyes|Nzila Ventures|English|Français|PIPEDA|OCI|GET|POST|SHA-256|UE|CSV|PDF|JSON)\b/

function sources(directory: string): string[] {
  return readdirSync(path.join(root, directory)).flatMap(name => {
    const relative = path.posix.join(directory, name)
    if (statSync(path.join(root, relative)).isDirectory()) return name === '__tests__' || relative === 'app/api' ? [] : sources(relative)
    return name.endsWith('.tsx') && !/\.(test|stories)\.tsx$/.test(name) ? [relative] : []
  })
}

const reads = (text: string) => {
  const words = text.replace(/&\w+;|&#\d+;/g, ' ').trim()
  return /[A-Za-zÀ-ÿ]{2,}/.test(words.replace(/\S+@\S+|https?:\S+/g, '')) && !SAME_EVERYWHERE.test(words)
}

export function hardCodedText(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: string[] = []
  const note = (node: ts.Node, text: string) => found.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${text.trim().replace(/\s+/g, ' ').slice(0, 60)}`)
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node) && reads(node.text)) {
      const parent = ts.isJsxElement(node.parent) ? node.parent.openingElement.tagName.getText() : ''
      if (!/^(code|pre|style|script|kbd)$/.test(parent)) note(node, node.text)
    }
    if (ts.isJsxAttribute(node) && READ_ATTRIBUTES.test(node.name.getText()) && node.initializer && ts.isStringLiteral(node.initializer) && reads(node.initializer.text)) note(node, node.initializer.text)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return found
}

describe('words on a screen', () => {
  const files = ['app', 'components'].flatMap(sources).map(file => ({ file, source: readFileSync(path.join(root, file), 'utf8') }))
  const converted = files.filter(({ source }) => source.includes("('screens."))

  it('a screen that uses the catalogs holds no words of its own', () => {
    expect(converted.length).toBeGreaterThan(100)
    const found = converted.flatMap(({ file, source }) => hardCodedText(file, source).map(text => ({ file, text })))
    expect(found.filter(({ file }) => !BOTH_LANGUAGES_BESIDE.has(file)).map(({ text }) => text)).toEqual([])
    expect(found).toHaveLength(8)
  })

  it('the words still written into the source elsewhere only become fewer', () => {
    const rest = files.filter(({ source }) => !source.includes("('screens.")).flatMap(({ file, source }) => hardCodedText(file, source))
    expect(rest.length).toBeLessThanOrEqual(CEILING)
  })

  it('finds words in text and in attributes, and leaves names, code and values alone', () => {
    const source = '<div title="Open the file"><p>Save changes</p><code>npm run</code><b>{value}</b><i>UnionEyes</i><img alt="" /></div>'
    expect(hardCodedText('x.tsx', source)).toEqual(['x.tsx:1 Open the file', 'x.tsx:1 Save changes'])
  })
})
