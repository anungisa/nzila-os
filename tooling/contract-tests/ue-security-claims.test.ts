/**
 * What Nzila says in public about Union Eyes security is what this repository does.
 *
 * The public security page names tools. Each named tool must have a workflow that runs on every pull request to main and is able to fail.
 * The page and SECURITY.md promise no response time, because no target is approved (docs/union-eyes/step2/UE_PROPOSED_SERVICE_TARGETS.md).
 * No page or shareable document mentions SOC 2 except to say that no audit has been done.
 *
 * This test reads files. It cannot see whether GitHub accepts the CodeQL results: on a private repository that needs a paid licence.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

const ROOT = resolve(__dirname, '../..')
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')
const tracked = (...patterns: string[]) => execFileSync('git', ['ls-files', '-co', '--exclude-standard', '--', ...patterns], { cwd: ROOT, encoding: 'utf8' })
  .split('\n').filter((file) => file && existsSync(join(ROOT, file)))

const LOCALES = ['en', 'en-CA', 'fr', 'fr-CA', 'it', 'pt']
const messages = (locale: string) => read(`apps/union-eyes/messages/${locale}.json`)
const value = (locale: string, key: string) => {
  const found = [...messages(locale).matchAll(new RegExp(`^\\s*"${key}": "(.*)",?$`, 'gm'))].map((match) => match[1]!)
  expect(found, `${locale} ${key}`).toHaveLength(1)
  return found[0]!
}

interface Workflow { on: { pull_request?: { branches?: string[]; paths?: string[]; 'paths-ignore'?: string[] } | null }; jobs: Record<string, { if?: string; 'continue-on-error'?: unknown; steps?: { name?: string; uses?: string; run?: string; if?: string; 'continue-on-error'?: unknown }[] }> }
/** The workflow runs `tool` on every pull request to main, in a step that can fail. */
export function runsOnEveryPullRequest(source: string, tool: RegExp): boolean {
  const workflow = parse(source) as Workflow
  const trigger = workflow.on?.pull_request
  if (!trigger || !trigger.branches?.includes('main') || trigger.paths || trigger['paths-ignore']) return false
  return Object.values(workflow.jobs).some((job) => job['continue-on-error'] === undefined
    && (job.steps ?? []).some((step) => tool.test(`${step.uses ?? ''}\n${step.run ?? ''}`) && step['continue-on-error'] === undefined))
}

const NAMED = [
  { claim: /CodeQL/, workflow: '.github/workflows/codeql.yml', tool: /codeql-action\/analyze@/ },
  { claim: /secret scanning|recherche de secrets|ricerca di segreti|varredura de segredos/, workflow: '.github/workflows/secret-scan.yml', tool: /gitleaks|trufflehog/i },
  { claim: /third-party components|composants tiers|componenti di terze parti|componentes de terceiros/, workflow: '.github/workflows/trivy.yml', tool: /trivy-action@/ },
]

