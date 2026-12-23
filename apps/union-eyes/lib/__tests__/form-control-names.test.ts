// @vitest-environment node
/** UX-03: every field and drop-down has a name a screen reader can announce. A placeholder alone names text inputs only. */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const root = path.resolve(__dirname, '../..')
const CONTROLS = new Set(['select', 'input', 'textarea', 'SelectTrigger', 'Input', 'Textarea'])
/** These wrap their child in a label, or connect one to it (FormControl passes the generated id down). */
const NAMING_PARENTS = new Set(['label', 'Label', 'Field', 'FormControl'])
const NAMES = ['aria-label', 'aria-labelledby', 'title']

function sources(directory: string): string[] {
  return readdirSync(path.join(root, directory)).flatMap(name => {
    const relative = path.posix.join(directory, name)
    if (statSync(path.join(root, relative)).isDirectory()) return name === '__tests__' ? [] : sources(relative)
    return name.endsWith('.tsx') && !/\.(test|stories)\.tsx$/.test(name) ? [relative] : []
  })
}

export function unnamedControls(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const bare = (text: string) => text.replace(/^\{(.*)\}$/s, '$1')
  const labelled = new Set([...source.matchAll(/htmlFor=("[^"]+"|\{`[^`]+`\}|\{[^}]+\})/g)].map(match => bare(match[1])))
  const found: string[] = []
  const visit = (node: ts.Node, named: boolean) => {
    const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null
    let inside = named
    if (opening) {
      const tag = opening.tagName.getText()
      const attributes = new Map<string, string>()
      let spread = false
      for (const attribute of opening.attributes.properties) {
        if (ts.isJsxSpreadAttribute(attribute)) spread = true
        else attributes.set(attribute.name.getText(), attribute.initializer?.getText() ?? '')
      }
      const hidden = attributes.has('hidden') || /hidden|sr-only/.test(attributes.get('className') ?? '') || /hidden|submit|button/.test(attributes.get('type') ?? '')
      const text = tag !== 'select' && tag !== 'SelectTrigger' && attributes.has('placeholder')
      if (CONTROLS.has(tag) && !named && !spread && !hidden && !text && !NAMES.some(name => attributes.has(name))
        && !labelled.has(bare(attributes.get('id') ?? '')))
        found.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1} <${tag}>`)
      inside ||= NAMING_PARENTS.has(tag)
    }
    ts.forEachChild(node, child => visit(child, inside))
  }
  visit(tree, false)
  return found
}

describe('form control names', () => {
  it('recognizes named and unnamed controls', () => {
    const count = (jsx: string) => unnamedControls('sample.tsx', `const a = <div>${jsx}</div>`).length
    expect(count('<select><option>One</option></select>')).toBe(1)
    expect(count('<label>Kind</label><select />')).toBe(1)
    expect(count('<input type="date" />')).toBe(1)
    expect(count('<label htmlFor="kind">Kind</label><select id="kind" />')).toBe(0)
    expect(count('<label htmlFor={`k-${id}`}>Kind</label><select id={`k-${id}`} />')).toBe(0)
    expect(count('<label>Kind <select /></label><select aria-label="Kind" />')).toBe(0)
  })
  it('finds none unnamed in the product', () => {
    expect(['app', 'components'].flatMap(sources).flatMap(file => unnamedControls(file, readFileSync(path.join(root, file), 'utf8')))).toEqual([])
  }, 60_000)
})
