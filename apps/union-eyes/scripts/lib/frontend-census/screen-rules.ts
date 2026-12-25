/**
 * What a served screen may not do to the person reading it. Pure: the findings come from one file's source text.
 *
 * Each of these renders without an error and passes a unit test written in English with a mouse, so nothing else reports it:
 *   - UNNAMED_BUTTON: a button or link with no text, `aria-label`, `aria-labelledby` or `title` (an icon alone): a screen reader announces "button".
 *   - UNNAMED_INPUT: a field with none of those and no `<label>` around it or pointing at its `id`. A placeholder is not a name: it goes when a person types.
 *   - HIDDEN_FILE_INPUT: a file field that is `display: none`, so it takes no focus, whose ref nothing clicks: a control that opens it is judged by CLICK_ONLY like any other.
 *   - CLICK_ONLY: an `onClick` on a card, row or other plain element, with no role and key handler of its own and no control inside that does the same.
 *   - RAW_FAILURE_TEXT: a refusal shown in the words the server sent, which are English (lib/client/api-envelope.ts): `readApiError`, `apiErrorMessage`, `apiErrorMessageFor`,
 *     `failureText`, or the `message` of a caught error. `readApiFailure` with `userFailureText` words it in the reader's language.
 *   - RAW_CODE: a stored code shown as it is stored (`{item.status}`) or with its underscores turned into spaces, which is English in every language. Look the value up in the catalog; spelling out a code
 *     the catalog does not know (`labels[code] ?? humanize(code)`) is the one use that is not a finding.
 *   - EXACT_LOCALE: `locale === 'fr'`. The addresses carry `fr-CA`, so the comparison is never true.
 *   - ENGLISH_LITERAL: words in the source that are shown in every language: text, a text attribute, or a `label`/`title`/… of an object.
 *   - LOW_CONTRAST: white text on a palette shade it does not reach 4.5:1 against (WCAG 1.4.3), as `bg-green-600`, or text in a palette colour that does not read on what the
 *     file puts behind it, as `text-gray-400` on white (text-contrast.ts). The next darker shade does.
 *   - NESTED_CONTROL: a link or button drawn inside another, as `<Button><Link>` without `asChild`: a screen reader announces one of them, and a keyboard stops twice.
 *   - SCROLL_NO_FOCUS: a plain box that scrolls (`overflow-auto`) and takes no focus: a keyboard cannot move what it holds. `ScrollRegion` (components/ui) can be focused while it scrolls.
 *   - BLOCK_IN_PARAGRAPH: a block (`div`, a list, a table, `Skeleton`) inside a paragraph. The browser ends the paragraph before it, so the page is no longer what the server sent
 *     and React throws it away and draws it again (error 418). `CardDescription` and the dialog descriptions are paragraphs. Use a `span`, or a `div` around both.
 * Primitives (components/ui) are not read. A site that is right as written is accepted by name, with the reason, in ACCEPTED of scripts/runtime/screen-rules-census.ts.
 */
import ts from 'typescript'
import { lowTextContrast, type Palette } from './text-contrast'

export type ScreenRuleKind = 'UNNAMED_BUTTON' | 'UNNAMED_INPUT' | 'HIDDEN_FILE_INPUT' | 'CLICK_ONLY' | 'RAW_FAILURE_TEXT' | 'RAW_CODE' | 'EXACT_LOCALE' | 'ENGLISH_LITERAL' | 'LOW_CONTRAST' | 'NESTED_CONTROL' | 'SCROLL_NO_FOCUS' | 'BLOCK_IN_PARAGRAPH'

export interface ScreenProblem {
  kind: ScreenRuleKind
  line: number
  text: string
}