describe('Union Eyes public security claims', () => {
  it.each(LOCALES)('%s names only checks that run on every pull request to main', (locale) => {
    const text = value(locale, 'monitoringDesc')
    for (const { claim, workflow, tool } of NAMED) {
      expect(text, String(claim)).toMatch(claim)
      expect(runsOnEveryPullRequest(read(workflow), tool), workflow).toBe(true)
    }
  })

  it('scans the Union Eyes image before every workflow that publishes it', () => {
    for (const name of ['ue-v2-staging-build', 'deploy-union-eyes', 'ue-build-push-proof', 'build-identity-proof']) {
      const steps = Object.values((parse(read(`.github/workflows/${name}.yml`)) as Workflow).jobs).flatMap((job) => job.steps ?? [])
      const scan = steps.findIndex((step) => /trivy-action@/.test(step.uses ?? ''))
      // build-identity-proof first pushes a throwaway image that carries no Union Eyes code.
      const push = steps.findIndex((step) => /docker push|--push\b/.test(step.run ?? '') && !/throwaway/.test(step.name ?? ''))
      expect(scan, name).toBeGreaterThanOrEqual(0)
      expect(push, name).toBeGreaterThan(scan)
    }
  })

  it('promises no response time in public', () => {
    const promise = /\b(?:24|48|72)[ -]?(?:hours?|heures|ore|horas|h)\b/i
    for (const locale of LOCALES) {
      expect(value(locale, 'vulnAck'), locale).not.toMatch(/\d/)
      expect(messages(locale), locale).not.toContain('"included8"')
    }
    expect(read('SECURITY.md')).not.toMatch(promise)
    expect(read('docs/categories/stakeholders/commercial/trust-center/10-faq.md')).not.toMatch(/acknowledge within|72-hour patch/)
  })

  it('says on the public security page, in every language, that nobody independent has tested it and that no certification is held', () => {
    const stated: Record<string, RegExp> = { en: /No independent firm has tested .* no security certification/, fr: /Aucune firme indépendante .* aucune certification de sécurité/, it: /Nessuna società indipendente .* alcuna certificazione di sicurezza/, pt: /Nenhuma empresa independente .* nenhuma certificação de segurança/ }
    for (const locale of LOCALES) expect(value(locale, 'limitsDesc'), locale).toMatch(stated[locale.slice(0, 2)]!)
    expect(read('apps/union-eyes/app/[locale]/(marketing)/legal/security/page.tsx')).toContain("t('limitsDesc')")
  })

  it('keeps the proposed targets marked as not approved until an approval is recorded', () => {
    const table = read('docs/union-eyes/step2/UE_PROPOSED_SERVICE_TARGETS.md')
    expect(table).toContain('**Status: proposed, awaiting founder approval. / État : proposition, en attente de l\'approbation du fondateur.**')
    expect(table).toMatch(/\| Approved by \/ Approuvé par \| Not approved \/ Non approuvé \|/)
    const rows = table.split('\n').filter((line) => /^\| \d+ \|/.test(line))
    expect(rows.length).toBe(16)
    for (const row of rows) expect(row.split('|').slice(1, -1).map((cell) => cell.trim()).every(Boolean), row).toBe(true)
  })

  it('mentions SOC 2 nowhere on a customer page', () => {
    const pages = [...tracked('apps/union-eyes/app/[[]locale]/(marketing)/*.ts*', 'apps/union-eyes/components/marketing/*.ts*').filter((file) => !/\.test\./.test(file)),
      ...LOCALES.map((locale) => `apps/union-eyes/messages/${locale}.json`)]
    expect(pages.length).toBeGreaterThan(20)
    expect(pages.filter((file) => /SOC ?2/i.test(read(file)))).toEqual([])
  })

  it('mentions SOC 2 in a shareable document only as not done', () => {
    const documents = tracked('artifacts/commercial/*.md', 'docs/categories/stakeholders/*.md', 'docs/categories/platform-and-operations/templates/*.md',
      'docs/categories/products-and-market/pilot/*.md', 'docs/categories/products-and-market/faircase/*.md', 'apps/union-eyes/README.md', 'SECURITY.md', 'README.business.md')
    expect(documents.length).toBeGreaterThan(30)
    const claims = documents.flatMap((file) => read(file).split('\n').flatMap((line, index) => CLAIMS_SOC2.test(line) ? [`${file}:${index + 1} ${line.trim().slice(0, 120)}`] : []))
    expect(claims).toEqual([])
  })

  it('says that no restore is proven while no restore record is on file', () => {
    const cadence = JSON.parse(read('docs/union-eyes/dr/operations-cadence.json')) as { activities: { id: string; records: unknown[] }[] }
    const drill = cadence.activities.find((activity) => activity.id === 'restore-drill')!
    const documents = ['BUSINESS_CONTINUITY_AND_RECOVERY_OVERVIEW', 'DATA_RESIDENCY_AND_INFRASTRUCTURE_OVERVIEW'].map((name) => `apps/union-eyes/docs/trust-center/${name}.md`)
    // Once a record is filed, these pages are rewritten from it and this expectation follows.
    expect(drill.records).toEqual([])
    for (const file of documents) expect(read(file), file).toContain('No restore with reconciled data, a measured recovery time and a measured recovery point is on file.')
    expect(read('apps/union-eyes/docs/trust-center/SECURITY_AND_PRIVACY_OVERVIEW.md')).toContain('data reconciliation and recovery time not measured')
    expect(read('docs/categories/stakeholders/public/restore-readiness-summary.md')).toMatch(/Recovery time \(RTO\) and recovery point \(RPO\) have not been measured/)
  })

  it('claims in no buyer document what is not so', () => {
    expect(BUYER_DOCUMENTS.length).toBeGreaterThan(50)
    const claims = BUYER_DOCUMENTS.flatMap((file) => read(file).split('\n').flatMap((line, index) => unsupported(line).map((what) => `${file}:${index + 1} ${what}`)))
    expect(claims).toEqual([])
  })

  it('says of every period in a buyer document that it is not a commitment', () => {
    const PERIOD = /\bwithin \*{0,2}\d+(?:[–-]\d+)? (?:business )?(?:hours?|days?)|\b\d+(?:[–-]\d+)? business days?\b/i
    const customerFacing = BUYER_DOCUMENTS.filter((file) => !(file.replace('docs/categories/stakeholders/', '') in INTERNAL))
    const silent = customerFacing.filter((file) => PERIOD.test(read(file)) && !/not commitments|non-contractual/i.test(read(file))
      // The pack’s own measures of a pilot are not promises to a buyer.
      && !file.startsWith('docs/union-eyes/pilot-evidence-pack/'))
    expect(silent).toEqual([])
  })

  it('promises no reply time, deletion time or finance work on a public page, in any language', () => {
    const walk = (node: unknown, key: string): [string, string][] => typeof node === 'string' ? [[key, node]]
      : Object.entries(node as Record<string, unknown>).flatMap(([name, child]) => walk(child, key ? `${key}.${name}` : name))
    for (const locale of LOCALES) {
      const texts = walk(JSON.parse(messages(locale)), '').filter(([key]) => /^(?:marketing|legal)\./.test(key))
      expect(texts.length, locale).toBeGreaterThan(100)
      expect(texts.filter(([, text]) => PUBLIC_PROMISE.test(text)), locale).toEqual([])
      const trust = Object.fromEntries(texts.filter(([key]) => key.startsWith('marketing.trust.')))
      if (trust['marketing.trust.reconDesc']) expect(trust['marketing.trust.reconDesc'], locale).toMatch(/does not collect|ne perçoit|non riscuote|não cobra/)
    }
    const pricing = read('apps/union-eyes/app/[locale]/(marketing)/pricing/page.tsx')
    expect(pricing).not.toMatch(/\b100 ?% (?:credited|crédité)|(?:credited|crédité) (?:à 100|100)|90 (?:days|jours)/i)
  })

  it('recognizes a claim and a workflow that does not check', () => {
    expect(CLAIMS_SOC2.test('SOC 2-aligned infrastructure')).toBe(true)
    for (const line of ['**Title:** A purpose-built union OS, in production today', '- Backups: daily PITR, quarterly restore drill.', 'Advisory-only; runs in same Canadian Azure tenant',
      'Azure OpenAI within the same Canadian tenant', 'No member data leaves Canada.', 'no US data transit', 'Cross-border transfer disabled in production.', '24-hour acknowledgement, 72-hour patch target',
      'We respond to security disclosures within 48 hours.', '| P | severity matrix Critical 1h ack / 24h resolve |']) expect(unsupported(line), line).toHaveLength(1)
    expect(unsupported('Do not say "in production": the gate is NO_GO.')).toEqual([])
    expect(unsupported('No acknowledgement or correction time is promised.')).toEqual([])
    for (const text of ['We’ll get back to you within 24 hours.', 'Nous vous répondrons dans les 24 heures.', 'vous contactera dans les 2 à 3 jours ouvrables', 'i tuoi dati vengono rimossi definitivamente entro 30 giorni', 'removidos permanentemente dentro de 30 dias', 'We’ll never share your information with third parties.']) expect(PUBLIC_PROMISE.test(text), text).toBe(true)
    expect(CLAIMS_SOC2.test('| SOC 2 Type I | In preparation (95% ready) | Q3 2026 |')).toBe(true)
    expect(CLAIMS_SOC2.test('| SOC 2 Type II | Q1 2027 |')).toBe(true)
    expect(CLAIMS_SOC2.test('No SOC 2 audit has been done.')).toBe(false)
    const good = 'on:\n  pull_request:\n    branches: [main]\njobs:\n  a:\n    steps:\n      - uses: github/codeql-action/analyze@abc\n'
    expect(runsOnEveryPullRequest(good, /codeql-action\/analyze@/)).toBe(true)
    expect(runsOnEveryPullRequest(good.replace('    branches: [main]\n', '    branches: [main]\n    paths: [Dockerfile]\n'), /codeql-action\/analyze@/)).toBe(false)
    expect(runsOnEveryPullRequest(`${good}        continue-on-error: true\n`, /codeql-action\/analyze@/)).toBe(false)
    expect(runsOnEveryPullRequest('on:\n  schedule: []\njobs: {}\n', /codeql/)).toBe(false)
  })
})

