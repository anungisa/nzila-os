'use client'
/**
 * A member's own voluntary equity information: the reviewed notice, their agreement to it, what they shared, and its withdrawal, which erases it.
 * Nothing is asked before the member agrees, and nothing they shared is shown to anyone else; the routes hold both.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale } from 'next-intl'
import { z } from 'zod'
import { failureLanguage, userFailureText } from '@/lib/client/api-envelope'
import { AuthorityRequestError, authorityRequest, field, post } from '@/lib/governance/authority-client'
import { Action, Check, Field, Form, Select, useProcedureWords } from '@/components/procedure/controls'
import { GENDER_WORDS, INDIGENOUS_WORDS, YES_NO_QUESTIONS } from './equity-words'

const Consent = z.object({
  notice: z.object({ id: z.guid(), version: z.number().int(), notice: z.record(z.string(), z.unknown()), retentionDays: z.number().int() }),
  consent: z.object({ id: z.guid(), noticeVersionId: z.guid(), grantedAt: z.string() }).nullable(),
})
const Shared = z.object({
  data: z.object({
    genderIdentity: z.string().optional(), indigenousIdentity: z.array(z.string()).optional(),
    racialized: z.boolean().optional(), personWithDisability: z.boolean().optional(), lgbtq2Plus: z.boolean().optional(),
  }).nullable(),
  retentionUntil: z.string().optional(),
})
type Answers = z.infer<typeof Shared>['data']
/** `notice` is null while no reviewed notice is in force: nothing can be agreed to, but what was stored can still be read and erased. */
interface Mine { notice: z.infer<typeof Consent>['notice'] | null; consent: z.infer<typeof Consent>['consent']; shared: z.infer<typeof Shared> }
const QUESTIONS = Object.keys(YES_NO_QUESTIONS) as Array<keyof typeof YES_NO_QUESTIONS>

/** Only what the member answered: a question left alone is not sent, so "not answered" is never stored as "no". */
function answersOf(form: FormData): NonNullable<Answers> {
  const gender = field(form, 'genderIdentity')
  const indigenous = form.getAll('indigenousIdentity').map(String)
  return {
    ...(gender ? { genderIdentity: gender } : {}),
    ...(indigenous.length ? { indigenousIdentity: indigenous } : {}),
    ...Object.fromEntries(QUESTIONS.filter((q) => field(form, q)).map((q) => [q, field(form, q) === 'yes'])),
  }
}
const same = (a: Answers, b: Answers) => {
  const text = (x: Answers) => JSON.stringify(Object.entries(x ?? {}).sort(([p], [q]) => p.localeCompare(q)))
  return text(a) === text(b)
}

