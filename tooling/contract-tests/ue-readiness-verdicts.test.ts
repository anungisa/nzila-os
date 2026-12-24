/**
 * A Union Eyes document that carries a readiness verdict also states the current gate.
 *
 * Dated memos and packs outlive the decision they record. A reader who opens one from a link or an attachment must see, on the same page,
 * that the gate is NO_GO. The gate itself is read from docs/union-eyes/README.md, so a later ruling makes these notes fail until they follow it.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(__dirname, '../..')
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')

const VERDICTS = [/production[- ]ready/i, /(?:—|:|\*\*) ?(?:✅ )?GO\b/, /GO WITH RESTRICTIONS/, /PILOT READY/, /✅ READY/, /Status:\*\* READY/, /10%2F10/]
export const hasVerdict = (text: string) => VERDICTS.some((pattern) => pattern.test(text))
export const statesGate = (text: string) => /UE_SAAS_OPERATIONAL_READINESS`?,?[^.\n]{0,40}`NO_GO/.test(text)

/** Documents with verdict words that are not verdicts on the product, or that another owner edits, each with the reason. */
const REVIEWED: Readonly<Record<string, string>> = {
  'apps/union-eyes/db/schema/domains/health-safety/IMPLEMENTATION_SUMMARY.md': 'Describes the code quality of one schema folder; the folder is edited by the database owner.',
  'docs/categories/products-and-market/union-eyes/liuna-opdc-cecof-readiness/32-opdc-cecof-provisional-vocabulary.md': 'Lists a readiness phrase that must never be used.',
  'docs/categories/stakeholders/gtm/GTM_MATURITY_SCORECARD.md': 'Quotes the brief of a scoring exercise.',
}

const documents = execFileSync('git', ['ls-files', '--',
  'apps/union-eyes/*.md', 'docs/union-eyes/*.md', 'artifacts/*.md', 'docs/procurement-pack.md', 'docs/categories/stakeholders/*.md',
  'docs/categories/products-and-market/union-eyes/*.md', 'docs/categories/products-and-market/pilot/*.md',
], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((file) => file && existsSync(join(ROOT, file)))

describe('Union Eyes readiness verdicts', () => {
  it('follows the current gate', () => {
    expect(read('docs/union-eyes/README.md')).toContain('**`UE_SAAS_OPERATIONAL_READINESS` = `NO_GO — RUNTIME_PROOF_REQUIRED`.**')
  })

  it('states the current gate in every document that carries a verdict', () => {
    // The gate documents themselves (docs/union-eyes/reality-remediation, convergence, step2) are the record of the ruling.
    const own = /^docs\/union-eyes\/(?:reality-remediation|convergence|step2)\//
    const silent = documents.filter((file) => !own.test(file) && !(file in REVIEWED) && hasVerdict(read(file)) && !statesGate(read(file)))
    expect(silent).toEqual([])
  })

  it('marks every page of the pilot evidence pack', () => {
    const pack = documents.filter((file) => file.startsWith('docs/union-eyes/pilot-evidence-pack/'))
    expect(pack.length).toBeGreaterThan(10)
    expect(pack.filter((file) => !statesGate(read(file)))).toEqual([])
  })

  it('has withdrawn every generated commercial document from sharing', () => {
    const commercial = documents.filter((file) => file.startsWith('artifacts/commercial/'))
    expect(commercial.length).toBeGreaterThan(0)
    for (const file of commercial) {
      expect(read(file), file).toContain('**WITHDRAWN — do not share.**')
      expect(read(file), file).not.toMatch(/buyer-shareable/i)
    }
  })

  it('recognizes a verdict and a gate statement', () => {
    expect(hasVerdict('**Status:** ✅ CONTROLLED PILOT — GO')).toBe(true)
    expect(hasVerdict('We go to the hearing.')).toBe(false)
    expect(statesGate('**Status:** ✅ CONTROLLED PILOT — GO')).toBe(false)
  })
})
