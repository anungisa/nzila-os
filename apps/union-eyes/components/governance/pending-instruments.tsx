'use client'
/**
 * The mandates and delegations that name the signed-in person and wait for their acceptance. The authority console is for people who already hold an
 * office; a successor or a delegate may hold none yet, so what they must accept is shown on a page every account reaches (Profile). The kernel decides:
 * the acceptance goes through the same route, and is confirmed by reading the instrument again.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale } from 'next-intl'
import { z } from 'zod'
import { failureLanguage, userFailureText } from '@/lib/client/api-envelope'
import { Action, useProcedureWords } from '@/components/procedure/controls'
import { authorityRequest, InstrumentView, post, type InstrumentDisplay } from '@/lib/governance/authority-client'
import { authorityWords } from '@/lib/governance/authority-words'

const LIST = '/api/governance/authority/mandates'
const awaitsAcceptance = (x: InstrumentDisplay) => x.role === 'holder' && x.status === 'active' && x.reasons.includes('NOT_ACCEPTED')

export function PendingInstruments({ organizationId }: { organizationId: string | null | undefined }) {
  return organizationId ? <Pending key={organizationId} /> : null
}

function Pending() {
  const t = useProcedureWords()
  const locale = useLocale()
  const word = (code: string) => authorityWords(code, locale.startsWith('fr'))
  const [instruments, setInstruments] = useState<InstrumentDisplay[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const controller = useRef<AbortController | null>(null)
  const read = useCallback((signal: AbortSignal) => authorityRequest(LIST, z.array(InstrumentView), signal), [])

  useEffect(() => {
    const task = new AbortController()
    controller.current = task
    read(task.signal)
      .then((all) => { if (!task.signal.aborted) setInstruments(all) })
      .catch((problem) => {
        if (!task.signal.aborted) setError(userFailureText(problem, t('What awaits your acceptance could not be read.', 'Impossible de lire ce qui attend votre acceptation.'), failureLanguage(locale)))
      })
    return () => { task.abort(); controller.current?.abort() }
  }, [read, t, locale])

  async function accept(x: InstrumentDisplay) {
    if (busy) return
    const task = new AbortController()
    controller.current = task
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await authorityRequest(`/api/governance/authority/${x.instrumentType === 'mandate' ? 'mandates' : 'delegations'}/${x.id}/accept`, z.unknown(), task.signal, post({}))
      const all = await read(task.signal)
      const after = all.find((y) => y.id === x.id)
      if (!after || awaitsAcceptance(after)) throw new Error('acceptance not read back')
      if (task.signal.aborted) return
      setInstruments(all)
      setNotice(after.effective
        ? t('Accepted. It is now in force.', 'Accepté. Il est maintenant en vigueur.')
        : `${t('Accepted. It is not in force yet:', 'Accepté. Il n’est pas encore en vigueur :')} ${after.reasons.map(word).join(', ')}`)
    } catch (problem) {
      if (!task.signal.aborted) setError(userFailureText(problem, t('The acceptance could not be confirmed. Reload the page before trying again.', 'L’acceptation n’a pas pu être confirmée. Rechargez la page avant de réessayer.'), failureLanguage(locale)))
    } finally {
      if (!task.signal.aborted) setBusy(false)
    }
  }

  const waiting = instruments.filter(awaitsAcceptance)
  if (waiting.length === 0 && !error && !notice) return null
  const day = (value: string) => new Date(value).toLocaleDateString(locale, { dateStyle: 'long' })
  return (
    <section aria-labelledby="pending-instruments" className="mt-6 space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950" data-testid="pending-instruments">
      <h2 id="pending-instruments" className="text-lg font-semibold">{t('Waiting for your acceptance', 'En attente de votre acceptation')}</h2>
      <div aria-live="polite">
        {notice && <p role="status" className="text-sm">{notice}</p>}
        {error && <p role="alert" className="text-sm">{error}</p>}
      </div>
      {waiting.length > 0 && (
        <>
          <p className="text-sm">{t('You have been named. Nothing below has effect until you accept it.', 'Vous avez été désigné. Rien de ce qui suit n’a d’effet avant votre acceptation.')}</p>
          <ul className="space-y-3">
            {waiting.map((x) => (
              <li key={`${x.instrumentType}:${x.id}`} className="space-y-1 rounded border border-amber-300 bg-white p-3 text-sm text-gray-900">
                <p className="font-medium">{word(x.instrumentType)} · {word(x.kind)}</p>
                <p>{t('Powers', 'Pouvoirs')} : {x.powers.map(word).join(', ')}</p>
                <p>{t('From', 'Du')} {day(x.effectiveAt)}{x.expiresAt ? ` ${t('to', 'au')} ${day(x.expiresAt)}` : ''}</p>
                <Action disabled={busy} onClick={() => void accept(x)}>{t('Accept', 'Accepter')}</Action>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
