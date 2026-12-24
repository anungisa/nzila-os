'use client'
/**
 * Totals of what members chose to share, for the holder of a live grant, and the grants, for the administrator whose mandate covers them.
 * Reading the totals is itself recorded as a disclosure, so it happens on request and never by opening the page.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale } from 'next-intl'
import { z } from 'zod'
import { failureLanguage, userFailureText } from '@/lib/client/api-envelope'
import { authorityRequest, field, post } from '@/lib/governance/authority-client'
import { Action, Field, Form, useProcedureWords } from '@/components/procedure/controls'
import { MemberAccount } from '@/components/procedure/member-account'
import { TOTAL_WORDS } from './equity-words'

const Totals = z.object({ data: z.record(z.string(), z.unknown()), suppression: z.object({ minimumCellSize: z.number().int(), fields: z.array(z.string()) }) })
const Grant = z.object({ id: z.guid(), granteeUserId: z.string(), minimumCellSize: z.number().int(), grantedBy: z.string(), expiresAt: z.string(), revokedAt: z.string().nullable() })
const Grants = z.object({ grants: z.array(Grant) })
const GRANTS = '/api/equity/disclosure-grants'

export function EquityMonitoring({ organizationId, administers }: { organizationId: string; administers: boolean }) {
  const t = useProcedureWords()
  const locale = useLocale()
  const [totals, setTotals] = useState<z.infer<typeof Totals> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  async function read() {
    const c = new AbortController()
    controller.current = c
    setBusy(true)
    setError(null)
    setTotals(null)
    try {
      const next = await authorityRequest('/api/equity/monitoring', Totals, c.signal)
      if (!c.signal.aborted) setTotals(next)
    } catch (problem) {
      if (!c.signal.aborted) setError(userFailureText(problem, t('The totals could not be read.', 'Les totaux n’ont pas pu être lus.'), failureLanguage(locale)))
    } finally {
      if (!c.signal.aborted) setBusy(false)
    }
  }
  return (
    <div className="space-y-6" data-testid="equity-monitoring">
      <section aria-labelledby="equity-totals" className="space-y-3 rounded border p-4">
        <h2 id="equity-totals" className="text-lg font-semibold">{t('Totals', 'Totaux')}</h2>
        <p className="text-sm">{t('Each reading is recorded in the audit log. A number that could point to a person is withheld.', 'Chaque lecture est consignée au journal d’audit. Un nombre qui pourrait désigner une personne est retenu.')}</p>
        <Action disabled={busy} onClick={() => void read()}>{t('Read the totals', 'Lire les totaux')}</Action>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {totals && (
          <dl className="grid gap-2 text-sm md:grid-cols-2" data-testid="equity-totals-list">
            {TOTAL_WORDS.map(([name, words]) => {
              const value = totals.data[name]
              return (
                <div key={name}>
                  <dt className="font-medium">{t(...words)}</dt>
                  <dd>{typeof value === 'number' ? value : `${t('Withheld: fewer than', 'Retenu : moins de')} ${totals.suppression.minimumCellSize}, ${t('or it would reveal one that is', 'ou révélerait un nombre qui l’est')}`}</dd>
                </div>
              )
            })}
          </dl>
        )}
      </section>
      {administers && <EquityGrants organizationId={organizationId} />}
    </div>
  )
}

function EquityGrants({ organizationId }: { organizationId: string }) {
  const t = useProcedureWords()
  const locale = useLocale()
  const [grants, setGrants] = useState<z.infer<typeof Grant>[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [added, setAdded] = useState(0)
  const controller = useRef<AbortController | null>(null)
  const say = useCallback((problem: unknown) => userFailureText(problem, t('This could not be confirmed. Reload the page before trying again.', 'Ceci n’a pas pu être confirmé. Rechargez la page avant de réessayer.'), failureLanguage(locale)), [t, locale])
  useEffect(() => {
    const task = new AbortController()
    controller.current = task
    authorityRequest(GRANTS, Grants, task.signal).then(({ grants: all }) => { if (!task.signal.aborted) setGrants(all) }, (problem) => { if (!task.signal.aborted) setError(say(problem)) })
    return () => { task.abort(); controller.current?.abort() }
  }, [say])
  async function run(work: (signal: AbortSignal) => Promise<(after: z.infer<typeof Grant>[]) => boolean>) {
    if (busy) return
    const c = new AbortController()
    controller.current = c
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const holds = await work(c.signal)
      const { grants: after } = await authorityRequest(GRANTS, Grants, c.signal)
      if (c.signal.aborted) return
      setGrants(after)
      if (!holds(after)) throw new Error('not read back')
      setAdded((n) => n + 1)
      setNotice(t('Saved and read back from the server.', 'Enregistré et relu depuis le serveur.'))
    } catch (problem) {
      if (!c.signal.aborted) setError(say(problem))
    } finally {
      if (!c.signal.aborted) setBusy(false)
    }
  }
  const day = (value: string) => new Date(value).toLocaleDateString(locale, { dateStyle: 'long' })
  const live = (grant: z.infer<typeof Grant>) => grant.revokedAt === null && new Date(grant.expiresAt).getTime() > Date.now()
  return (
    <section aria-labelledby="equity-grants" className="space-y-3 rounded border p-4">
      <h2 id="equity-grants" className="text-lg font-semibold">{t('Who may read the totals', 'Qui peut lire les totaux')}</h2>
      <p className="text-sm">{t('A grant opens totals only, for at most one year. It takes a governance review mandate that carries this power, and you cannot grant it to yourself.', 'Une autorisation n’ouvre que des totaux, pour un an au plus. Elle exige un mandat d’examen de gouvernance comportant ce pouvoir, et vous ne pouvez pas vous l’accorder.')}</p>
      <div aria-live="polite">
        {notice && <p role="status" className="text-sm">{notice}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
      {grants && (
        <>
          {grants.length === 0 && <p className="text-sm">{t('No grant has been made.', 'Aucune autorisation n’a été accordée.')}</p>}
          <ul className="space-y-2 text-sm">
            {grants.map((grant) => (
              <li key={grant.id} className="flex flex-wrap items-center gap-2">
                <span>{grant.granteeUserId} · {t('groups of at least', 'groupes d’au moins')} {grant.minimumCellSize} · {grant.revokedAt ? `${t('revoked', 'révoquée')} ${day(grant.revokedAt)}` : `${live(grant) ? t('until', 'jusqu’au') : t('expired', 'expirée le')} ${day(grant.expiresAt)}`}</span>
                {live(grant) && <Action disabled={busy} onClick={() => void run(async (signal) => {
                  await authorityRequest(GRANTS, z.object({ status: z.literal('revoked') }), signal, { ...post({ grantId: grant.id }), method: 'DELETE' })
                  return (after) => after.some((g) => g.id === grant.id && g.revokedAt !== null)
                })}>{t('Revoke', 'Révoquer')}</Action>}
              </li>
            ))}
          </ul>
          <Form key={added} busy={busy} onSubmit={(form) => void run(async (signal) => {
            const until = new Date(`${field(form, 'until')}T23:59:59`)
            const { grant } = await authorityRequest(GRANTS, z.object({ grant: z.object({ id: z.guid() }) }), signal, post({ granteeUserId: field(form, 'granteeUserId'), expiresAt: until.toISOString(), aggregateOnly: true, minimumCellSize: Number(field(form, 'minimumCellSize')) }))
            return (after) => after.some((g) => g.id === grant.id && g.revokedAt === null)
          })}>
            <MemberAccount label={t('Person', 'Personne')} name="granteeUserId" organizationId={organizationId} required />
            <Field label={t('Until (at most one year)', 'Jusqu’au (un an au plus)')} name="until" type="date" required />
            <Field label={t('Smallest group shown (10 to 100 people)', 'Plus petit groupe affiché (de 10 à 100 personnes)')} name="minimumCellSize" type="number" min={10} max={100} value={10} required />
            <Action type="submit" disabled={busy}>{t('Grant access to the totals', 'Autoriser la lecture des totaux')}</Action>
          </Form>
        </>
      )}
    </section>
  )
}