const FIELD = /^(?:input|Input|textarea|Textarea|select|SelectTrigger|Checkbox|Switch)$/
const PRESSED = /^(?:button|Button|a|Link|motion\.(?:button|a))$/
/** Drawn as a button or a link unless `asChild` hands that to what is inside. */
const HOLDS_NO_CONTROL = /^(?:button|Button|a|Link|summary|motion\.(?:button|a)|SelectTrigger|DropdownMenuItem|\w+Trigger)$/
const PARAGRAPH = /^(?:p|CardDescription|DialogDescription|AlertDialogDescription|SheetDescription|FormDescription|FormMessage)$/
const BLOCK = /^(?:div|p|ul|ol|dl|table|h[1-6]|section|article|form|fieldset|pre|hr|blockquote|Skeleton|Card|CardDescription|Alert|AlertDescription|Progress|Separator|Table)$/
const LABELLING = /^(?:label|Label|FormControl|FormItem)$/
const PLAIN = /^(?:div|span|li|ul|p|td|tr|section|article|TableRow|TableCell|Card|CardContent|CardHeader|Badge|motion\.(?:div|li|span|tr|section|article))$/
/** A property that holds one of a fixed set of codes: `item.status`, `event.eventType`, `receipt.reasonCode`. */
const CODE_PROPERTY = /^(?:status|state|type|kind|priority|severity|urgency|role|category|level|decision|outcome|visibility|sensitivity|privacy|\w+(?:Status|State|Type|Kind|Priority|Severity|Urgency|Role|Category|Level|Decision|Outcome|ReasonCode|Visibility|Sensitivity)|reasonCode|privacyLabel)$/
/** An object of words, not a record: `copy.status` is what the screen calls the column. */
const WORDS_OBJECT = /^(?:copy|t|l|of|labels|text|words|messages|errors|COPY|\w+(?:Copy|Labels|Words|Text|Cue))(?=[.?![]|$)/
const RAW_HELPERS = new Set(['readApiError', 'apiErrorMessage', 'apiErrorMessageFor', 'failureText'])
const FAILURE_NAME = /^(?:e|ex|err|error|problem|failure|reason|cause|\w+(?:Error|Failure))$/

/** The lightest shade of each palette colour that white text reads on at 4.5:1. */
const WHITE_READS_FROM: Readonly<Record<string, number>> = {
  slate: 500, gray: 500, zinc: 500, neutral: 500, stone: 500, red: 600, orange: 700, amber: 700, yellow: 700, lime: 700, green: 700, emerald: 700, teal: 700, cyan: 700, sky: 700,
  blue: 600, indigo: 600, violet: 600, purple: 600, fuchsia: 600, pink: 600, rose: 600,
}
const WHITE_TEXT = /(?<![\w:-])text-white(?![\w/])/

/** The shades in one class list that its white text does not read on. A tint (`bg-green-500/10`), a `hover:` and a `dark:` shade are other states. */
export function lowContrastShades(classes: string, whiteText = WHITE_TEXT.test(classes)): string[] {
  if (!whiteText) return []
  return [...classes.matchAll(/(?<![\w:-])bg-([a-z]+)-(\d{2,3})(?![\w/])/g)].filter(([, hue, shade]) => Number(shade) < (WHITE_READS_FROM[hue] ?? 0)).map(([shade]) => shade)
}

const TEXT_ATTRIBUTES = new Set(['title', 'placeholder', 'aria-label', 'alt', 'label', 'description', 'message', 'emptyMessage', 'heading', 'subtitle', 'text', 'helperText', 'confirmLabel', 'cancelLabel'])
const TEXT_PROPERTIES = new Set(['label', 'title', 'description', 'message', 'emptyState', 'question', 'text', 'heading', 'subtitle', 'body', 'hint', 'placeholder', 'summary'])
/** Names, addresses, product and format names, and text that is an example of code: the same in every language. */
const NOT_WORDS = /^(?:[\w.+-]+@[\w.-]+|(?:[\w-]+\.)+[a-z]{2,}(?:, (?:[\w-]+\.)+[a-z]{2,})*|(?:GET|POST|PUT|PATCH|DELETE) \/\S*|(?:pnpm|npm|curl) .*|UnionEyes\.?|Union Eyes|Nzila(?: \w+)*|Français|English|Description \*)$/

type Element = ts.JsxOpeningElement | ts.JsxSelfClosingElement

const isWords = (text: string): boolean => {
  const shown = text.replace(/&\w+;/g, ' ').trim()
  return /[A-Za-z]{3,}/.test(shown) && /[a-z]/.test(shown) && !/^[a-z0-9_.\-/:]+$/.test(shown) && !/^(?:https?:|\/|#|@)/.test(shown) && !NOT_WORDS.test(shown)
}

/** An attribute's value as text: the string it holds, or the source of its expression. */
function attributesOf(element: Element): { values: Map<string, string>; spread: boolean } {
  const values = new Map<string, string>()
  let spread = false
  for (const attribute of element.attributes.properties) {
    if (ts.isJsxSpreadAttribute(attribute)) {
      spread = true
      continue
    }
    const { initializer } = attribute
    values.set(attribute.name.getText(), !initializer ? 'true' : ts.isStringLiteral(initializer) ? initializer.text : ts.isJsxExpression(initializer) ? initializer.expression?.getText() ?? '' : initializer.getText())
  }
  return { values, spread }
}

const isNamed = (values: Map<string, string>): boolean => ['aria-label', 'aria-labelledby', 'title'].some((name) => (values.get(name) ?? '') !== '')

/** Whether an element has anything to announce: text, an expression, a hidden label, a named icon or image. */
function hasText(node: ts.JsxElement | ts.JsxFragment): boolean {
  return node.children.some((child) => {
    if (ts.isJsxText(child)) return child.text.trim() !== ''
    if (ts.isJsxExpression(child)) return !!child.expression && saysSomething(child.expression)
    if (ts.isJsxSelfClosingElement(child)) {
      const { values } = attributesOf(child)
      return isNamed(values) || (values.get('alt') ?? '') !== '' || !/^(?:[A-Z]\w*|svg|img|span|div|i|br)$/.test(child.tagName.getText())
    }
    if (ts.isJsxElement(child)) return /sr-only/.test(attributesOf(child.openingElement).values.get('className') ?? '') || hasText(child)
    return ts.isJsxFragment(child) && hasText(child)
  })
}

/** Whether an expression child can be words: anything but a choice between icons. */
function saysSomething(expression: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(expression)) return saysSomething(expression.expression)
  if (ts.isConditionalExpression(expression)) return saysSomething(expression.whenTrue) && saysSomething(expression.whenFalse)
  if (ts.isBinaryExpression(expression) && expression.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return false
  if (ts.isJsxSelfClosingElement(expression)) return isNamed(attributesOf(expression).values)
  if (ts.isJsxElement(expression) || ts.isJsxFragment(expression)) return hasText(expression)
  return true
}

/** Whether a `<label>` is around the field: one written there, or one a component of the same file draws around its children (`<Field label=…><input/></Field>`). */
function insideLabel(node: ts.Node, wrappers: ReadonlySet<string>): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (!ts.isJsxElement(parent)) continue
    const tag = parent.openingElement.tagName.getText()
    if (LABELLING.test(tag) || (wrappers.has(tag) && attributesOf(parent.openingElement).values.has('label'))) return true
  }
  return false
}

