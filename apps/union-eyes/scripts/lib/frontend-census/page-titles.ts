/**
 * The title each served page gives the browser, in English and in French, read from the source: `metadata`, `generateMetadata`, `titled('key')`, a re-export of another
 * page's, or the nearest layout below the locale's own when the page is a client component and cannot export one.
 *
 * What is followed: a message of the catalogs, a literal, a template, a constant of the file and a choice made on the locale. A title taken from data (an article, a copy
 * module) comes back as `value: null` with its expression, so a caller can accept it by name.
 */
import ts from 'typescript'

export const TITLE_LOCALES = ['en-CA', 'fr-CA'] as const
export type TitleLocale = (typeof TITLE_LOCALES)[number]
export type Lookup = (locale: TitleLocale, key: string) => string | null

export interface PageTitle {
  /** What stands before the application's own suffix, or null when the source does not say. */
  value: string | null
  /** `{ absolute: … }`: the suffix of the application is not added. */
  absolute: boolean
  /** The value came from a catalog or from a choice on the locale. */
  localized: boolean
  expression: string
}

/** A page that exports another module's metadata: `export { default, generateMetadata } from '../page'`. */
export interface TitleReExport {
  from: string
}

const FRENCH = /^!?\(?(?:fr|isFr|isFR|french|isFrench|isFrench\(locale\)|isFr\(locale\)|locale\.startsWith\(['"]fr['"]\)|\w+ === ['"]fr(?:-CA)?['"])\)?$/

const unwrap = (node: ts.Expression): ts.Expression => {
  let current = node
  while (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isAwaitExpression(current) || ts.isNonNullExpression(current)) current = current.expression
  return current
}

const nameOf = (property: ts.ObjectLiteralElementLike): string => (property.name ? property.name.getText().replace(/['"]/g, '') : '')

const propertyOf = (object: ts.ObjectLiteralExpression, name: string): ts.Expression | null => {
  for (const property of object.properties) {
    if (nameOf(property) !== name) continue
    if (ts.isPropertyAssignment(property)) return property.initializer
    if (ts.isShorthandPropertyAssignment(property)) return property.name
  }
  return null
}

class Reader {
  localized = false
  constructor(private readonly tree: ts.SourceFile, private readonly scope: ts.Node, private readonly locale: TitleLocale, private readonly lookup: Lookup) {}

  /** The declaration a name stands for: in the function first, then in the file. */
  private declared(name: string): ts.Expression | null {
    for (const root of [this.scope, this.tree]) {
      let found: ts.Expression | null = null
      const visit = (node: ts.Node): void => {
        if (found) return
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name && node.initializer) found = node.initializer
        else ts.forEachChild(node, visit)
      }
      visit(root)
      if (found) return found
    }
    return null
  }

  /** Whether a condition is a choice on the locale, and which side the locale takes. */
  side(condition: ts.Expression): boolean | null {
    let text = condition.getText()
    const named = ts.isIdentifier(condition) ? this.declared(condition.text) : null
    if (named && FRENCH.test(unwrap(named).getText())) text = unwrap(named).getText()
    if (!FRENCH.test(text)) return null
    this.localized = true
    return text.startsWith('!') !== this.locale.startsWith('fr')
  }

  /** The object literal an expression yields for the locale. */
  object(expression: ts.Expression): ts.ObjectLiteralExpression | null {
    const node = unwrap(expression)
    if (ts.isObjectLiteralExpression(node)) return node
    if (ts.isConditionalExpression(node)) {
      const side = this.side(node.condition)
      return side === null ? this.object(node.whenFalse) : this.object(side ? node.whenTrue : node.whenFalse)
    }
    if (ts.isIdentifier(node)) {
      const named = this.declared(node.text)
      return named ? this.object(named) : null
    }
    if (ts.isElementAccessExpression(node)) {
      const table = this.object(node.expression)
      if (!table || !/locale/i.test(node.argumentExpression.getText())) return null
      const entry = propertyOf(table, this.locale) ?? propertyOf(table, this.locale.slice(0, 2))
      if (entry) this.localized = true
      return entry ? this.object(entry) : null
    }
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind)) return this.object(node.left) ?? this.object(node.right)
    return null
  }

  private namespaceOf(translator: string): string | null {
    const declared = this.declared(translator)
    const call = declared && unwrap(declared)
    if (!call || !ts.isCallExpression(call) || call.expression.getText() !== 'getTranslations') return null
    const argument = call.arguments[0] && unwrap(call.arguments[0])
    if (!argument) return ''
    if (ts.isStringLiteralLike(argument)) return argument.text
    if (!ts.isObjectLiteralExpression(argument)) return null
    const namespace = propertyOf(argument, 'namespace')
    return namespace === null ? '' : ts.isStringLiteralLike(namespace) ? namespace.text : null
  }

  text(expression: ts.Expression): string | null {
    const node = unwrap(expression)
    if (ts.isStringLiteralLike(node)) return node.text
    if (ts.isTemplateExpression(node)) {
      const parts = node.templateSpans.map((span) => ({ value: this.text(span.expression), tail: span.literal.text }))
      return parts.some((part) => part.value === null) ? null : node.head.text + parts.map((part) => part.value + part.tail).join('')
    }
    if (ts.isConditionalExpression(node)) {
      const side = this.side(node.condition)
      return side === null ? null : this.text(side ? node.whenTrue : node.whenFalse)
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
      const namespace = this.namespaceOf(node.expression.text)
      if (namespace === null) return null
      this.localized = true
      return this.lookup(this.locale, [namespace, node.arguments[0].text].filter(Boolean).join('.'))
    }
    if (ts.isIdentifier(node)) {
      const named = this.declared(node.text)
      return named ? this.text(named) : null
    }
    if (ts.isPropertyAccessExpression(node)) {
      const table = this.object(node.expression)
      const value = table && propertyOf(table, node.name.text)
      return value ? this.text(value) : null
    }
    return null
  }

  title(object: ts.ObjectLiteralExpression): PageTitle | null {
    const given = propertyOf(object, 'title')
    if (!given) return null
    const inner = unwrap(given)
    const absolute = ts.isObjectLiteralExpression(inner) ? propertyOf(inner, 'absolute') : null
    if (ts.isObjectLiteralExpression(inner) && !absolute) return null
    const value = this.text(absolute ?? given)
    return { value, absolute: absolute !== null, localized: this.localized, expression: (absolute ?? given).getText().replace(/\s+/g, ' ').slice(0, 120) }
  }

  /** The metadata a function returns for the locale: the branch the locale takes, and the last return where another condition chooses (a missing record). */
  returned(statements: readonly ts.Statement[]): PageTitle | null {
    let last: PageTitle | null = null
    for (const statement of statements) {
      if (ts.isIfStatement(statement)) {
        const side = this.side(statement.expression)
        const taken = side === null ? null : side ? statement.thenStatement : statement.elseStatement
        if (taken) {
          const title = this.returned(ts.isBlock(taken) ? taken.statements : [taken])
          if (title) return title
        }
      } else if (ts.isTryStatement(statement)) last = this.returned(statement.tryBlock.statements) ?? last
      else if (ts.isReturnStatement(statement) && statement.expression) {
        const object = this.object(statement.expression)
        if (object) return this.title(object)
      }
    }
    return last
  }
}

/** The title a module exports, for one locale; null when it exports none. */
export function readTitle(file: string, source: string, locale: TitleLocale, lookup: Lookup): PageTitle | TitleReExport | null {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const exported = (node: ts.Statement): boolean => ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
  for (const statement of tree.statements) {
    if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      if (statement.exportClause.elements.some((element) => ['metadata', 'generateMetadata'].includes(element.name.text))) return { from: statement.moduleSpecifier.text }
    }
    if (!exported(statement)) continue
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === 'generateMetadata' && statement.body) return new Reader(tree, statement, locale, lookup).returned(statement.body.statements)
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      const name = declaration.name.getText()
      const value = declaration.initializer && unwrap(declaration.initializer)
      if (!value || !['metadata', 'generateMetadata'].includes(name)) continue
      const reader = new Reader(tree, declaration, locale, lookup)
      if (ts.isCallExpression(value) && value.expression.getText() === 'titled' && ts.isStringLiteralLike(value.arguments[0])) {
        return { value: lookup(locale, `pageTitles.${value.arguments[0].text}.title`), absolute: false, localized: true, expression: value.getText() }
      }
      if (ts.isArrowFunction(value) && ts.isBlock(value.body)) return new Reader(tree, value, locale, lookup).returned(value.body.statements)
      const object = reader.object(value)
      if (object) return reader.title(object)
    }
  }
  return null
}

/** Whether a page draws nothing of its own: it only sends the person on. */
export function onlyRedirects(file: string, source: string): boolean {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let draws = false
  const visit = (node: ts.Node): void => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node) || (ts.isExportDeclaration(node) && node.moduleSpecifier)) draws = true
    if (!draws) ts.forEachChild(node, visit)
  }
  visit(tree)
  return !draws && /\b(?:permanentRedirect|redirect|notFound)\(/.test(source)
}
