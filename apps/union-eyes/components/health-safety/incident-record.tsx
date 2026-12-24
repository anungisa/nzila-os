'use client'
/**
 * One incident linked to a case the reader handles: read it, correct it, close it. The database decides each of the three from the case the
 * incident is linked to, so a correction may be allowed where closing is not. Every correction and the closing are audited.
 */
import { useCallback } from 'react'
import { useLocale } from 'next-intl'
import { z } from 'zod'
import { Link } from '@/i18n/navigation'
import { ScreenFailure } from '@/lib/client/api-envelope'
import { field } from '@/lib/governance/authority-client'
import { INCIDENT_SEVERITY_WORDS, INCIDENT_TYPE_WORDS, incidentWord } from '@/lib/health-safety/incident-words'
import { Action, Area, Field, Form, Select, useProcedureWords } from '@/components/procedure/controls'
import { screenRequest, sending, useConfirmedChange } from '@/components/procedure/confirmed-change'
import { IncidentStatusBadge } from './IncidentStatusBadge'

const text = z.string().nullable()
const Incident = z.object({
  id: z.guid(), incidentNumber: z.string(), incidentType: z.string(), severity: z.string(), status: z.string(), incidentDate: z.string(), closedDate: text,
  isAnonymous: z.boolean().nullable(), reportedByName: text, locationDescription: z.string(), departmentName: text, injuredPersonName: text, description: z.string(),
  whatHappened: text, treatmentProvided: text, immediateActionsToken: text, rootCauseAnalysis: text, correctiveActionsSummary: text,
})
type Incident = z.infer<typeof Incident>
const Answer = z.object({ scope: z.literal('current_restricted_case_authority'), data: Incident })
const LINES = {
  locationDescription: ['Location', 'Lieu'], departmentName: ['Department', 'Service'], injuredPersonName: ['Person injured', 'Personne blessée'],
} as const
const PASSAGES = {
  description: ['Description', 'Description'], whatHappened: ['What happened', 'Ce qui s’est passé'], treatmentProvided: ['Treatment provided', 'Soins prodigués'],
  immediateActionsToken: ['Immediate actions taken', 'Mesures immédiates prises'], rootCauseAnalysis: ['Root cause', 'Cause profonde'], correctiveActionsSummary: ['Corrective actions', 'Mesures correctives'],
} as const
const REQUIRED: ReadonlySet<string> = new Set(['locationDescription', 'description', 'severity', 'incidentType'])
type Written = keyof typeof LINES | keyof typeof PASSAGES | 'severity' | 'incidentType'
const WRITTEN = [...Object.keys(LINES), ...Object.keys(PASSAGES), 'severity', 'incidentType'] as Written[]
const keys = <T extends object>(of: T) => Object.keys(of) as Array<keyof T>

