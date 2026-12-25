// @vitest-environment node
/**
 * UX-01: every message or file the product sends out exists in English and French.
 *
 * A producer passes by handling French itself. The two exemption lists below are checked, not trusted: a producer
 * listed as unreachable fails as soon as anything imports it, and a stale entry fails too.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { DuesNotificationTemplates, type DuesNotificationData } from '../notification-templates/dues-notifications'

const root = path.resolve(__dirname, '../..')
const FRENCH = /fr-CA|exportLocale\(|bilingual(?:Line|Text)|localizedExportColumns|workbookNarrative|['"]fr['"]/

function sources(directory: string): string[] {
  return readdirSync(path.join(root, directory)).flatMap(name => {
    const relative = path.posix.join(directory, name)
    if (name === 'node_modules' || name === '__tests__') return []
    if (statSync(path.join(root, relative)).isDirectory()) return sources(relative)
    return /\.tsx?$/.test(name) && !/\.(test|spec|d)\.tsx?$/.test(name) ? [relative] : []
  })
}
const files = ['app', 'lib', 'actions', 'components'].flatMap(sources)
/** Comments describe; only code sends. */
const withoutComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const text = new Map(files.map(file => [file, withoutComments(readFileSync(path.join(root, file), 'utf8'))]))

const importers = new Map<string, Set<string>>()
for (const [file, source] of text) {
  for (const match of source.matchAll(/(?:from\s+|import\(\s*|import\s+|require\(\s*)['"]([^'"]+)['"]/g)) {
    const specifier = match[1]
    const target = specifier.startsWith('@/') ? specifier.slice(2)
      : specifier.startsWith('.') ? path.posix.join(path.posix.dirname(file), specifier) : null
    const resolved = target && [`${target}.ts`, `${target}.tsx`, `${target}/index.ts`, `${target}/index.tsx`].find(candidate => text.has(candidate))
    if (resolved) importers.set(resolved, (importers.get(resolved) ?? new Set()).add(file))
  }
}

/** Written before the governed paths and wired to nothing. Reaching one requires giving it French first. */
const UNREACHABLE = [
  'lib/document-management-system.ts',
  'lib/receipt-generator.ts',
  'lib/services/break-glass-service.ts',
  'lib/services/currency-service.ts',
  'lib/services/financial-email-service.ts',
  'lib/integrations/marketing-notifications.ts',
  'lib/services/invoice-generator.ts',
  'lib/services/signature-workflow-service.ts',
  'lib/workers/report-worker.ts',
  'lib/workflow-automation-engine.ts',
]
/** Not words for a person: column names another system reads. */
const MACHINE_FORMAT: Record<string, string> = {
  'app/api/finance/exports/route.ts': 'general-ledger journal columns are the import contract of the accounting system',
}

/** Records or screens whose French comes from the file named here. */
const LOCALIZED_BY: Record<string, string> = {
  'components/ui/data-table-advanced.tsx': 'components/targets/target-export.ts',
  'lib/icra-pdf/generateExecutiveContinuityPdf.ts': 'app/api/icra/report/[assessmentId]/route.ts',
}
/** Words an organization's own author wrote in the language they chose; only a neutral marker is added. */
const AUTHORED = ['app/api/communications/campaigns/[id]/send-test/route.ts']
/** A renderer nothing calls: naming it anywhere outside its own file ends the exemption. */
const UNCALLED: Record<string, string> = { 'lib/trust/system-metrics.ts': 'exportTrustMetricsPDF' }
/** English-only senders nothing calls; wiring one in requires giving it French first. */
const UNCALLED_SENDERS = ['sendCompletionCertificate', 'sendProgramMilestone', 'sendRegistrationConfirmation'].map(name => `lib/email/training-notifications.ts#${name}`)
/** Refused with 501 for everyone: every sender starts with a guard that can only throw. */
const REFUSED = 'lib/services/rewards/email-service.ts'

/** A barrel re-export is not a use; what matters is whether anyone imports the producer through it. */
function used(file: string): string[] {
  return [...(importers.get(file) ?? [])].filter(importer => {
    if (UNREACHABLE.includes(importer)) return false
    if (importer.endsWith('/index.ts')) return used(importer).length > 0
    return true
  })
}

const sendsMail = /getNotificationService\(|new NotificationService\(|sendResendEmail\(|sendEmail\(/
const literalSubject = /\b(?:subject|title)\s*:\s*(?:bilingualLine\(|template\.|[`'"][^`'"\n]*[A-Za-z]{3})/
const producesFile = /generateCSV\(|(?:content-type['"]?\s*[:,]|\btype:)\s*['"`]text\/csv|new jsPDF|renderToBuffer\(|PDFDocument\.create\(|new PDFDocument\(/i

describe('outbound messages and files exist in both official languages', () => {
  const producers = files.filter(file => {
    const source = text.get(file)!
    return (sendsMail.test(source) && literalSubject.test(source)) || producesFile.test(source)
  })

  it('finds the producers it is meant to guard', () => {
    expect(producers).toEqual(expect.arrayContaining([
      'app/api/dues/arrears/[id]/reminder/route.ts', 'lib/services/dues-notifications.ts', 'components/members/members-console.tsx',
    ]))
  })

  it('refuses a reachable English-only message or export', () => {
    const englishOnly = producers.filter(file =>
      !FRENCH.test(text.get(file)!) && !(file in MACHINE_FORMAT) && !(UNREACHABLE.includes(file) && used(file).length === 0)
      && !(file in LOCALIZED_BY) && !AUTHORED.includes(file) && file !== REFUSED && !(file in UNCALLED))
    expect(englishOnly).toEqual([])
  })

  it('judges each sender in a file by itself, so French in one cannot vouch for its neighbour', () => {
    const englishOnly = files.flatMap(file => {
      const source = text.get(file)!
      if (!sendsMail.test(source) || !FRENCH.test(source)) return []
      return source.split(/^(?=export (?:async )?function )/m).slice(1).flatMap(part => {
        const name = part.match(/function (\w+)/)![1]
        return /send|notify|remind/i.test(name) && /\bsend\w*Email\(/.test(part) && /[`'"][^`'"\n]*[A-Za-z]{3}[^`'"\n]*[ :][^`'"\n]*[`'"],\n/.test(part) && !FRENCH.test(part) ? [`${file}#${name}`] : []
      })
    })
    expect(englishOnly.sort()).toEqual([...UNCALLED_SENDERS].sort())
    for (const entry of UNCALLED_SENDERS) {
      const [file, name] = entry.split('#')
      expect(files.filter(other => other !== file && new RegExp(`\\b${name}\\b`).test(text.get(other)!)), entry).toEqual([])
    }
  })

  it('holds each exemption to its reason', () => {
    expect(UNREACHABLE.filter(file => !text.has(file) || used(file).length > 0).map(file => `${file} <- ${used(file).join(', ')}`)).toEqual([])
    expect(Object.entries(LOCALIZED_BY).filter(([file, source]) => !producers.includes(file) || !FRENCH.test(text.get(source) ?? ''))).toEqual([])
    expect(Object.entries(UNCALLED).filter(([file, name]) => files.some(other => other !== file && text.get(other)!.includes(name)))).toEqual([])
    expect(text.get('lib/rewards/credit-authority.ts')).toMatch(/requireRewardsInstitutionalAuthority\(\): void \{\s*throw new RewardsInstitutionalAuthorityUnavailable\(\)\s*\}/)
    const senders = [...text.get(REFUSED)!.matchAll(/export async function send\w+\([^)]*\) \{\s*(\S+)/g)]
    expect(senders.length).toBe(4)
    expect(senders.every(match => match[1] === 'requireRewardsInstitutionalAuthority()')).toBe(true)
    expect(Object.keys(MACHINE_FORMAT).filter(file => !producers.includes(file))).toEqual([])
  })
})

/** A process of its own that no route of the application starts; naming one of its files from the application ends the exemption. */
const SEPARATE_PROCESS = 'services/financial-service/src/services/notification-service.ts'

/** English templates nothing sends; using one outside its own file ends the exemption. */
const UNSENT_TEMPLATES = 'NotificationTemplates'

/** The words a file writes into the in-app inbox that are in one language: the title, the message or the button of a notice, outside `bilingualLine` and `bilingualText`. */
function oneLanguageNotices(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const found: string[] = []
  const bilingual = (node: ts.Node): boolean => ts.isCallExpression(node) && /^bilingual(?:Line|Text)$/.test(node.expression.getText())
  // "Notification" is the same word in both languages.
  /** A row of another table, a log entry or an answer to the caller is not a notice. */
  const elsewhere = (node: ts.Node): boolean =>
    (ts.isCallExpression(node) && /(?:\.insert\((?!inAppNotifications\))[\w.]+\)\s*\.values|^logger\.\w+|\.json|^persistAtomicAudit)$/.test(node.expression.getText()))
    || (ts.isVariableDeclaration(node) && node.name.getText() === UNSENT_TEMPLATES)
    || (ts.isNewExpression(node) && /Error$/.test(node.expression.getText()))
  const words = (node: ts.Node): void => {
    if (bilingual(node)) return
    if (ts.isConditionalExpression(node)) return [node.whenTrue, node.whenFalse].forEach(words)
    if ((ts.isStringLiteralLike(node) && /[A-Za-z]{3}/.test(node.text) && node.text !== 'Notification') || (ts.isTemplateExpression(node) && /[A-Za-z]{3}/.test(node.head.text + node.templateSpans.map(span => span.literal.text).join('')))) found.push(node.getText().slice(0, 80))
    else ts.forEachChild(node, words)
  }
  const visit = (node: ts.Node): void => {
    if (elsewhere(node)) return
    if (ts.isPropertyAssignment(node) && ['title', 'message', 'actionLabel'].includes(node.name.getText())) words(node.initializer)
    else ts.forEachChild(node, visit)
  }
  visit(tree)
  return found
}

describe('in-app notices exist in both official languages', () => {
  const writes = /\.insert\(\s*inAppNotifications\s*\)/
  const writers = new Map(['app', 'lib', 'actions', 'services'].flatMap(sources).map(file => [file, withoutComments(readFileSync(path.join(root, file), 'utf8'))] as const).filter(([, source]) => writes.test(source)))

  it('finds the writers', () => {
    expect([...writers.keys()]).toEqual(expect.arrayContaining([
      'app/api/cases/[caseId]/transition/route.ts', 'lib/messaging/thread-access.ts', 'lib/messaging/thread-assignment.ts', 'lib/workflow/sla-alerts.ts', 'lib/services/notification-service.ts',
    ]))
  })

  it('tells one language from two, and a notice from another row of the same file', () => {
    expect(oneLanguageNotices('a.ts', `await tx.insert(inAppNotifications).values({ title: 'New message', message: \`Your case is now \${status}.\`, actionLabel: path ? 'Open' : null })`)).toEqual([`'New message'`, '`Your case is now ${status}.`', `'Open'`])
    expect(oneLanguageNotices('a.ts', `await tx.insert(inAppNotifications).values({ title: bilingualLine('New message', 'Nouveau message'), message: payload.body }); await tx.insert(claimUpdates).values({ message: 'Status changed' })`)).toEqual([])
  })

  it('refuses a notice in one language', () => {
    expect([...writers].filter(([file]) => file !== SEPARATE_PROCESS).flatMap(([file, source]) => oneLanguageNotices(file, source).map(words => `${file} ${words}`))).toEqual([])
  })

  it('holds the exemption to its reason', () => {
    expect(writers.has(SEPARATE_PROCESS)).toBe(true)
    expect([...text].filter(([file, source]) => file !== 'lib/services/notification-service.ts' && new RegExp(`\\b${UNSENT_TEMPLATES}\\b`).test(source)).map(([file]) => file)).toEqual([])
    expect(files.filter(file => /financial-service\/src\/services\/notification-service/.test(text.get(file)!))).toEqual([])
  })
})

describe('dues notices', () => {
  const data: DuesNotificationData = {
    memberName: '<img src=x onerror=alert(1)> Tremblay', memberEmail: 'membre@example.invalid', organizationName: 'Section & Local 1',
    amount: '1,275.50', dueDate: '2026-07-01', periodStart: '2026-07-01', periodEnd: '2026-07-31', transactionId: 'txn-1',
    failureReason: '<b>declined</b>', retryDate: '2026-07-05', attemptNumber: 2,
  }
  it.each(Object.entries(DuesNotificationTemplates))('%s carries both languages in every part and no record markup', (_name, notice) => {
    expect(notice.subject(data)).toContain(' / ')
    expect(notice.title(data)).toContain(' / ')
    expect(notice.body(data)).toContain('1,275.50')
    expect(notice.body(data)).toContain('1\u00a0275,50\u00a0$')
    expect(notice.body(data)).not.toMatch(/&\w+;/)
    const html = notice.htmlBody(data)
    expect(html).toContain('lang="fr-CA"')
    expect(html).toContain('1\u00a0275,50\u00a0$')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>declined</b>')
    expect(html).toContain('Section &amp; Local 1')
  })
})
