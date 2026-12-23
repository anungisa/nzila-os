// @vitest-environment node
/**
 * UX-01: words a person reads come from the message catalogs, so they exist in both languages.
 * A screen that takes its words from `screens.*` holds none of its own. Every other file is counted against a ceiling that may only fall.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { isStatusLine } from '../client/api-envelope'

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

/** Fields that a screen renders, wherever the array or object holding them is written, page metadata included. */
const SHOWN_FIELD = /^(title|description|desc|label|subtitle|heading|headline|message|body|text|summary|intro|kicker|framing|tooltip|placeholder|helperText|emptyMessage|caption)$/
/** Functions whose text argument reaches a person: a notice, the sentence of a failure, or an error a screen shows. */
const SPEAKS = /^(toast|alert|confirm|prompt|failureText|userFailureText|apiErrorMessage|apiErrorMessageFor|readApiError|readUserFailure|failureMessage|postJson|Error|set\w*(Error|Message|Note|Notice|Problem|Status))$/
/** Rules of a form: their last argument is the sentence shown beside the field. */
const FORM_RULE = /^(min|max|length|regex|refine|email|url|nonempty)$/
const LABEL_MAP = /(labels?|names?|titles?)$/i
/** A code, a path or a class name: compared or requested, never read. */
const VALUE = /^([a-z0-9]+(_[a-z0-9]+)+|[A-Z0-9]+(_[A-Z0-9]+)+|\/[\w/.-]*|[a-z]+(-[a-z0-9]+)+)$/
/** The product name that closes a page title. */
const PRODUCT_SUFFIX = / \| UnionEyes$/
const LANGUAGE_KEY = /^['"]?(en|fr)(-CA)?['"]?$/
const LANGUAGE_CHOICE = /\b(is)?(fr|french|locale|language|lang)\b/i

/** Reviewed: English that stays in a converted screen, by file, each with the reason. An entry that no longer matches fails the test. */
const REVIEWED: ReadonlyArray<{ file: string; reason: string; text: string[] }> = [
  { file: 'app/[locale]/calendar/page.tsx', reason: 'thrown and caught in the same function, which shows its own sentence', text: ['Calendars were refused', 'Events were refused'] },
  { file: 'app/[locale]/dashboard/admin/governance/governance-console.tsx', reason: 'thrown and caught in the same function, which shows a translated notice', text: ['Failed to load governance dashboard', 'Unexpected governance dashboard response', 'Failed to issue golden share', 'Failed to create reserved matter', 'Failed to record Class A vote', 'Failed to record Class B vote', 'Failed to create mission audit', 'Failed to record council election'] },
  { file: 'app/[locale]/dashboard/admin/ai-usage/page.tsx', reason: 'thrown and caught in the same function, which shows a translated notice', text: ['Failed to fetch AI usage data', 'Unexpected AI usage response'] },
  { file: 'components/organization/organization-members.tsx', reason: 'written to the log; the screen shows a translated failure', text: ['Unexpected members response', 'The member list is too long to load'] },
  { file: 'components/clause-library/clause-library-console.tsx', reason: 'caught by the action, which shows a translated notice', text: ['The clause could not be loaded', 'Failed to delete', 'Failed to add tag', 'Failed to remove tag'] },
  { file: 'components/documents/document-retention-policy.tsx', reason: 'the description stored with the default rule, not a label of the screen', text: ['Standard retention for general documents'] },
  { file: 'components/documents/document-template-manager.tsx', reason: 'the syntax of a template variable', text: ['{{variable_name}}'] },
  { file: 'components/documents/documents-console.tsx', reason: 'the name of a notice state, whose sentence comes from the catalog', text: ['saved', 'saved', 'saved', 'unauthorized', 'unauthorized'] },
  { file: 'components/monitoring/StatusPage.tsx', reason: 'caught without being read; the screen shows a translated failure', text: ['The status answer is not a system status'] },
  { file: 'components/knowledge-transfer/governance-timeline/governance-drift-timeline.tsx', reason: 'only its presence is used; the screen shows a translated failure', text: ['Failed to load governance timeline'] },
  { file: 'components/knowledge-transfer/continuity-health-panel.tsx', reason: 'only its presence is used; the screen shows a translated failure', text: ['Failed to fetch continuity report', 'Unexpected continuity report response'] },
  { file: 'components/knowledge-transfer/expertise-map/expertise-map.tsx', reason: 'only its presence is used; the screen shows a translated failure', text: ['Failed to load expertise map'] },
  { file: 'components/knowledge-transfer/heatmaps/continuity-heatmap.tsx', reason: 'only its presence is used; the screen shows a translated failure', text: ['Failed to load'] },
  { file: 'components/knowledge-transfer/continuity-simulation-workspace.tsx', reason: 'caught without being read; the screen shows a translated failure', text: ['Failed to load propagation data', 'Failed to load propagation data'] },
  { file: 'components/knowledge-transfer/topic-graph/topic-graph-viz.tsx', reason: 'only its presence is used; the screen shows a translated failure', text: ['Failed to load topic graph'] },
]

/** Text a screen says from its logic rather than its markup. Applied to the screens that use the catalogs only. */
export function textInLogic(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: string[] = []
  /** The literals an expression can turn into; a choice made on the language holds both languages and is left alone. */
  const said = (node: ts.Node | undefined): void => {
    if (!node) return
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isJsxExpression(node)) return said(node.expression)
    if (ts.isConditionalExpression(node)) {
      if (LANGUAGE_CHOICE.test(node.condition.getText())) return
      said(node.whenTrue)
      return said(node.whenFalse)
    }
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.PlusToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(node.operatorToken.kind)) {
      if (node.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) said(node.left)
      return said(node.right)
    }
    const text = ts.isStringLiteralLike(node) ? node.text : ts.isTemplateExpression(node) ? [node.head.text, ...node.templateSpans.map(span => span.literal.text)].join('{}') : ''
    if (reads(text.replace(PRODUCT_SUFFIX, '')) && !VALUE.test(text) && !isStatusLine(text.replace(/\{\}/g, '500'))) found.push(`${file} ${text.trim().replace(/\s+/g, ' ')}`)
  }
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) && LANGUAGE_KEY.test(node.name.getText())) return
    if (ts.isPropertyAssignment(node) && SHOWN_FIELD.test(node.name.getText())) said(node.initializer)
    if (ts.isVariableDeclaration(node) && LABEL_MAP.test(node.name.getText()) && node.initializer) {
      const map = ts.isAsExpression(node.initializer) ? node.initializer.expression : node.initializer
      if (ts.isObjectLiteralExpression(map)) for (const entry of map.properties) if (ts.isPropertyAssignment(entry) && !LANGUAGE_KEY.test(entry.name.getText())) said(entry.initializer)
    }
    if (ts.isJsxAttribute(node) && READ_ATTRIBUTES.test(node.name.getText()) && node.initializer && ts.isJsxExpression(node.initializer)) said(node.initializer)
    if (ts.isJsxExpression(node) && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) said(node)
    if ((ts.isCallExpression(node) || ts.isNewExpression(node)) && node.arguments) {
      const callee = ts.isPropertyAccessExpression(node.expression) ? node.expression : null
      const name = callee ? callee.name.text : node.expression.getText()
      if (SPEAKS.test(name) || callee?.expression.getText() === 'toast') node.arguments.forEach(said)
      if (callee && FORM_RULE.test(name) && node.arguments.length > 0) said(node.arguments[node.arguments.length - 1])
      if (/^(tx|tScreen)$/.test(name) && node.arguments[1] && ts.isObjectLiteralExpression(node.arguments[1])) {
        for (const argument of node.arguments[1].properties) if (ts.isPropertyAssignment(argument)) said(argument.initializer)
      }
    }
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

  it('a screen that uses the catalogs says nothing of its own from its logic either: notices, failures, lists and page titles', () => {
    const allowed = REVIEWED.flatMap(({ file, text }) => text.map(sentence => `${file} ${sentence}`))
    const found = converted.filter(({ file }) => !BOTH_LANGUAGES_BESIDE.has(file)).flatMap(({ file, source }) => textInLogic(file, source))
    expect(found.sort()).toEqual(allowed.sort())
    expect(REVIEWED.every(({ reason }) => reason.length > 10)).toBe(true)
  })

  it('the words still written into the source elsewhere only become fewer', () => {
    const rest = files.filter(({ source }) => !source.includes("('screens.")).flatMap(({ file, source }) => hardCodedText(file, source))
    expect(rest.length).toBeLessThanOrEqual(CEILING)
  })

  it('finds words in text and in attributes, and leaves names, code and values alone', () => {
    const source = '<div title="Open the file"><p>Save changes</p><code>npm run</code><b>{value}</b><i>UnionEyes</i><img alt="" /></div>'
    expect(hardCodedText('x.tsx', source)).toEqual(['x.tsx:1 Open the file', 'x.tsx:1 Save changes'])
  })

  it('finds words in notices, failures, lists, form rules and page titles', () => {
    const source = `
      export const metadata = { title: 'Page title' }
      const cards = [{ title: 'Card title', description: wide ? 'Wide text' : 'Narrow text', id: 'Not shown' }]
      const statusLabels = { open: 'Still open' }
      const schema = z.object({ name: z.string().min(1, 'Name is required') })
      failureText(error, 'Upload failed'); readApiError(response, \`Save failed (\${code})\`); toast.error('Try again')
      setError(message || 'No answer'); throw new Error('The file could not be opened.')
      const view = <p title={open ? 'Close it' : tx('open')}>{count} {count === 1 ? 'day' : 'days'} {tx('by', { who: name || 'nobody' })}</p>`
    expect(textInLogic('x.tsx', source).map(text => text.replace('x.tsx ', ''))).toEqual([
      'Page title', 'Card title', 'Wide text', 'Narrow text', 'Still open', 'Name is required', 'Upload failed', 'Save failed ({})', 'Try again',
      'No answer', 'The file could not be opened.', 'Close it', 'day', 'days', 'nobody',
    ])
  })

  it('leaves catalog words, codes, log text, status lines and text already in both languages alone', () => {
    const source = `
      toast({ title: tx('saved'), variant: 'destructive' }); logger.error('Load failed', error); setNotice('list_unavailable')
      setError(french ? 'Saisissez un titre.' : 'Enter a title.'); readApiError(response, \`Request failed with status \${code}\`)
      const copy = { en: { title: 'Open' }, fr: { title: 'Ouvrir' } }
      fetch('/api/items', { body: JSON.stringify({ status: 'Archived' }) })`
    expect(textInLogic('x.tsx', source)).toEqual([])
  })
})