/** A line that says Union Eyes has, nears or dates a SOC 2 result. "Roadmap", "not done" and "no audit" lines do not match. */
const CLAIMS_SOC2 = /SOC ?2[^|\n]{0,20}(?:aligned|compliant|ready|readiness|controls\*\*)|aligné\w* SOC ?2|SOC ?2[^\n]*(?:\b\d{2}% |In preparation|In progress|\(engaged\)|— engaged|\bQ[1-4] 20\d\d)|SOC ?2[^\n]*included in subscription/i

/** Documents handed to a buyer or an institution, and the playbooks that say what to tell them. */
const BUYER_DOCUMENTS = tracked('docs/categories/stakeholders/commercial/*.md', 'docs/categories/stakeholders/buyers/*.md', 'docs/categories/stakeholders/public/*.md',
  'docs/union-eyes/pilot-evidence-pack/*.md', 'README.business.md')

/** Our own working notes: the periods in them are what we ask of ourselves or estimate for the buyer's side, and the documents are not handed over. */
const INTERNAL: Readonly<Record<string, string>> = {
  'commercial/FOUNDER_REVENUE_COCKPIT.md': 'The founder’s own dashboard.',
  'commercial/FIRST_50_TARGETS_CANADA.md': 'Outreach planning.',
  'commercial/close-package/CASE_STUDY_TEMPLATE.md': 'Template for our own case studies.',
  'commercial/close-package/ENTERPRISE_CLOSE_SEQUENCE.md': 'Our own follow-up steps.',
  'commercial/close-package/PROCUREMENT_CHECKLIST.md': 'Estimates of the buyer’s own review time.',
  'commercial/close-package/README.md': 'Our own sales target.',
  'buyers/pilot-readiness-checklist.md': 'Our own gate before a proposal is issued.',
}

