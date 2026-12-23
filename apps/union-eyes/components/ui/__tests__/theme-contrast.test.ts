/** Every light-theme surface has to carry its own foreground at WCAG AA for normal text (4.5:1). */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'

const css = readFileSync(path.resolve(__dirname, '../../../app/globals.css'), 'utf8')
const light = css.slice(css.indexOf(':root'), css.indexOf('.dark {'))

type Rgb = [number, number, number]
function token(name: string): Rgb {
  const match = new RegExp(`--${name}: ([\\d.]+) ([\\d.]+)% ([\\d.]+)%;`).exec(light)
  if (!match) throw new Error(`Missing light theme token --${name}`)
  const [h, s, l] = [Number(match[1]) / 30, Number(match[2]) / 100, Number(match[3]) / 100]
  const channel = (n: number) => {
    const k = (n + h) % 12
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return [channel(0), channel(8), channel(4)]
}
const luminance = (rgb: Rgb) => {
  const [r, g, b] = rgb.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: Rgb, b: Rgb) => {
  const [high, low] = [luminance(a), luminance(b)].sort((m, n) => n - m)
  return (high + 0.05) / (low + 0.05)
}

it.each(['primary', 'secondary', 'muted', 'accent', 'destructive', 'card', 'popover'])('%s carries its foreground', (surface) => {
  expect(contrast(token(surface), token(`${surface}-foreground`))).toBeGreaterThanOrEqual(4.5)
})
it('a destructive button keeps that contrast on hover, and destructive text keeps it on a card', () => {
  const rest = token('destructive')
  const hover = rest.map((v) => 0.9 * v + 0.1) as Rgb
  expect(contrast(hover, token('destructive-foreground'))).toBeGreaterThanOrEqual(4.5)
  expect(contrast(rest, token('card'))).toBeGreaterThanOrEqual(4.5)
})
