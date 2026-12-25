/**
 * The served-screen census: on every screen some role can open, is each control named and reachable from the keyboard, and is every word in the reader's language?
 *
 * lib/frontend-census/screen-rules.ts says what counts; lib/frontend-census/served-files.ts says which files are served (the application's own navigation rules and guards decide, so
 * a page that is opened to a role is read from that moment). A finding is fixed in the screen: a translated name on the control, a button inside the card, a catalog entry for the words
 * or the code, `readApiFailure` with `userFailureText` for a refusal. A site that is right as written is accepted by name in ACCEPTED below, with the reason; an entry that no longer
 * matches anything fails the test. Read-only: it reads source files and needs no database.
 *
 * Usage (from apps/union-eyes):
 *   npx tsx scripts/runtime/screen-rules-census.ts [--write=<json>] [--kind=<KIND>] [--strict] [--quiet]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { findScreenProblems, type ScreenRuleKind } from '../lib/frontend-census/screen-rules'
import { readPalette } from '../lib/frontend-census/text-contrast'
import { servedScreens } from '../lib/frontend-census/served-files'
import { APP_ROOT } from './frontend-api-census'

export const KINDS: readonly ScreenRuleKind[] = ['UNNAMED_BUTTON', 'UNNAMED_INPUT', 'HIDDEN_FILE_INPUT', 'CLICK_ONLY', 'RAW_FAILURE_TEXT', 'RAW_CODE', 'EXACT_LOCALE', 'ENGLISH_LITERAL', 'LOW_CONTRAST', 'NESTED_CONTROL', 'SCROLL_NO_FOCUS', 'BLOCK_IN_PARAGRAPH']

/** A site that is right as written, with why. Matched by file, kind and the start of the finding's text. */
export const ACCEPTED: ReadonlyArray<{ file: string; kind: ScreenRuleKind; text: string; reason: string }> = [
  // Here `human` is the name of a lookup in a table of English and French words, not a speller of codes.
  { file: 'components/governance/authority-console.tsx', kind: 'RAW_CODE', text: 'human(', reason: 'reads authorityWords (lib/governance/authority-words.ts), which holds every code in both languages' },
  { file: 'components/governed-matters/matter-console.tsx', kind: 'RAW_CODE', text: 'human(', reason: 'this name is matterWord, defined in the same file, which holds the matter words in both languages and names an unknown code as untranslated' },
  // The author of a rule typed these names; they are not codes of the application and have no translation to look up.
  { file: 'components/procedure/rule-administration-console.tsx', kind: 'RAW_CODE', text: 'human(', reason: 'the key of a calendar, a rule or a trigger, as its author typed it' },
  // An empty hour of the week or day view starts an event at that hour; the page's own "New event" button does the same from the keyboard, without 24 or 168 tab stops.
  { file: 'components/calendar/CalendarView.tsx', kind: 'CLICK_ONLY', text: '<div key={dayIndex} className="border min-h-16', reason: 'a pointer shortcut for the New event button of the page' },
  { file: 'components/calendar/CalendarView.tsx', kind: 'CLICK_ONLY', text: '<div className="flex-1 border rounded-lg min-h-16', reason: 'a pointer shortcut for the New event button of the page' },
  { file: 'components/runtime-hydration/runtime-hydration-footer.tsx', kind: 'RAW_CODE', text: "reason.replace(/_/g, ' ')", reason: 'no caller passes lineageBreakSummary, so no reason is ever drawn' },
  // Words, names and typed text under a property that elsewhere holds a code. Each was followed to where it is written.
  { file: 'app/[locale]/dashboard/correspondence/correspondence-detail-dialog.tsx', kind: 'RAW_CODE', text: '{known}', reason: 'a title as it is written on a signature: the position typed on the membership record, or an office in English and in French (lib/correspondence/signer-identity.ts)' },
  { file: 'app/[locale]/(marketing)/for-clc/page.tsx', kind: 'RAW_CODE', text: 'item.engagementOutcome', reason: 'a sentence of executiveEngagementChoreography (lib/institutional-legitimacy.ts), which holds it in English and in French' },
  { file: 'app/[locale]/(marketing)/pilot-request/page.tsx', kind: 'RAW_CODE', text: 'item.decision', reason: 'a sentence of executiveDecisionPathwaySystems (lib/institutional-legitimacy.ts), which holds it in English and in French' },
  { file: 'app/[locale]/(marketing)/proof/page.tsx', kind: 'RAW_CODE', text: 'item.decision', reason: 'a sentence of executiveDecisionPathwaySystems (lib/institutional-legitimacy.ts), which holds it in English and in French' },
  { file: 'app/[locale]/(marketing)/proof/page.tsx', kind: 'RAW_CODE', text: 'walkthrough.type', reason: 'a heading of governanceOperationalWalkthroughs (lib/institutional-legitimacy.ts), which holds it in English and in French' },
  { file: 'app/[locale]/(marketing)/proof/page.tsx', kind: 'RAW_CODE', text: 'stage.visibility', reason: 'a sentence of deploymentWalkthrough (lib/institutional-legitimacy.ts), which holds it in English and in French' },
  { file: 'app/[locale]/(marketing)/proof/page.tsx', kind: 'RAW_CODE', text: 'artifact.fragmentationVisibility', reason: 'a sentence of operationalContinuitySimulationArtifacts (lib/institutional-legitimacy.ts), which holds it in English and in French' },
  { file: 'app/[locale]/(marketing)/solutions/procurement/page.tsx', kind: 'RAW_CODE', text: 'walkthrough.type', reason: 'a heading of governanceOperationalWalkthroughs (lib/institutional-legitimacy.ts), which holds it in English and in French' },
  { file: 'app/[locale]/(marketing)/trust/page.tsx', kind: 'RAW_CODE', text: 'walkthrough.type', reason: 'a heading of governanceOperationalWalkthroughs (lib/institutional-legitimacy.ts), which holds it in English and in French' },
  { file: 'app/[locale]/(marketing)/pricing/_components/pricing-tabs.tsx', kind: 'RAW_CODE', text: 'step.outcome', reason: 'a sentence of the continuity journey the pricing page passes in the language of the reader (pricing/page.tsx)' },
  { file: 'app/[locale]/organizational-continuity-risk/page.tsx', kind: 'RAW_CODE', text: 'item.role', reason: 'a heading of memoryHolderRoles, written in both languages in the same file' },
  { file: 'app/[locale]/organizational-continuity-risk/page.tsx', kind: 'RAW_CODE', text: 'p.role', reason: 'a heading of personas, written in both languages in the same file' },
  { file: 'app/[locale]/dashboard/admin/page.tsx', kind: 'RAW_CODE', text: 'state.status', reason: 'the number of an HTTP answer (404, 500), not a stored code' },
  { file: 'app/[locale]/dashboard/committees/[id]/committee-workspace.tsx', kind: 'RAW_CODE', text: 'doc.fileType', reason: 'the file format of a document (PDF, DOCX), the same in both languages' },
  { file: 'app/[locale]/dashboard/settings/_components/org-settings-content.tsx', kind: 'RAW_CODE', text: '{stored}', reason: 'a stored value that is not among the choices offered, shown as it is so that saving does not replace it unseen' },
  { file: 'app/[locale]/dashboard/integrations/page.tsx', kind: 'RAW_CODE', text: 'codeWords(', reason: 'integration_partners.category is an open text column: no enum, no list and no writer in the application says which values it may hold' },
  { file: 'components/cba-intelligence/agreement-explorer.tsx', kind: 'RAW_CODE', text: 'codeWords(', reason: 'cba_intel_wage_adjustments.adjustment_type is an open text column: no enum, no list and no writer in the application says which values it may hold' },
  { file: 'components/marketing/case-study-card.tsx', kind: 'RAW_CODE', text: 'caseStudy.testimonial.role', reason: 'the position of the person quoted, as typed with the testimonial' },
  { file: 'components/members/members-console.tsx', kind: 'RAW_CODE', text: '{dept}', reason: 'the name of a department, as typed on the member records' },
  { file: 'components/procedure/appendix-register-fields.tsx', kind: 'RAW_CODE', text: '{group}', reason: 'the name of a bargaining group, as the author of the adopted rule typed it' },
  { file: 'components/procedure/rule-administration-console.tsx', kind: 'RAW_CODE', text: 'move.qualifyingCategory', reason: 'the category key the author of the rule typed' },
  { file: 'components/workbench/workbench-console.tsx', kind: 'RAW_CODE', text: 'caseItem.category', reason: 'worded when the claim is read: mapDbClaimToCase looks claim_type up in claimTypeLabels, which names every value of the enum' },
]