export function IncidentRecord({ incidentId, organizationId }: { incidentId: string; organizationId: string }) {
  const t = useProcedureWords()
  const locale = useLocale()
  const french = locale.startsWith('fr')
  const at = `/api/health-safety/incidents/${incidentId}`
  const read = useCallback(async () => {
    const { data } = Answer.parse(await screenRequest(at, { headers: { 'x-ue-expected-organization': organizationId } }))
    if (data.id !== incidentId) throw new Error('another incident')
    return data
  }, [at, incidentId, organizationId])
  const { value: incident, busy, saved, change, feedback } = useConfirmedChange(read)
  const scoped = { 'x-ue-expected-organization': organizationId }
  const day = (value: string) => new Date(value).toLocaleString(locale, { dateStyle: 'long', timeStyle: 'short' })
  return (
    <div className="space-y-6">
      <Link className="text-sm underline underline-offset-2" href="/dashboard/health-safety/incidents">{t('All incidents', 'Tous les incidents')}</Link>
      {feedback}
      {incident && (
        <>
          <section aria-labelledby="incident" className="space-y-3 rounded border p-4">
            <h2 id="incident" className="text-lg font-semibold">{incident.incidentNumber}</h2>
            <p className="flex flex-wrap items-center gap-3 text-sm">
              <IncidentStatusBadge status={incident.status} />
              <span>{incidentWord(INCIDENT_TYPE_WORDS, incident.incidentType, french)}</span>
              <span>{t('Severity:', 'Gravité :')} {incidentWord(INCIDENT_SEVERITY_WORDS, incident.severity, french)}</span>
              <span>{day(incident.incidentDate)}</span>
              {incident.closedDate && <span>{t('Closed:', 'Fermé :')} {day(incident.closedDate)}</span>}
              <span>{t('Reported by:', 'Signalé par :')} {incident.isAnonymous ? t('Anonymous', 'Anonyme') : incident.reportedByName ?? t('Not recorded', 'Non consigné')}</span>
            </p>
            <dl className="space-y-2 text-sm">
              {[...keys(LINES).map((name) => [name, LINES[name]] as const), ...keys(PASSAGES).map((name) => [name, PASSAGES[name]] as const)].map(([name, words]) => (
                <div key={name}>
                  <dt className="font-medium">{t(words[0], words[1])}</dt>
                  <dd className="whitespace-pre-line break-words">{incident[name] || t('Not recorded', 'Non consigné')}</dd>
                </div>
              ))}
            </dl>
          </section>
          <details className="rounded border p-4">
            <summary className="cursor-pointer font-medium">{t('Correct this record', 'Corriger cette fiche')}</summary>
            <p className="mt-2 text-sm">{t('Only what you change is sent, and your name is recorded with it.', 'Seul ce que vous modifiez est envoyé, et votre nom y est associé.')}</p>
            <Form key={saved} busy={busy} onSubmit={(form) => void change(async () => {
              const changed: Partial<Record<Written, string | null>> = {}
              for (const name of WRITTEN) {
                const next = field(form, name)
                if (next === (incident[name] ?? '').replace(/\r\n/g, '\n').trim()) continue
                if (!next && REQUIRED.has(name)) throw new ScreenFailure(t('A required field is empty. Nothing was sent.', 'Un champ requis est vide. Rien n’a été envoyé.'))
                changed[name] = next || null
              }
              if (!Object.keys(changed).length) throw new ScreenFailure(t('Nothing was changed, so nothing was sent.', 'Rien n’a été modifié, donc rien n’a été envoyé.'))
              await screenRequest(at, sending('PATCH', changed, scoped))
              return (after: Incident) => keys(changed).every((name) => (after[name] ?? '').replace(/\r\n/g, '\n') === (changed[name] ?? ''))
            })}>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <Select label={t('Type', 'Type')} name="incidentType" required defaultValue={incident.incidentType}>
                  {Object.keys(INCIDENT_TYPE_WORDS).map((code) => <option key={code} value={code}>{incidentWord(INCIDENT_TYPE_WORDS, code, french)}</option>)}
                </Select>
                <Select label={t('Severity', 'Gravité')} name="severity" required defaultValue={incident.severity}>
                  {Object.keys(INCIDENT_SEVERITY_WORDS).map((code) => <option key={code} value={code}>{incidentWord(INCIDENT_SEVERITY_WORDS, code, french)}</option>)}
                </Select>
                {keys(LINES).map((name) => <Field key={name} label={t(LINES[name][0], LINES[name][1])} name={name} value={incident[name] ?? ''} required={REQUIRED.has(name)} maxLength={name === 'locationDescription' ? 2000 : 255} />)}
              </div>
              {keys(PASSAGES).map((name) => <Area key={name} label={t(PASSAGES[name][0], PASSAGES[name][1])} name={name} value={incident[name] ?? ''} required={REQUIRED.has(name)} />)}
              <Action type="submit" disabled={busy}>{t('Save the correction', 'Enregistrer la correction')}</Action>
            </Form>
          </details>
          {(incident.status === 'reported' || incident.status === 'investigating') && (
            <section aria-labelledby="close-incident" className="space-y-2 rounded border p-4">
              <h2 id="close-incident" className="font-semibold">{t('Close the incident', 'Fermer l’incident')}</h2>
              <p className="text-sm">{t('A closed incident stays on record and cannot be reopened here.', 'Un incident fermé demeure consigné et ne peut pas être rouvert ici.')}</p>
              <Form busy={busy} onSubmit={() => void change(async () => {
                await screenRequest(`${at}/close`, sending('POST', undefined, scoped))
                return (after: Incident) => after.status === 'closed'
              }, t('The incident is closed.', 'L’incident est fermé.'))}>
                <label className="flex items-start gap-2 text-sm">
                  <input className="mt-1" type="checkbox" required />
                  <span>{t('The handling of this incident is finished.', 'Le traitement de cet incident est terminé.')}</span>
                </label>
                <Action type="submit" disabled={busy}>{t('Close the incident', 'Fermer l’incident')}</Action>
              </Form>
            </section>
          )}
        </>
      )}
    </div>
  )
}
