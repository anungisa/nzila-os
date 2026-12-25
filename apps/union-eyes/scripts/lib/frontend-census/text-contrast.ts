/**
 * Text drawn in a palette colour that does not read on what is behind it (WCAG 1.4.3): 4.5:1, or 3:1 for text of 24px, or 18.66px bold.
 *
 * The ratio is computed from the palette the application is built with, against the nearest background written in the same file: the element's own, else an ancestor's, else
 * the page's. A background the source does not name (a gradient's middle, an image, a design token) is not judged here; the browser accessibility suite measures those as drawn.
 * Icons are not text and are not read. Pure: the palette is passed in.
 */
import ts from 'typescript'

export type Palette = ReadonlyMap<string, number>
export interface ContrastProblem {
  node: ts.Node
  /** Offset of the class in the file, for a tool that rewrites it. */
  start: number
  shade: string
  behind: string
  ratio: number
  /** The first darker shade of the same colour that reads there. */
  use: string | null
}

const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]
/** hsl(40 24% 97%), the page's own background (app/globals.css). */
const PAGE = 0.9399

/** Relative luminance of every `--color-<hue>-<shade>: oklch(L% C H)` in Tailwind's theme.css. */
export function readPalette(theme: string): Palette {
  const palette = new Map<string, number>([['white', 1], ['black', 0]])
  for (const [, name, l, c, h] of theme.matchAll(/--color-([a-z]+-\d+): oklch\(([\d.]+)% ([\d.]+) ([\d.]+|none)\)/g)) {
    const angle = ((h === 'none' ? 0 : Number(h)) * Math.PI) / 180
    const [L, a, b] = [Number(l) / 100, Number(c) * Math.cos(angle), Number(c) * Math.sin(angle)]
    const [x, y, z] = [L + 0.3963377774 * a + 0.2158037573 * b, L - 0.1055613458 * a - 0.0638541728 * b, L - 0.0894841775 * a - 1.291485548 * b].map((v) => v ** 3)
    const clip = (v: number): number => Math.min(1, Math.max(0, v))
    const red = clip(4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z)
    const green = clip(-1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z)
    const blue = clip(-0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z)
    palette.set(name, 0.2126 * red + 0.7152 * green + 0.0722 * blue)
  }
  return palette
}

export const contrast = (one: number, other: number): number => (Math.max(one, other) + 0.05) / (Math.min(one, other) + 0.05)

const TEXT = /(?<![\w:-])text-([a-z]+-\d{2,3})(?![\w/-])/g
const SOLID = /(?<![\w:-])bg-(white|black|[a-z]+-\d{2,3})(?![\w/-])/
/** A background that is there but whose colour this file does not say. */
const UNSAID = /(?<![\w:-])(?:bg-(?:\[|gradient|linear|radial|primary|foreground|secondary|accent|muted|card|popover|destructive|navy|electric|emerald(?!-)|gold|coral)|from-)/
const LARGE = /(?<![\w:-])text-(?:[2-9]xl)\b/
const LARGE_IF_BOLD = /(?<![\w:-])text-xl\b/
const BOLD = /(?<![\w:-])font-(?:bold|extrabold|black)\b/

type Tag = ts.JsxOpeningElement | ts.JsxSelfClosingElement
/** The classes an element always has, and those it has in one of its states only. */
const classesOf = (tag: Tag): { always: string; sometimes: string } => {
  const attribute = tag.attributes.properties.find((property): property is ts.JsxAttribute => ts.isJsxAttribute(property) && property.name.getText() === 'className')
  const always: string[] = []
  const sometimes: string[] = []
  const read = (node: ts.Node, conditional: boolean): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) (conditional ? sometimes : always).push(node.text)
    else ts.forEachChild(node, (child) => read(child, conditional || ts.isConditionalExpression(node) || ts.isBinaryExpression(node) || ts.isElementAccessExpression(node) || ts.isObjectLiteralExpression(node)))
  }
  if (attribute?.initializer) read(attribute.initializer, false)
  return { always: always.join(' '), sometimes: sometimes.join(' ') }
}
/** A layer laid over or under its siblings, or a colour given in a style: what is behind the text is not in its ancestors' classes. */
const isLayered = (element: ts.JsxElement): boolean => /\bstyle=\{\{[^}]*(?:background|Image)/.test(element.openingElement.getText()) ||
  element.children.some((child) => (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child)) && /(?<![\w:-])absolute\b.*\binset-0\b|(?<![\w:-])-z-|\bfill\b/.test((ts.isJsxElement(child) ? child.openingElement : child).getText()))