export function EquitySelfIdentification() {
  const t = useProcedureWords()
  const locale = useLocale()
  const french = locale.startsWith('fr')
  const [mine, setMine] = useState<Mine | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const say = useCallback((problem: unknown) => userFailureText(problem, t('This could not be confirmed. Reload the page before trying again.', 'Ceci n’a pas pu être confirmé. Rechargez la page avant de réessayer.'), failureLanguage(locale)), [t, locale])
  const read = useCallback(async (signal: AbortSignal): Promise<Mine> => {
    const held = await authorityRequest('/api/equity/consent', Consent, signal).catch((problem: unknown) => {
      if (problem instanceof AuthorityRequestError && problem.status === 501) return { notice: null, consent: null }
      throw problem
    })
    return { ...held, shared: await authorityRequest('/api/equity/self-identify', Shared, signal) }
  }, [])

  useEffect(() => {
    const task = new AbortController()
    controller.current = task
    read(task.signal).then((next) => { if (!task.signal.aborted) setMine(next) }, (problem) => {
      if (!task.signal.aborted) setError(say(problem))
    })
    return () => { task.abort(); controller.current?.abort() }
  }, [read, say])

  function run(work: (signal: AbortSignal) => Promise<unknown>, holds: (after: Mine) => boolean, done: string) {
    if (busy) return
    const c = new AbortController()
    controller.current = c
    setBusy(true)
    setError(null)
    setNotice(null)
    void (async () => {
      try {
        await work(c.signal)
        const after = await read(c.signal)
        if (c.signal.aborted) return
        setMine(after)
        if (!holds(after)) throw new Error('not read back')
        setNotice(done)
      } catch (problem) {
        if (!c.signal.aborted) setError(say(problem))
      } finally {
        if (!c.signal.aborted) setBusy(false)
      }
    })()
  }

  const current = mine?.notice ?? null
  const text = current?.notice[french ? 'fr' : 'en']
  const readable = typeof text === 'string' && text.trim() !== ''
  const agreed = Boolean(mine?.consent)
  const outdated = Boolean(mine?.consent && current && mine.consent.noticeVersionId !== current.id)
  const shared = mine?.shared.data ?? null
  const yesNo = (value: boolean | undefined) => (value === undefined ? '' : value ? 'yes' : 'no')
  return (
    <div className="space-y-6" data-testid="equity-self-identification">
      <div aria-live="polite">
        {notice && <p role="status" className="text-sm">{notice}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
      {!mine && !error && <p role="status">{t('Loading…', 'Chargement…')}</p>}
      {mine && !current && <p role="status" className="text-sm">{shared
        ? t('No reviewed notice is in force, so nothing new is asked. You can still read and erase what you shared earlier.', 'Aucun avis révisé n’est en vigueur : rien de nouveau n’est demandé. Vous pouvez encore lire et effacer ce que vous avez déclaré.')
        : t('Your organization has no reviewed notice for this in force, so nothing is asked. No answer of yours is kept.', 'Votre organisation n’a aucun avis révisé en vigueur à ce sujet : rien n’est demandé. Aucune réponse de votre part n’est conservée.')}</p>}
      {mine && current && (
        <section aria-labelledby="equity-notice" className="space-y-3 rounded border p-4">
          <h2 id="equity-notice" className="text-lg font-semibold">{t('What this is for', 'À quoi cela sert')}</h2>
          {readable
            ? <p className="whitespace-pre-line text-sm">{text}</p>
            : <p className="text-sm">{t('The notice is not available in English, so you cannot agree to it here.', 'L’avis n’est pas offert en français; vous ne pouvez donc pas y consentir ici.')}</p>}
          <p className="text-sm">{t('Sharing is your choice and changes nothing about your membership, your work or your cases. Only you can read your answers; others see totals, never a group of fewer than ten people. Answers are erased', 'La déclaration est volontaire et ne change rien à votre adhésion, à votre emploi ni à vos dossiers. Vous seul pouvez lire vos réponses; les autres voient des totaux, jamais un groupe de moins de dix personnes. Les réponses sont effacées')} {current.retentionDays} {t('days after you save them, or as soon as you withdraw.', 'jours après leur enregistrement, ou dès que vous retirez votre accord.')}</p>
          {outdated && <p className="text-sm">{t('You agreed to an earlier notice. Read this one before you agree to it.', 'Vous avez accepté un avis antérieur. Lisez celui-ci avant de l’accepter.')}</p>}
          {(!agreed || outdated) && readable && (
            <Action disabled={busy} onClick={() => run(
              (signal) => authorityRequest('/api/equity/consent', z.object({ consent: z.object({ id: z.guid() }) }), signal, post({ noticeVersionId: current.id, granted: true })),
              (after) => after.consent?.noticeVersionId === current.id,
              t('Your agreement is recorded. You can now answer what you wish.', 'Votre accord est consigné. Vous pouvez maintenant répondre à ce que vous voulez.'),
            )}>{t('I agree', 'J’accepte')}</Action>
          )}
        </section>
      )}
      {mine && (agreed || shared) && (
        <section aria-labelledby="equity-answers" className="space-y-3 rounded border p-4">
          <h2 id="equity-answers" className="text-lg font-semibold">{shared ? t('What you shared', 'Ce que vous avez déclaré') : t('Your answers', 'Vos réponses')}</h2>
          {agreed ? <>
          <p className="text-sm">{t('Answer only what you wish. Saving replaces your earlier answers.', 'Répondez seulement à ce que vous voulez. L’enregistrement remplace vos réponses précédentes.')}{mine.shared.retentionUntil ? ` ${t('Kept until', 'Conservé jusqu’au')} ${new Date(mine.shared.retentionUntil).toLocaleDateString(locale, { dateStyle: 'long' })}.` : ''}</p>
          <Form key={JSON.stringify(shared)} busy={busy} onSubmit={(form) => {
            const answers = answersOf(form)
            if (Object.keys(answers).length === 0) {
              setNotice(null)
              setError(t('Answer at least one question, or leave the page: nothing was saved.', 'Répondez à au moins une question ou quittez la page : rien n’a été enregistré.'))
              return
            }
            run((signal) => authorityRequest('/api/equity/self-identify', z.object({ status: z.literal('stored') }), signal, post(answers)), (after) => same(after.shared.data, answers), t('Saved and read back from the server.', 'Enregistré et relu depuis le serveur.'))
          }}>
            <Select label={t('My gender', 'Mon genre')} name="genderIdentity" defaultValue={shared?.genderIdentity ?? ''}>
              {Object.entries(GENDER_WORDS).map(([value, words]) => <option key={value} value={value}>{t(...words)}</option>)}
            </Select>
            <fieldset className="space-y-1 rounded border p-3">
              <legend className="px-1 text-sm">{t('I am Indigenous', 'Je suis une personne autochtone')}</legend>
              {Object.entries(INDIGENOUS_WORDS).map(([value, words]) => <Check key={value} name="indigenousIdentity" value={value} label={t(...words)} checked={shared?.indigenousIdentity?.includes(value)} />)}
            </fieldset>
            {QUESTIONS.map((question) => (
              <Select key={question} label={t(...YES_NO_QUESTIONS[question])} name={question} defaultValue={yesNo(shared?.[question])}>
                <option value="yes">{t('Yes', 'Oui')}</option>
                <option value="no">{t('No', 'Non')}</option>
              </Select>
            ))}
            <Action type="submit" disabled={busy}>{t('Save my answers', 'Enregistrer mes réponses')}</Action>
          </Form>
          </> : <ul className="list-disc space-y-1 pl-5 text-sm">
            {shared?.genderIdentity && <li>{t('My gender', 'Mon genre')}{t(': ', ' : ')}{GENDER_WORDS[shared.genderIdentity] ? t(...GENDER_WORDS[shared.genderIdentity]!) : '—'}</li>}
            {shared?.indigenousIdentity?.map((value) => <li key={value}>{t('I am Indigenous', 'Je suis une personne autochtone')}{t(': ', ' : ')}{INDIGENOUS_WORDS[value] ? t(...INDIGENOUS_WORDS[value]!) : '—'}</li>)}
            {QUESTIONS.filter((question) => shared?.[question] !== undefined).map((question) => <li key={question}>{t(...YES_NO_QUESTIONS[question])}{t(': ', ' : ')}{shared![question] ? t('Yes', 'Oui') : t('No', 'Non')}</li>)}
          </ul>}
          <div className="space-y-3 border-t pt-3">
            <h3 className="font-semibold">{t('Withdraw', 'Retirer mon accord')}</h3>
            <p className="text-sm">{t('Withdrawing erases your answers at once. You may agree again later.', 'Le retrait efface immédiatement vos réponses. Vous pourrez accepter de nouveau plus tard.')}</p>
            <Form busy={busy} onSubmit={(form) => run(
              (signal) => authorityRequest('/api/equity/consent', z.object({ status: z.literal('withdrawn') }), signal, { ...post({ reason: field(form, 'reason') || 'No reason given' }), method: 'DELETE' }),
              (after) => after.consent === null && after.shared.data === null,
              t('Withdrawn. Your answers were erased.', 'Accord retiré. Vos réponses ont été effacées.'),
            )}>
              <Field label={t('Reason (optional)', 'Motif (facultatif)')} name="reason" maxLength={500} />
              <Action type="submit" disabled={busy}>{t('Withdraw and erase', 'Retirer et effacer')}</Action>
            </Form>
          </div>
        </section>
      )}
    </div>
  )
}
