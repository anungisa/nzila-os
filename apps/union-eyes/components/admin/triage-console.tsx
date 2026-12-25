'use client'
/**
 * Triage coordinators: who may see and assign the cases, or the conversations, that no one handles yet. A designation is granted to someone
 * else, ends by itself after at most 90 days, can be revoked at any time, and opens nothing beyond that one queue.
 */
import { useCallback } from 'react'
import { useLocale } from 'next-intl'
import { z } from 'zod'
import { ScreenFailure } from '@/lib/client/api-envelope'
import { field } from '@/lib/governance/authority-client'
import { Action, Field, Form, Select, useProcedureWords } from '@/components/procedure/controls'
import { MemberAccount } from '@/components/procedure/member-account'
import { dayOf } from '@/lib/client/day'
import { screenRequest, sending, useConfirmedChange } from '@/components/procedure/confirmed-change'

const URL = '/api/triage-designations'
const Designation = z.object({ id: z.guid(), scope: z.enum(['cases', 'messages']), userId: z.string(), grantedBy: z.string(), grantedAt: z.string(), expiresAt: z.string(), revokedAt: z.string().nullable() })
type Designation = z.infer<typeof Designation>
const List = z.object({ designations: z.array(Designation) })
const SCOPES = { cases: ['Cases no one handles yet', 'Dossiers sans responsable'], messages: ['Member conversations no one handles yet', 'Conversations de membres sans responsable'] } as const
const LONGEST_DAYS = 90

export function TriageConsole({ organizationId, today }: { organizationId: string; today: string }) {
  const t = useProcedureWords()
  const locale = useLocale()
  const read = useCallback(async () => List.parse(await screenRequest(URL)).designations, [])
  const { value: rows, busy, saved, change, feedback } = useConfirmedChange(read)
  const now = new Date(today)
  const after = (count: number) => dayOf(new Date(now.getTime() + count * 86_400_000))
  const when = (value: string) => new Date(value).toLocaleDateString(locale, { dateStyle: 'long' })
  const live = (row: Designation) => row.revokedAt === null && new Date(row.expiresAt) > now
  return (
    <div className="space-y-6">
      {feedback}
      {rows && (
        <>
          <section aria-labelledby="designations" className="space-y-3">
            <h2 id="designations" className="font-semibold">{t('Designations', 'Désignations')}</h2>
            {!rows.some((row) => live(row) && row.scope === 'cases') && <p className="text-sm">{t('No one can see the cases that have no handler.', 'Personne ne peut voir les dossiers sans responsable.')}</p>}
            {!rows.some((row) => live(row) && row.scope === 'messages') && <p className="text-sm">{t('No one can see the conversations that have no handler.', 'Personne ne peut voir les conversations sans responsable.')}</p>}
            <ul className="space-y-2">
              {rows.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded border p-3 text-sm">
                  <span>
                    <span className="font-medium">{row.userId}</span>{`: ${t(SCOPES[row.scope][0], SCOPES[row.scope][1])}. `}
                    {row.revokedAt ? `${t('Ended on', 'Terminée le')} ${when(row.revokedAt)}` : live(row) ? `${t('Until', 'Jusqu’au')} ${when(row.expiresAt)}` : `${t('Expired on', 'Expirée le')} ${when(row.expiresAt)}`}
                  </span>
                  {live(row) && (
                    <Action disabled={busy} onClick={() => void change(async () => {
                      await screenRequest(`${URL}?designationId=${row.id}`, sending('DELETE'))
                      return (next: Designation[]) => !next.some((other) => other.id === row.id && other.revokedAt === null)
                    }, t('The designation is revoked.', 'La désignation est révoquée.'))}>{t('Revoke the designation of', 'Révoquer la désignation de')} {row.userId}</Action>
                  )}
                </li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="designate" className="space-y-3 rounded border p-4">
            <h2 id="designate" className="font-semibold">{t('Designate someone', 'Désigner une personne')}</h2>
            <p className="text-sm">{t('The person must already handle cases or conversations, and cannot be you.', 'La personne doit déjà traiter des dossiers ou des conversations, et ne peut pas être vous.')}</p>
            <Form key={saved} busy={busy} onSubmit={(form) => void change(async () => {
              const userId = field(form, 'userId')
              const until = field(form, 'until')
              if (!userId || !until) throw new ScreenFailure(t('Choose a person and an end date. Nothing was sent.', 'Choisissez une personne et une date de fin. Rien n’a été envoyé.'))
              const [y, m, d] = until.split('-').map(Number)
              const granted = Designation.parse(await screenRequest(URL, sending('POST', { scope: field(form, 'scope'), userId, expiresAt: new Date(y, m - 1, d).toISOString() })))
              return (next: Designation[]) => next.some((row) => row.id === granted.id && row.revokedAt === null)
            })}>
              <MemberAccount name="userId" label={t('Person', 'Personne')} organizationId={organizationId} required />
              <Select label={t('What they may see and assign', 'Ce que la personne peut voir et attribuer')} name="scope" required>
                {(Object.keys(SCOPES) as Array<keyof typeof SCOPES>).map((scope) => <option key={scope} value={scope}>{t(SCOPES[scope][0], SCOPES[scope][1])}</option>)}
              </Select>
              <Field label={t('Ends on (within 90 days)', 'Prend fin le (d’ici 90 jours)')} name="until" type="date" required min={after(1)} max={after(LONGEST_DAYS)} />
              <Action type="submit" disabled={busy}>{t('Designate', 'Désigner')}</Action>
            </Form>
          </section>
        </>
      )}
    </div>
  )
}