export interface ScreenRuleFinding {
  file: string
  line: number
  kind: ScreenRuleKind
  text: string
}

export interface ScreenRuleReport {
  files: number
  findings: ScreenRuleFinding[]
  /** Entries of ACCEPTED that matched nothing: the screen changed, and the exception must go. */
  stale: string[]
  accepted: number
}

export function runCensus(root: string = APP_ROOT, files: string[] = servedScreens(root)): ScreenRuleReport {
  const findings: ScreenRuleFinding[] = []
  const palette = readPalette(readFileSync(createRequire(import.meta.url).resolve('tailwindcss/theme.css'), 'utf8'))
  const used = new Set<number>()
  let accepted = 0
  for (const file of files) {
    for (const found of findScreenProblems(file, readFileSync(path.join(root, file), 'utf8'), palette)) {
      const entry = ACCEPTED.findIndex((candidate) => candidate.file === file && candidate.kind === found.kind && found.text.startsWith(candidate.text))
      if (entry < 0) findings.push({ file, ...found })
      else {
        used.add(entry)
        accepted += 1
      }
    }
  }
  return { files: files.length, findings, accepted, stale: ACCEPTED.filter((_, index) => !used.has(index)).map((entry) => `${entry.file} ${entry.kind} ${entry.text}`) }
}

export function countByKind(findings: readonly ScreenRuleFinding[]): Record<ScreenRuleKind, number> {
  const counts = Object.fromEntries(KINDS.map((kind) => [kind, 0])) as Record<ScreenRuleKind, number>
  for (const finding of findings) counts[finding.kind] += 1
  return counts
}

function main(): void {
  const args = process.argv.slice(2)
  const option = (name: string): string | undefined => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
  const report = runCensus()
  if (option('write')) writeFileSync(option('write')!, `${JSON.stringify(report, null, 2)}\n`)
  if (!args.includes('--quiet')) {
    console.log(`${report.files} served screens read; ${report.findings.length} findings, ${report.accepted} accepted as right as written`)
    for (const [kind, count] of Object.entries(countByKind(report.findings))) console.log(`  ${kind.padEnd(18)} ${count}`)
    for (const finding of report.findings.filter(({ kind }) => !option('kind') || kind === option('kind'))) console.log(`  ${finding.kind.padEnd(18)} ${finding.file}:${finding.line}  ${finding.text}`)
    for (const entry of report.stale) console.log(`  STALE EXCEPTION    ${entry}`)
  }
  if (args.includes('--strict') && (report.findings.length > 0 || report.stale.length > 0)) process.exit(1)
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) main()
