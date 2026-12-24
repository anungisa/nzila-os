'use client'
/** Agreement appendices on a rule version: which appendix governs each bargaining group, and the dated decisions that moved one. */
import { useRef, useState } from 'react'
import type { RuleDisplay } from '@/lib/procedural-rules/client/model'
import { Action, Area, Check, Field, Select, useProcedureWords } from './controls'

type Words = (en: string, fr: string) => string
const decisionKind = (kind: 'option' | 'cohort', t: Words) =>
  kind === 'option'
    ? t('Option of the whole bargaining group', 'Option de toute l’unité de négociation')
    : t('Cohort within the bargaining group', 'Cohorte au sein de l’unité de négociation')

export function AppendixRegisterFields({ initial }: { initial?: RuleDisplay }) {
  const t = useProcedureWords()
  const appendices = initial?.appendixGroups ?? []
  const decisions = initial?.appendixDecisions ?? []
  const [appendixRows, setAppendixRows] = useState(appendices.map((_, i) => i + 1))
  const [decisionRows, setDecisionRows] = useState(decisions.map((_, i) => i + 1))
  const sequence = useRef(101)
  return (
    <fieldset className="space-y-3 rounded border p-3">
      <legend className="px-1 font-semibold">
        {t('Agreement appendices (optional)', 'Annexes de la convention (facultatif)')}
      </legend>
      <p className="text-sm">
        {t(
          'List every appendix of the selected agreement edition and the bargaining groups it governs, then tick the ones this rule version states. A case whose group is not listed is refused, never guessed.',
          'Énumérez chaque annexe de l’édition choisie de la convention et les unités de négociation qu’elle régit, puis cochez celles que cette version de la règle énonce. Un dossier dont l’unité n’est pas énumérée est refusé, jamais deviné.',
        )}
      </p>
      {appendixRows.map((id, i) => (
        <div key={id} className="space-y-2 rounded border p-3" role="group" aria-label={t(`Appendix ${i + 1}`, `Annexe ${i + 1}`)}>
          <input type="hidden" name="appendix.row" value={id} />
          <Field label={t('Appendix reference', 'Référence de l’annexe')} name={`appendix.${id}.ref`} required maxLength={200} value={appendices[id - 1]?.appendixRef} />
          <Area
            label={t('Bargaining groups it governs, one per line', 'Unités de négociation qu’elle régit, une par ligne')}
            name={`appendix.${id}.groups`}
            required
            value={appendices[id - 1]?.bargainingGroups.join('\n')}
          />
          <Check
            label={t('This rule version states the terms of this appendix', 'Cette version de la règle énonce les dispositions de cette annexe')}
            name={`appendix.${id}.encoded`}
            checked={initial?.appendixRefs?.includes(appendices[id - 1]?.appendixRef ?? '') ?? false}
          />
          <Action onClick={() => setAppendixRows((rows) => rows.filter((row) => row !== id))}>
            {t(`Remove appendix ${i + 1}`, `Retirer l’annexe ${i + 1}`)}
          </Action>
        </div>
      ))}
      <Action onClick={() => { const id = sequence.current++; setAppendixRows((rows) => [...rows, id]) }}>
        {t('Add an appendix', 'Ajouter une annexe')}
      </Action>
      {appendixRows.length > 0 && (
        <>
          <p className="text-sm">
            {t(
              'A dated decision moves a bargaining group, or one cohort of it, to another appendix from its date. End the old appendix’s rule version for that group on the same date. A case of a cohort records the cohort reference as its bargaining group.',
              'Une décision datée déplace une unité de négociation, ou une de ses cohortes, vers une autre annexe à compter de sa date. Mettez fin le même jour à la version de la règle de l’ancienne annexe pour cette unité. Le dossier d’une cohorte consigne la référence de la cohorte comme unité de négociation.',
            )}
          </p>
          {decisionRows.map((id, i) => {
            const row = decisions[id - 1]
            const p = `appendixDecision.${id}.`
            return (
              <div key={id} className="space-y-2 rounded border p-3" role="group" aria-label={t(`Dated decision ${i + 1}`, `Décision datée ${i + 1}`)}>
                <input type="hidden" name="appendixDecision.row" value={id} />
                <Select label={t('Decision covers', 'La décision vise')} name={`${p}kind`} required defaultValue={row?.kind}>
                  {(['option', 'cohort'] as const).map((kind) => <option key={kind} value={kind}>{decisionKind(kind, t)}</option>)}
                </Select>
                <Field label={t('Bargaining group', 'Unité de négociation')} name={`${p}group`} required maxLength={120} value={row?.bargainingGroup} />
                <Field label={t('Cohort reference (cohort decision only)', 'Référence de la cohorte (décision de cohorte seulement)')} name={`${p}cohort`} maxLength={120} value={row?.cohort ?? ''} />
                <Field label={t('Governing appendix from that date', 'Annexe applicable à compter de cette date')} name={`${p}ref`} required maxLength={200} value={row?.appendixRef} />
                <Field label={t('Effective from', 'En vigueur à compter du')} name={`${p}from`} type="date" required value={row?.effectiveFrom} />
                <Field label={t('Source of the decision', 'Source de la décision')} name={`${p}source`} required maxLength={500} value={row?.sourceReference} />
                <Action onClick={() => setDecisionRows((rows) => rows.filter((other) => other !== id))}>
                  {t(`Remove decision ${i + 1}`, `Retirer la décision ${i + 1}`)}
                </Action>
              </div>
            )
          })}
          <Action onClick={() => { const id = sequence.current++; setDecisionRows((rows) => [...rows, id]) }}>
            {t('Add a dated decision', 'Ajouter une décision datée')}
          </Action>
        </>
      )}
    </fieldset>
  )
}

