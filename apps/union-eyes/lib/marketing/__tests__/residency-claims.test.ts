import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const app = path.resolve(__dirname, '../../..')
const docs = path.resolve(app, '../../docs/categories/platform-and-operations')
const read = (file: string) => readFileSync(file, 'utf8')
const pages = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const file = path.join(dir, name)
  return statSync(file).isDirectory() ? pages(file) : /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [file] : []
})
const customerFacing = [
  ...readdirSync(path.join(app, 'messages')).map((name) => path.join(app, 'messages', name)),
  ...pages(path.join(app, 'app/[locale]/(marketing)')),
  path.join(app, 'app/layout.tsx'),
]

// Storage is Canadian. AI inference is not: the residency policy and the DPA both name U.S. regions for it.
const ABSOLUTE_CLAIMS = [
  /no (data )?cross-border/i, /(all )?data stays in canada/i, /stays within canadian jurisdiction/i,
  /aucune sortie (de données )?(transfront|hors front)/i, /(sans sortie|pas de transferts?) .{0,14}transfrontali/i,
  /données restent (au canada|sous juridiction)/i,
  /nessun trasferimento transfrontaliero/i, /rimang\w+ .{0,16}giurisdizione canadese/i,
  /sem transferências transfronteiriças/i, /permane\w+ (sob|na) jurisdição canadense/i,
  // The vendor questionnaire says no legal certification of PIPEDA compliance is made.
  /pipeda[- ]compliant/i, /full compliance with pipeda/i, /conformité totale avec la (pipeda|lprpde)/i, /"conforme (à la )?lprpde"/i,
]

describe('customer-facing residency statements', () => {
  it('agree with the declared subprocessor regions', () => {
    expect(read(path.join(docs, 'procurement/dpa.md'))).toMatch(/Azure OpenAI \| East US/)
    expect(read(path.join(docs, 'platform/DATA_RESIDENCY_POLICY.md'))).toContain('send prompts to US data centres')
    expect(read(path.join(docs, 'procurement/vendor-questionnaire.md'))).not.toMatch(/transmitted to U\.S\. infrastructure/)
  })
  it('never promise that no data leaves Canada', () => {
    expect(customerFacing.length).toBeGreaterThan(20)
    const claims = customerFacing.flatMap((file) => read(file).split('\n').flatMap((line, index) =>
      ABSOLUTE_CLAIMS.some((claim) => claim.test(line)) ? [`${path.relative(app, file)}:${index + 1} ${line.trim().slice(0, 120)}`] : []))
    expect(claims).toEqual([])
  })
  it('state U.S. AI processing in every buyer, sales and investor document that describes residency', () => {
    const repository = path.resolve(app, '../..')
    const documents = [
      'docs/categories/stakeholders/commercial/close-package/UNION_EYES_BUYER_DECK.md',
      'docs/categories/stakeholders/gtm/ue-pilot-tiers.md',
      'docs/union-eyes/pilot-evidence-pack/INVESTOR_TECHNICAL_DILIGENCE_SUMMARY.md',
      'docs/union-eyes/pilot-evidence-pack/SECURITY_BUYER_PACK.md',
    ]
    for (const document of documents) {
      const text = read(path.join(repository, document))
      expect(text, document).toMatch(/process(es|ed)? (prompts )?in the United States/)
      expect(text, document).not.toMatch(/(does|do|will) not leave Canada|never leaves Canada|no[- ]US[- ]processing|no US or EU residency/i)
    }
  })
  it('disclose U.S. AI processing in the language of each legal and trust surface', () => {
    for (const [locale, words] of Object.entries({ 'en-CA': 'in the United States', en: 'in the United States', 'fr-CA': 'aux États-Unis', fr: 'aux États-Unis', it: 'negli Stati Uniti', pt: 'nos Estados Unidos' })) {
      expect(read(path.join(app, `messages/${locale}.json`)), locale).toContain(words)
    }
    const trust = read(path.join(app, 'app/[locale]/(marketing)/trust/page.tsx'))
    expect(trust).toContain('may process data in the United States'); expect(trust).toContain('traiter des données aux États-Unis')
  })
})
