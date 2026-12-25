'use client'
/**
 * Legal holds: what may not be disposed of, on whose authority, and who released it. A hold is placed by one administrator and released by
 * another; it is never edited or deleted. The storage guards refuse a disposal a live hold covers.
 */
import { useCallback } from 'react'
import { useLocale } from 'next-intl'
import { z } from 'zod'
import { ScreenFailure } from '@/lib/client/api-envelope'
import { DATA_CLASS_WORDS, dataClassName } from '@/lib/retention/data-class-words'
import { field } from '@/lib/governance/authority-client'
import { Action, Area, Check, Field, Form, useProcedureWords } from '@/components/procedure/controls'
import { useConfirmedChange } from '@/components/procedure/confirmed-change'

const Hold = z.object({
  id: z.guid(), data_classes: z.array(z.string()).min(1), resource_ids: z.array(z.string()).nullable(), reason: z.string(), legal_authority: z.string(),
  placed_by: z.string(), placed_at: z.string(), released_by: z.string().nullable(), released_at: z.string().nullable(), release_reason: z.string().nullable(),
})
const HOLDS = '/api/admin/retention/legal-holds'

export function LegalHoldPanel({ api, userId }: { api: (path: string, body?: unknown) => Promise<unknown>; userId: string }) {
  const t = useProcedureWords()
  const locale = useLocale()
  const french = locale.startsWith('fr')
  const read = useCallback(async () => z.object({ holds: z.array(Hold) }).parse(await api(HOLDS)).holds, [api])
  const { value: holds, busy, saved, change, feedback } = useConfirmedChange(read)
  const when = (value: string) => new Date(value).toLocaleString(locale, { dateStyle: 'long', timeStyle: 'short' })
  const person = (id: string) => (id === userId ? t('you', 'vous') : id)
  return (
    <section aria-labelledby="legal-holds" className="space-y-3 rounded border p-4">
      <h2 id="legal-holds">{t('Legal holds', 'Mises en suspens juridiques')}</h2>
      <p>{t('Nothing a live hold covers can be disposed of. A hold is released by an administrator other than the one who placed it, and stays on record.', 'Rien de ce que couvre une mise en suspens en vigueur ne peut être éliminé. Elle est levée par un autre administrateur que celui qui l’a imposée, et demeure consignée.')}</p>
      {feedback}
      {holds?.length === 0 && <p>{t('No hold is recorded.', 'Aucune mise en suspens n’est consignée.')}</p>}
      {holds && holds.length > 0 && (
        <ul className="space-y-3">
          {holds.map((hold) => (
            <li key={hold.id} className="space-y-2 rounded border p-3" data-testid="legal-hold">
              <p className="font-medium">{hold.data_classes.map((id) => dataClassName(id, french)).join(', ')}{hold.resource_ids ? ` · ${t('named records only:', 'fiches nommées seulement :')} ${hold.resource_ids.length}` : ''}</p>
              <p className="whitespace-pre-line">{hold.legal_authority}: {hold.reason}</p>
              <p className="text-sm">{t('Placed by', 'Imposée par')} {person(hold.placed_by)}, {when(hold.placed_at)}</p>
              {hold.released_at && hold.released_by && <p className="text-sm">{t('Released by', 'Levée par')} {person(hold.released_by)}, {when(hold.released_at)}: {hold.release_reason}</p>}
              {!hold.released_at && hold.placed_by === userId && <p className="text-sm">{t('Another administrator must release a hold you placed.', 'Un autre administrateur doit lever une mise en suspens que vous avez imposée.')}</p>}
              {!hold.released_at && hold.placed_by !== userId && (
                <Form busy={busy} onSubmit={(form) => void change(async () => {
                  await api(`${HOLDS}/${hold.id}/release`, { reason: field(form, 'reason') })
                  return (after) => after.some((row) => row.id === hold.id && row.released_at !== null && row.released_by === userId)
                })}>
                  <Area label={t('Why the hold ends (10 to 2,000 characters)', 'Pourquoi la mise en suspens prend fin (de 10 à 2 000 caractères)')} name="reason" required />
                  <Action type="submit" disabled={busy}>{t('Release this hold', 'Lever cette mise en suspens')}</Action>
                </Form>
              )}
            </li>
          ))}
        </ul>
      )}
      {holds && (
        <Form key={saved} busy={busy} onSubmit={(form) => void change(async () => {
          const dataClasses = form.getAll('dataClasses').map(String)
          if (!dataClasses.length) throw new ScreenFailure(t('Choose at least one kind of record. Nothing was sent.', 'Choisissez au moins un type de document. Rien n’a été envoyé.'))
          const resourceIds = field(form, 'resourceIds').split(/[\s,]+/).filter(Boolean)
          if (resourceIds.some((id) => !z.guid().safeParse(id).success)) throw new ScreenFailure(t('A record identifier is not valid. Nothing was sent.', 'Un identifiant de fiche n’est pas valide. Rien n’a été envoyé.'))
          const placed = Hold.parse(await api(HOLDS, { dataClasses, legalAuthority: field(form, 'legalAuthority'), reason: field(form, 'reason'), ...(resourceIds.length ? { resourceIds } : {}) }))
          return (after) => after.some((row) => row.id === placed.id && row.released_at === null)
        })}>
          <fieldset className="space-y-1">
            <legend>{t('What the hold keeps', 'Ce que conserve la mise en suspens')}</legend>
            {Object.keys(DATA_CLASS_WORDS).map((id) => <Check key={id} name="dataClasses" value={id} label={dataClassName(id, french)} />)}
          </fieldset>
          <Field label={t('Legal authority (order, notice of claim, letter)', 'Fondement juridique (ordonnance, avis de réclamation, lettre)')} name="legalAuthority" required minLength={3} maxLength={500} />
          <Area label={t('Reason (10 to 2,000 characters)', 'Motif (de 10 à 2 000 caractères)')} name="reason" required />
          <Area label={t('Only these records (identifiers, one per line; leave blank for all)', 'Seulement ces fiches (identifiants, un par ligne; laisser vide pour toutes)')} name="resourceIds" />
          <Action type="submit" disabled={busy}>{t('Place the hold', 'Imposer la mise en suspens')}</Action>
        </Form>
      )}
    </section>
  )
}