/** The components of a file that put their children inside a `<label>`. */
function labelWrappers(source: ts.SourceFile): ReadonlySet<string> {
  const found = new Set<string>()
  const visit = (node: ts.Node, component: string | null): void => {
    const name = ts.isFunctionDeclaration(node) ? node.name?.text ?? null : component
    if (component && ts.isJsxElement(node) && LABELLING.test(node.openingElement.tagName.getText()) && /\{\s*children\s*\}/.test(node.getText())) found.add(component)
    ts.forEachChild(node, (child) => visit(child, name))
  }
  visit(source, null)
  return found
}

/** The functions a handler calls, without the event's own methods: `onNavigate`, `setSelected`, `router.push`. */
function calledBy(handler: string): string[] {
  return [...handler.matchAll(/([A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*)\??\.?\(/g)]
    .map((match) => match[1].replace(/\?/g, ''))
    .filter((name) => !/(?:stopPropagation|preventDefault)$/.test(name) && !/^(?:if|String|Number|Boolean|void)$/.test(name))
}

/** Whether a real control inside `element` does what its own click does: calls one of the same functions, or is a link where the click navigates. */
function repeatedInside(element: Element, handler: string): boolean {
  if (!ts.isJsxOpeningElement(element)) return false
  const calls = calledBy(handler)
  // A handler passed by name (`onClick={toggle}`) is compared by that name.
  // One passed on a condition (`selecting ? onSelect : undefined`) is compared by the name in the branch.
  const chosen = [...handler.matchAll(/[?:]\s*([A-Za-z_$][\w$]*)/g)].map((match) => match[1]).filter((name) => name !== 'undefined' && name !== 'null')
  const names = calls.length ? calls : chosen.length ? chosen : [handler.trim()]
  const navigates = names.some((name) => /router\.push$/.test(name))
  let found = false
  const visit = (node: ts.Node): void => {
    if (found) return
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node !== element) {
      const tag = node.tagName.getText()
      if (/^(?:button|Button|a|Link|DropdownMenuItem|input|Checkbox)$/.test(tag)) {
        const { values } = attributesOf(node)
        const inner = `${values.get('onClick') ?? ''} ${values.get('onChange') ?? ''} ${values.get('onCheckedChange') ?? ''}`
        if (names.some((name) => inner.includes(name)) || (navigates && values.has('href'))) found = tag !== 'DropdownMenuItem'
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(element.parent)
  return found
}

const NAMES_A_LANGUAGE = /\b(?:locale|language|lang|fr|isFr|french|isFrench|uiLocale|isEnglish|en)\b|\bfr['"-]/i

/** Whether the file declares the same words again in French: `pillars` beside `pillarsFr`, `frPillars` or `PILLARS_FR`. */
function hasFrenchTwin(name: string, declared: ReadonlySet<string>): boolean {
  const capital = name[0].toUpperCase() + name.slice(1)
  return [`fr${capital}`, `french${capital}`, `${name}Fr`, `${name}FR`, `${name}French`, `FR_${name}`, `${name}_FR`, name.replace(/^EN_/, 'FR_'), name.replace(/_EN$/, '_FR')].some((twin) => twin !== name && declared.has(twin))
}

/** Whether a literal is one language's side of a choice the code makes: a branch on the locale, an `en`/`fr` property, a table of words by language. */
function inLanguageBranch(node: ts.Node, declared: ReadonlySet<string>): boolean {
  for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isConditionalExpression(parent) && parent.condition !== child && NAMES_A_LANGUAGE.test(parent.condition.getText())) return true
    if (ts.isIfStatement(parent) && parent.expression !== child && NAMES_A_LANGUAGE.test(parent.expression.getText())) return true
    if (ts.isPropertyAssignment(parent) && /^['"]?(?:en|fr|it|pt|en-CA|fr-CA)['"]?$/.test(parent.name.getText())) return true
    if (ts.isVariableDeclaration(parent) && (/^(?:en|fr|it|pt|english|french)(?:[A-Z_]\w*)?$|(?:^|_)(?:EN|FR|IT|PT)(?:_|$)|(?:En|Fr|It|Pt|EnCA|FrCA)$/.test(parent.name.getText()) || hasFrenchTwin(parent.name.getText(), declared))) return true
    // Structured data for search engines is not shown on the screen.
    if (ts.isObjectLiteralExpression(parent) && parent.properties.some((property) => property.name?.getText().replace(/['"]/g, '') === '@type')) return true
    if ((ts.isFunctionDeclaration(parent) || ts.isMethodDeclaration(parent)) && parent.name && /(?:English|French|Italian|Portuguese)|(?:En|Fr|It|Pt)$/.test(parent.name.getText())) return true
    // The English that follows `if (french) return …` in the same block.
    if (ts.isBlock(parent)) {
      const before = parent.statements.slice(0, parent.statements.indexOf(child as ts.Statement))
      if (before.some((statement) => ts.isIfStatement(statement) && NAMES_A_LANGUAGE.test(statement.expression.getText()) && /\breturn\b/.test(statement.thenStatement.getText()))) return true
    }
  }
  return false
}

/** A screen's source: not a primitive, not a test, and not a document drawn for a file (those are judged by lib/__tests__/bilingual-output-census.test.ts). */
export function isScreenSource(file: string): boolean {
  return /\.tsx?$/.test(file) && !/(?:^|\/)components\/ui\//.test(file) && !/\.(?:test|spec|stories|d)\./.test(file)
}

export function findScreenProblems(file: string, text: string, palette: Palette = new Map()): ScreenProblem[] {
  if (!isScreenSource(file) || /from ['"]@react-pdf\/renderer['"]/.test(text)) return []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const found: ScreenProblem[] = []
  const add = (node: ts.Node, kind: ScreenRuleKind, shown: string = node.getText()): void => {
    found.push({ kind, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, text: shown.replace(/\s+/g, ' ').trim().slice(0, 120) })
  }

  const labelled = new Set<string>()
  const wrappers = labelWrappers(source)
  const declared = new Set<string>()
  const spellers = new Set(['human', 'humanize', 'humanizeCode', 'titleCase', 'codeWords'])
  const pickers = new Set([...source.text.matchAll(/(\w+)\.current\?*\.click\(\)/g)].map((match) => match[1]))
  const collect = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)) {
      const name = node.name?.getText() ?? ''
      declared.add(name)
      const body = ts.isFunctionDeclaration(node) ? node : node.initializer && ts.isArrowFunction(node.initializer) && !ts.isBlock(node.initializer.body) ? node.initializer : null
      if (body && spellsOut(body)) spellers.add(name)
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const { values } = attributesOf(node)
      const target = values.get('htmlFor')
      if (target) labelled.add(target)
    }
    ts.forEachChild(node, collect)
  }
  collect(source)
  if (palette.size) for (const low of lowTextContrast(source, palette)) add(low.node, 'LOW_CONTRAST', `text-${low.shade} on ${low.behind} is ${low.ratio.toFixed(2)}:1${low.use ? `, text-${low.use} reads` : ''}`)

  const insideSpeller = (node: ts.Node): boolean => {
    for (let parent = node.parent; parent; parent = parent.parent) if ((ts.isVariableDeclaration(parent) || ts.isFunctionDeclaration(parent)) && spellers.has(parent.name?.getText() ?? '')) return true
    return false
  }

  /** Whether another button or link is drawn around it. What an attribute holds (`icon={…}`) is drawn wherever that component puts it. */
  const insideControl = (node: Element): boolean => {
    for (let parent = ts.isJsxOpeningElement(node) ? node.parent.parent : node.parent; parent; parent = parent.parent) {
      if (ts.isJsxAttribute(parent)) return false
      if (ts.isJsxElement(parent) && HOLDS_NO_CONTROL.test(parent.openingElement.tagName.getText()) && !attributesOf(parent.openingElement).values.has('asChild')) return true
    }
    return false
  }

  /** Whether a paragraph is drawn around it, with no block of its own in between (that one is the finding). */
  const insideParagraph = (node: Element): boolean => {
    for (let parent = ts.isJsxOpeningElement(node) ? node.parent.parent : node.parent; parent; parent = parent.parent) {
      if (ts.isJsxAttribute(parent)) return false
      if (!ts.isJsxElement(parent)) continue
      const tag = parent.openingElement.tagName.getText()
      if (PARAGRAPH.test(tag)) return !attributesOf(parent.openingElement).values.has('asChild')
      if (BLOCK.test(tag)) return false
    }
    return false
  }

  const element = (node: Element): void => {
    const tag = node.tagName.getText()
    const { values, spread } = attributesOf(node)
    const named = isNamed(values)
    if (FIELD.test(tag) && !spread && values.get('type') !== 'hidden' && !named && !labelled.has(values.get('id') ?? '\u0000') && !insideLabel(node, wrappers)) add(node, 'UNNAMED_INPUT')
    if (PRESSED.test(tag) && !spread && !named && !values.has('asChild')) {
      const whole = ts.isJsxOpeningElement(node) ? (node.parent as ts.JsxElement) : null
      if (!whole || !hasText(whole)) add(node, 'UNNAMED_BUTTON', node.parent.getText())
    }
    if (tag === 'input' && values.get('type') === 'file' && /(?:^|\s)hidden(?:\s|$)/.test(values.get('className') ?? '') && !pickers.has(values.get('ref') ?? '')) add(node, 'HIDDEN_FILE_INPUT')
    // The filled badge draws white text without saying so in the class; a text colour of its own replaces it.
    const classes = values.get('className') ?? ''
    if (tag === 'Badge' && /^(?:default|destructive|)$/.test(values.get('variant') ?? '') && !/(?<![\w:-])text-[a-z]+(?:-\d|(?![\w-]))/.test(classes.replace(/text-(?:xs|sm|base|lg|xl)\b/g, '')) && lowContrastShades(classes, true).length) add(node, 'LOW_CONTRAST')
    if (/^(?:div|pre|section|ul|main)$/.test(tag) && !values.has('tabIndex') && /(?<![\w:-])overflow-(?:x-|y-)?(?:auto|scroll)\b/.test(classes)) add(node, 'SCROLL_NO_FOCUS')
    if (HOLDS_NO_CONTROL.test(tag) && !values.has('asChild') && insideControl(node)) add(node, 'NESTED_CONTROL')
    if (BLOCK.test(tag) && insideParagraph(node)) add(node, 'BLOCK_IN_PARAGRAPH')
    const click = values.get('onClick')
    if (click && PLAIN.test(tag) && !(values.has('role') && values.has('onKeyDown')) && !/^\(?\w*\)?\s*=>\s*\w+\.stopPropagation\(\)$/.test(click) && !repeatedInside(node, click)) add(node, 'CLICK_ONLY')
  }

  const literal = (expression: ts.Expression | undefined): ts.StringLiteralLike | null => (expression && ts.isStringLiteralLike(expression) ? expression : null)
  /** The words a template string spells around its values. */
  const wordyTemplate = (expression: ts.Expression | undefined): { text: string } | null => {
    if (!expression || !ts.isTemplateExpression(expression)) return null
    return { text: [expression.head.text, ...expression.templateSpans.map((span) => span.literal.text)].join(' ').trim() }
  }
  const shownWords = (node: ts.Expression): void => {
    if (ts.isStringLiteralLike(node)) {
      if (isWords(node.text) && !inLanguageBranch(node, declared)) add(node, 'ENGLISH_LITERAL', node.text)
    } else if (ts.isConditionalExpression(node)) {
      shownWords(node.whenTrue)
      shownWords(node.whenFalse)
    } else if (ts.isParenthesizedExpression(node)) shownWords(node.expression)
    else if (ts.isBinaryExpression(node)) shownWords(node.right)
    else if (ts.isTemplateExpression(node) && isWords([node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join(' ')) && !inLanguageBranch(node, declared)) add(node, 'ENGLISH_LITERAL')
  }

  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) element(node)
    if ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) && lowContrastShades(node.text).length) add(node, 'LOW_CONTRAST', node.text)
    else if (ts.isJsxText(node)) {
      if (isWords(node.text) && !inLanguageBranch(node, declared)) add(node, 'ENGLISH_LITERAL')
    } else if (ts.isJsxAttribute(node) && TEXT_ATTRIBUTES.has(node.name.getText())) {
      const { initializer } = node
      const value = initializer && (ts.isStringLiteral(initializer) ? initializer : ts.isJsxExpression(initializer) ? initializer.expression : undefined)
      if (value) shownWords(value as ts.Expression)
    } else if (ts.isJsxExpression(node) && node.expression && !ts.isJsxAttribute(node.parent)) {
      shownWords(node.expression)
      for (const code of shownCodes(node.expression)) add(code, 'RAW_CODE')
      if (isOwnValue(node)) add(node, 'RAW_CODE')
    }
    else if (ts.isPropertyAssignment(node) && TEXT_PROPERTIES.has(node.name.getText().replace(/['"]/g, ''))) {
      const value = literal(node.initializer)
      if (value && /^[A-Z]/.test(value.text) && isWords(value.text) && !inLanguageBranch(node, declared)) add(node, 'ENGLISH_LITERAL', value.text)
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression.getText()
      const first = literal(node.arguments[0]) ?? wordyTemplate(node.arguments[0])
      if (/^(?:toast(?:\.\w+)?|alert|confirm|window\.confirm|set\w*(?:Error|Message|Notice|Problem))$/.test(callee) && first && / /.test(first.text) && isWords(first.text) && !inLanguageBranch(node, declared)) add(node, 'ENGLISH_LITERAL', first.text)
      if (/^(?:userFailureText|readUserFailure)$/.test(callee)) {
        const fallback = literal(node.arguments[1])
        if (fallback && isWords(fallback.text) && !inLanguageBranch(node, declared)) add(node, 'ENGLISH_LITERAL', fallback.text)
        // An answer worded in English whatever the page's language is the server's statement again.
        if (literal(node.arguments[2])) add(node, 'RAW_FAILURE_TEXT')
      }
      if (ts.isIdentifier(node.expression) && RAW_HELPERS.has(node.expression.text) && !isLogged(node)) add(node, 'RAW_FAILURE_TEXT')
      if (ts.isIdentifier(node.expression) && spellers.has(node.expression.text) && !afterLookup(node)) add(node, 'RAW_CODE')
      if (isSpelling(node) && !insideSpeller(node) && !afterLookup(node)) add(node, 'RAW_CODE')
    } else if (ts.isPropertyAccessExpression(node) && node.name.text === 'message' && (FAILURE_NAME.test(node.expression.getText()) || /^\(\w+ as Error\)$/.test(node.expression.getText()))) {
      if (!isLogged(node) && !isScreenState(node.expression)) add(node, 'RAW_FAILURE_TEXT')
    } else if (ts.isBinaryExpression(node) && /^[=!]==?$/.test(node.operatorToken.getText()) && /(?:^|\.)locale$/i.test(node.left.getText()) && /^['"]fr['"]$/.test(node.right.getText())) add(node, 'EXACT_LOCALE')
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/** Whether a choice is named by the value it sends: `<option value={type}>{type}</option>`. */
function isOwnValue(node: ts.JsxExpression): boolean {
  const { parent } = node
  if (!ts.isJsxElement(parent) || !/^(?:option|SelectItem|TabsTrigger)$/.test(parent.openingElement.tagName.getText()) || !node.expression) return false
  return ts.isIdentifier(node.expression) && attributesOf(parent.openingElement).values.get('value') === node.expression.text
}

/** The code properties an expression draws as they are stored: itself, a side of a choice, a part of a template, or what stands in for a missing value. */
function shownCodes(expression: ts.Expression): ts.Expression[] {
  if (ts.isParenthesizedExpression(expression) || ts.isNonNullExpression(expression) || ts.isAsExpression(expression)) return shownCodes(expression.expression)
  if (ts.isConditionalExpression(expression)) {
    // `WORDS[code] ? t(WORDS[code]) : code`: the code itself is drawn only when the table has no words for it, as in `labels[code] ?? code`.
    const asked = expression.condition.getText()
    const unknown = (code: ts.Expression) => asked.includes(`[${code.getText()}]`) || (/\.has\(/.test(asked) && asked.includes(code.getText()))
    return [...shownCodes(expression.whenTrue), ...shownCodes(expression.whenFalse).filter((code) => !unknown(code))]
  }
  if (ts.isTemplateExpression(expression)) return expression.templateSpans.flatMap((span) => shownCodes(span.expression))
  if (ts.isBinaryExpression(expression)) {
    const operator = expression.operatorToken.kind
    if (operator === ts.SyntaxKind.AmpersandAmpersandToken) return shownCodes(expression.right)
    if (operator === ts.SyntaxKind.QuestionQuestionToken || operator === ts.SyntaxKind.BarBarToken) return [...shownCodes(expression.left), ...(/[[(]/.test(expression.left.getText()) ? [] : shownCodes(expression.right))]
    return operator === ts.SyntaxKind.PlusToken ? [...shownCodes(expression.left), ...shownCodes(expression.right)] : []
  }
  if (ts.isCallExpression(expression) && ts.isPropertyAccessExpression(expression.expression) && /^(?:toUpperCase|toLowerCase|trim|toString)$/.test(expression.expression.name.text)) return shownCodes(expression.expression.expression)
  return ts.isPropertyAccessExpression(expression) && CODE_PROPERTY.test(expression.name.text) && !WORDS_OBJECT.test(expression.getText()) ? [expression] : []
}

/** `value.replace(/_/g, ' ')`: a code made to look like words. */
function isSpelling(node: ts.Node): node is ts.CallExpression {
  return ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && /^replace(?:All)?$/.test(node.expression.name.text)
    && /^(?:\/\[?-?_-?\]?\+?\/g|['"]_['"])$/.test(node.arguments[0]?.getText() ?? '') && /^['"] ['"]$/.test(node.arguments[1]?.getText() ?? '')
}

/** A helper that only spells a code out: one statement, no lookup before it. */
function spellsOut(body: ts.Node): boolean {
  let spells = false
  let looksUp = false
  const visit = (node: ts.Node): void => {
    if (isSpelling(node)) spells = true
    if (ts.isElementAccessExpression(node) || (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) || ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node) || ts.isConditionalExpression(node)) looksUp = true
    ts.forEachChild(node, visit)
  }
  visit(body)
  return spells && !looksUp
}

/** Whether a code is spelled out only because the words for it were looked up first and there were none. */
function afterLookup(node: ts.Node): boolean {
  for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken && parent.right === child && /[[(]/.test(parent.left.getText())) return true
    if (ts.isConditionalExpression(parent) && parent.whenFalse === child && /\.has\(|\.includes\(|\bin\b|\bisKnown\w*\(|^\w+\[\w+\]$/.test(parent.condition.getText())) return true
    if (ts.isDefaultClause(parent)) return true
    if (ts.isStatement(parent) || ts.isJsxExpression(parent)) return false
  }
  return false
}

/**
 * Whether a name is the screen's own record of a failure and not an error object: a `useState` value whose type is not an Error, or the row of a
 * list being mapped. Its `message` was worded when the record was made, and that place is where this rule looks.
 */
function isScreenState(name: ts.Expression): boolean {
  if (!ts.isIdentifier(name)) return false
  const isName = (binding: ts.Node | undefined) => binding !== undefined && ts.isIdentifier(binding) && binding.text === name.text
  for (let scope: ts.Node | undefined = name.parent; scope; scope = scope.parent) {
    if (ts.isCatchClause(scope) && isName(scope.variableDeclaration?.name)) return false
    if (ts.isFunctionLike(scope) && scope.parameters.some((parameter) => isName(parameter.name))) {
      return ts.isCallExpression(scope.parent) && /\.map$/.test(scope.parent.expression.getText())
    }
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue
    for (const statement of scope.statements) {
      if (!ts.isVariableStatement(statement)) continue
      for (const { name: binding, initializer } of statement.declarationList.declarations) {
        if (!ts.isArrayBindingPattern(binding)) { if (isName(binding)) return false; continue }
        const [value] = binding.elements
        if (value && ts.isBindingElement(value) && isName(value.name)) {
          return initializer !== undefined && ts.isCallExpression(initializer) && /useState$/.test(initializer.expression.getText()) && !(initializer.typeArguments ?? []).some((type) => /\b(?:Error|unknown|ApiFailure)\b/.test(type.getText()))
        }
      }
    }
  }
  return false
}

/** Whether a caught error's text only goes to the log, is compared, or is rethrown inside another error: never read by a person. */
function isLogged(node: ts.Node): boolean {
  for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isCallExpression(parent) && parent.expression !== child) return /^(?:logger|console|log)\b/.test(parent.expression.getText())
    if (ts.isCallExpression(parent) && /^(?:includes|startsWith|match)$/.test((parent.expression as ts.PropertyAccessExpression).name?.text ?? '')) return true
    if (ts.isBinaryExpression(parent) && /^[=!]==?$/.test(parent.operatorToken.getText())) return true
    if (ts.isStatement(parent)) return false
  }
  return false
}
