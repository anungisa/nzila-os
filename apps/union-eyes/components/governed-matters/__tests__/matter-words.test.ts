import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { z } from 'zod'
import { COMMON_ACTS, MATTER_TYPES } from '@/lib/governed-matters/definitions'
import { MATTER_REFUSALS } from '@/lib/governed-matters/refusal-words'
import { MATTER_WORDS } from '../matter-words'

type Def = { type: string; innerType?: z.ZodTypeAny; element?: z.ZodTypeAny }
const inner = (schema: z.ZodTypeAny): z.ZodTypeAny => {
  const def = (schema as unknown as { def: Def }).def
  return def.type === 'nullable' || def.type === 'optional' ? inner(def.innerType!) : def.type === 'array' ? inner(def.element!) : schema
}
function codes(): Set<string> {
  const found = new Set(['supervisory', 'executive_office', 'governance_review', 'opened'])
  const walk = (schema: z.ZodTypeAny) => {
    for (const [name, field] of Object.entries((schema as unknown as { shape?: Record<string, z.ZodTypeAny> }).shape ?? {})) {
      found.add(name)
      for (const option of (inner(field) as unknown as { options?: string[] }).options ?? []) found.add(option)
    }
  }
  for (const type of Object.values(MATTER_TYPES)) {
    walk(type.opening)
    for (const [act, definition] of Object.entries(type.acts)) { found.add(act); walk(definition.payload) }
  }
  for (const [act, definition] of Object.entries(COMMON_ACTS)) { found.add(act); walk(definition.payload) }
  return found
}

describe('the matters screen has words for everything it can show', () => {
  it('names every act, field and value of every matter type in both languages', () => {
    const all = codes()
    expect(all.size).toBeGreaterThan(200)
    expect([...all].filter((code) => !MATTER_WORDS[code]?.every((word) => word.trim().length > 0))).toEqual([])
  })

  it('states every refusal the matter code can raise in both languages, never as a code', () => {
    const source = ['rules', 'store', 'linked-records'].map((f) => readFileSync(path.join(process.cwd(), `lib/governed-matters/${f}.ts`), 'utf8')).join('\n')
    const raised = new Set([
      ...[...source.matchAll(/refusal: '([A-Z_]+)'/g)].map((m) => m[1]),
      ...[...source.matchAll(/GovernedMatterError\(\d+, '([A-Z_]+)'/g)].map((m) => m[1]),
      ...[...source.matchAll(/(?:return|: |refuse\()'([A-Z]+_[A-Z_]+)'/g)].map((m) => m[1]),
    ])
    expect(raised.size).toBeGreaterThan(30)
    expect([...raised].filter((code) => !MATTER_REFUSALS[code])).toEqual([])
    for (const words of Object.values(MATTER_REFUSALS)) for (const text of words) expect(text).toMatch(/^\p{Lu}.*\.$/u)
  })
})