/** Statements about Union Eyes that the repository contradicts. */
const UNSUPPORTED: readonly { what: string; pattern: RegExp }[] = [
  { what: 'is in production', pattern: /\bin production today\b/i },
  { what: 'restore drills are held', pattern: /\bquarterly restore drills?\b/i },
  { what: 'AI or data never leaves Canada', pattern: /same Canadian (?:Azure )?tenant|no member data leaves|no US data transit|cross-border transfer disabled/i },
  { what: 'data is deleted by a date', pattern: /[Dd]eletion [^.]{0,40}performed within|hard delete on contract end/i },
  { what: 'the DPA is in use', pattern: /DPA has been used/i },
  { what: 'a response time', pattern: /\b\d+[- ]?h(?:our)? (?:ack|patch|resolve)|\brespond\w*[^.|]{0,40}\bwithin \d+ (?:hours|business)|\bpatched within \d+/i },
]
export const unsupported = (line: string): string[] => UNSUPPORTED.filter(({ pattern }) => pattern.test(line)).map(({ what }) => what)

/** A period within which we would answer or delete, or a promise that nothing is shared. */
const PUBLIC_PROMISE = /\b(?:within|dans les|entro|dentro de) \d+(?: ?(?:[–-]|à|a) ?\d+)? ?(?:business )?(?:hours|days|heures|jours|ore|giorni|horas|dias)\b|never share your|jamais vos renseignements à des tiers/i