const holdsText = (node: ts.JsxElement | ts.JsxFragment): boolean => node.children.some((child) =>
  ts.isJsxText(child) ? child.text.trim() !== '' : ts.isJsxExpression(child) ? child.expression !== undefined : ts.isJsxElement(child) || ts.isJsxFragment(child) ? holdsText(child) : false)

export function lowTextContrast(source: ts.SourceFile, palette: Palette): ContrastProblem[] {
  const problems: ContrastProblem[] = []
  /** What is behind an element: the luminance its file names, or null where it does not say. */
  const behind = (from: ts.Node | undefined, own: string): { name: string; luminance: number } | null => {
    const read = (classes: string): { name: string; luminance: number } | null | undefined => {
      const solid = SOLID.exec(classes)?.[1]
      if (UNSAID.test(classes)) return null
      return solid && palette.has(solid) ? { name: solid, luminance: palette.get(solid)! } : undefined
    }
    const mine = read(own)
    if (mine !== undefined) return mine
    for (let parent = from; parent; parent = parent.parent) {
      if (!ts.isJsxElement(parent)) continue
      const { always, sometimes } = classesOf(parent.openingElement)
      if (SOLID.test(sometimes) || UNSAID.test(sometimes) || isLayered(parent)) return null
      const found = read(always)
      if (found !== undefined) return found
    }
    return { name: 'the page', luminance: PAGE }
  }
  const judge = (node: ts.StringLiteralLike | ts.TemplateHead | ts.TemplateMiddle | ts.TemplateTail): void => {
    if (!node.text.includes('text-')) return
    let attribute: ts.JsxAttribute | null = null
    for (let parent: ts.Node | undefined = node.parent; parent && !attribute; parent = parent.parent) {
      if (ts.isJsxAttribute(parent)) attribute = parent
      else if (ts.isBlock(parent) || ts.isSourceFile(parent)) break
    }
    const tag = attribute?.parent.parent as Tag | undefined
    if (tag && (ts.isJsxSelfClosingElement(tag) || !holdsText(tag.parent as ts.JsxElement))) return
    const { always, sometimes } = tag ? classesOf(tag) : { always: node.text, sometimes: '' }
    const large = LARGE.test(always) || (LARGE_IF_BOLD.test(always) && BOLD.test(always))
    const says = (classes: string): boolean => SOLID.test(classes) || UNSAID.test(classes)
    // One state's text colour goes with that state's background; with none in its own words, another state's says nothing about it.
    if (!says(node.text) && !says(always) && says(sometimes) && !always.includes(node.text)) return
    const offset = node.getStart() + 1
    for (const match of node.text.matchAll(TEXT)) {
      const text = palette.get(match[1])
      const back = behind(tag?.parent.parent, says(node.text) ? node.text : always)
      if (text === undefined || back === null) continue
      const wanted = large ? 3 : 4.5
      const ratio = contrast(text, back.luminance)
      if (ratio >= wanted) continue
      const [hue, shade] = match[1].split('-')
      const use = back.luminance > 0.18 ? SHADES.filter((step) => step > Number(shade)).map((step) => `${hue}-${step}`).find((name) => palette.has(name) && contrast(palette.get(name)!, back.luminance) >= wanted) : undefined
      problems.push({ node, start: offset + match.index, shade: match[1], behind: back.name, ratio, use: use ?? null })
    }
  }
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) judge(node)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return problems
}
