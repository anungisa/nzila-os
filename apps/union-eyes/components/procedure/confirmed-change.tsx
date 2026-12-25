'use client'
/**
 * A screen over one server record or list, changed only through the server: every change is read back, and it is said to be saved only when
 * what was read back shows it. A failed read is an error, never an empty list.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale } from 'next-intl'
import { failureLanguage, isRecord, readApiFailure, userFailureText } from '@/lib/client/api-envelope'
import { useProcedureWords } from './controls'

/** The payload of an answer, with or without the `{ success, data }` envelope; a refusal is thrown with what the server stated. */
export async function screenRequest(url: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin', ...init })
  if (!response.ok) throw await readApiFailure(response)
  const body: unknown = await response.json()
  return isRecord(body) && 'data' in body ? body.data : body
}
export const sending = (method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body?: unknown, headers: Record<string, string> = {}): RequestInit =>
  body === undefined ? { method, headers } : { method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }

/** `read` must be stable. `change` runs the request and answers with the question to ask of what is read back. */
export function useConfirmedChange<T>(read: () => Promise<T>) {
  const t = useProcedureWords()
  const locale = useLocale()
  const live = useRef(true)
  const running = useRef(false)
  const [value, setValue] = useState<T | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  /** Grows with each confirmed change: a form keyed by it starts empty again. */
  const [saved, setSaved] = useState(0)
  const say = useCallback((problem: unknown, changing: boolean) => userFailureText(problem, changing
    ? t('This could not be confirmed. Reload the page before trying again.', 'Ceci n’a pas pu être confirmé. Rechargez la page avant de réessayer.')
    : t('This could not be loaded. Reload the page to try again.', 'Le chargement a échoué. Rechargez la page pour réessayer.'), failureLanguage(locale)), [t, locale])
  useEffect(() => {
    live.current = true
    let current = true
    read().then((next) => { if (current) setValue(() => next) }, (problem) => { if (current) setError(say(problem, false)) })
    return () => { current = false; live.current = false }
  }, [read, say])
  async function change(work: () => Promise<(after: T) => boolean>, done = t('Saved and read back from the server.', 'Enregistré et relu depuis le serveur.')) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const shows = await work()
      const after = await read()
      if (!live.current) return
      setValue(() => after)
      if (!shows(after)) throw new Error('not read back')
      setSaved((n) => n + 1)
      setNotice(done)
    } catch (problem) {
      if (live.current) setError(say(problem, true))
    } finally {
      running.current = false
      if (live.current) setBusy(false)
    }
  }
  return {
    value, busy, saved, change,
    feedback: (
      <div aria-live="polite">
        {notice && <p role="status" className="text-sm">{notice}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
    ),
  }
}
