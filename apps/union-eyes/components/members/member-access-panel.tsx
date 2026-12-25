'use client'
/**
 * Whether this member can still enter the organization, and the administrator's control over it. Shown only to someone the route lets read it.
 * Ending access ends the sessions at once; the person's record, cases and history stay as they are.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { useLocale } from 'next-intl'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { useProcedureWords } from '@/components/procedure/controls'
import { envelopeData, readApiFailure, userFailureText } from '@/lib/client/api-envelope'
import { membershipRead, MembershipClientError } from '@/lib/membership/lifecycle/client'

const viewSchema = z.object({ memberId: z.string(), access: z.enum(['open', 'ended']), own: z.boolean(), office: z.boolean() })
type View = z.infer<typeof viewSchema>

export function MemberAccessPanel({ memberId }: { memberId: string }) {
  const t = useProcedureWords()
  const language = useLocale().startsWith('fr') ? 'fr' : 'en'
  const field = useId()
  const [view, setView] = useState<View | null>(null)
  const [hidden, setHidden] = useState(false)
  const [reason, setReason] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const url = `/api/members/${encodeURIComponent(memberId)}/access`

  useEffect(() => {
    const controller = new AbortController()
    membershipRead(url, controller.signal)
      .then((body) => { if (!controller.signal.aborted) setView(viewSchema.parse(body)) })
      .catch((problem: unknown) => {
        if (controller.signal.aborted) return
        if (problem instanceof MembershipClientError && [403, 404].includes(problem.status)) setHidden(true)
        else setError(userFailureText(problem, t('This person’s access could not be read.', 'L’accès de cette personne n’a pas pu être lu.'), language))
      })
    return () => controller.abort()
  }, [url, t, language])

  const change = useCallback(async (action: 'end' | 'restore') => {
    setBusy(true); setError(''); setNotice('')
    try {
      const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, reason: reason.trim() }) })
      if (!response.ok) throw await readApiFailure(response)
      setView(viewSchema.parse(envelopeData(await response.json()))); setReason(''); setConfirming(false)
      setNotice(action === 'end'
        ? t('Access ended. Any open session was closed.', 'Accès retiré. Toute session ouverte a été fermée.')
        : t('Access restored. The person signs in again as usual.', 'Accès rétabli. La personne ouvre une session comme d’habitude.'))
    } catch (problem) {
      setError(userFailureText(problem, t('The change could not be confirmed. Reload this page to see the current state.', 'La modification n’a pas pu être confirmée. Rechargez cette page pour voir l’état actuel.'), language))
    } finally { setBusy(false) }
  }, [url, reason, t, language])

  if (hidden) return null
  const ended = view?.access === 'ended'
  const ready = reason.trim().length >= 3 && !busy
  return (
    <section aria-labelledby={`${field}-heading`} className="space-y-3 rounded border p-4">
      <h2 id={`${field}-heading`} className="text-lg font-semibold">{t('Access to this organization', 'Accès à cette organisation')}</h2>
      {view && <p>{ended
        ? t('This person’s access has ended. They cannot sign in to this organization.', 'L’accès de cette personne a pris fin. Elle ne peut plus ouvrir de session dans cette organisation.')
        : t('This person’s access has not been ended.', 'L’accès de cette personne n’a pas été retiré.')}</p>}
      {view?.own && <p>{t('Another administrator must change your own access.', 'Une autre personne administratrice doit modifier votre propre accès.')}</p>}
      {view && ended && view.office && <p>{t('This person holds an office. Restoring their access needs an independent approval and cannot be done here.', 'Cette personne occupe une fonction. Rétablir son accès exige une approbation indépendante et ne peut pas se faire ici.')}</p>}
      {view && !view.own && !(ended && view.office) && (
        <div className="space-y-3">
          <div>
            <label htmlFor={`${field}-reason`} className="block text-sm font-medium">{t('Reason (kept in the audit record)', 'Motif (conservé dans le registre de vérification)')}</label>
            <input id={`${field}-reason`} value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} className="mt-1 w-full rounded border p-2" />
          </div>
          {ended
            ? <Button type="button" disabled={!ready} onClick={() => void change('restore')}>{t('Restore access', 'Rétablir l’accès')}</Button>
            : !confirming
              ? <Button type="button" variant="destructive" disabled={!ready} onClick={() => setConfirming(true)}>{t('End access', 'Retirer l’accès')}</Button>
              : (
                <div role="group" aria-label={t('Confirm', 'Confirmer')} className="space-y-2">
                  <p>{t('Their sessions close at once. Their record, cases and history stay. Cases they were handling need another representative.', 'Ses sessions se ferment immédiatement. Son dossier, ses cas et son historique restent. Les cas dont cette personne s’occupait exigent une autre personne représentante.')}
                    {view.office && ` ${t('This person holds an office: their access cannot be restored here.', 'Cette personne occupe une fonction : son accès ne pourra pas être rétabli ici.')}`}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="destructive" disabled={!ready} onClick={() => void change('end')}>{t('End access now', 'Retirer l’accès maintenant')}</Button>
                    <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>{t('Keep access', 'Conserver l’accès')}</Button>
                  </div>
                </div>
              )}
        </div>
      )}
      <p role="status">{notice}</p>
      {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
    </section>
  )
}