export function AppendixRegisterSummary({ rule }: { rule: RuleDisplay }) {
  const t = useProcedureWords()
  if (!rule.appendixGroups) return null
  return (
    <div>
      <p className="font-medium">{t('Agreement appendices', 'Annexes de la convention')}</p>
      <ul className="list-inside list-disc">
        {rule.appendixGroups.map((appendix) => (
          <li key={appendix.appendixRef}>
            {appendix.appendixRef}: {appendix.bargainingGroups.join(', ')}
            {rule.appendixRefs?.includes(appendix.appendixRef) ? t(' (stated by this rule version)', ' (énoncée par cette version de la règle)') : ''}
          </li>
        ))}
        {(rule.appendixDecisions ?? []).map((decision) => (
          <li key={`${decision.cohort ?? decision.bargainingGroup}-${decision.effectiveFrom}`}>
            {decision.effectiveFrom}: {decision.cohort ?? decision.bargainingGroup} → {decision.appendixRef} · {decisionKind(decision.kind, t)} · {decision.sourceReference}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The references a case may record under a rule version's register. */
export function AppendixGroupChoice({ rule, label, value }: { rule: RuleDisplay; label: string; value: string }) {
  const t = useProcedureWords()
  const cohorts = new Map((rule.appendixDecisions ?? []).flatMap((d) => (d.cohort ? [[d.cohort, d.bargainingGroup] as const] : [])))
  const groups = (rule.appendixGroups ?? []).flatMap((a) => a.bargainingGroups)
  const known = groups.includes(value) || cohorts.has(value)
  return (
    <Select label={label} name="bargainingGroup" defaultValue={value}>
      {value && !known && <option value={value}>{t(`${value} (not in the appendix register)`, `${value} (absente du registre des annexes)`)}</option>}
      {groups.map((group) => <option key={group} value={group}>{group}</option>)}
      {[...cohorts].map(([cohort, group]) => <option key={cohort} value={cohort}>{t(`${cohort} (cohort of ${group})`, `${cohort} (cohorte de ${group})`)}</option>)}
    </Select>
  )
}
