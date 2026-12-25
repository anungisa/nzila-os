'use client'
/**
 * Preparing a vote held on paper or by a provider, and recording what it decided. The rule and the way the vote is held are fixed with the draft, the
 * voter list is drawn once from the membership record, and the certified counts are recorded once. The server decides every step; each one is read back.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale } from 'next-intl'
import { ZodError } from 'zod'
import { failureLanguage, userFailureText } from '@/lib/client/api-envelope'
import { rightsReason } from '@/lib/membership/lifecycle/rights-words'
import { CANADIAN_TIME_ZONES, TIME_ZONE_WORDS, showInZone } from '@/lib/time/zoned-instant'
import {
  cancelSession, createDraft, decideVoter, governanceOf, isSecretByRule, readResult, readSessions, readVoters, recordResult, takeSnapshot, UnreadableTime,
  type DecisionOutcome, type ResultDisplay, type SessionDisplay, type VoterListDisplay,
} from '@/lib/voting/administration-client'
import { RESOLUTION_BASES, VOTER_LIST_STATES } from '@/lib/voting/eligibility-resolution-contract'
import { VOTING_MEETING_TYPES, VOTING_SESSION_TYPES } from '@/lib/voting/session-input'
import { loadUnits } from '@/components/union-structure/structure-data'
import { Action, Area, Check, Field, Form, Select, control, useProcedureWords } from '@/components/procedure/controls'
import { BASIS_WORDS, MEETING_TYPE_WORDS, OUTCOME_WORDS, SESSION_TYPE_WORDS, STATUS_WORDS, VOTER_STATE_WORDS } from './voting-words'

type Words = (en: string, fr: string) => string
type Run = (task: (signal: AbortSignal) => Promise<string | void>) => void
type VoterState = VoterListDisplay['state']
interface Opened { session: SessionDisplay; voters: VoterListDisplay | null; votersRefusal: string | null; result: ResultDisplay | null }
type Unit = { id: string; name: string }

const wordOf = (table: Readonly<Record<string, readonly [string, string]>>, code: string, t: Words) => (table[code] ? t(...table[code]) : t('Not named here', 'Sans nom ici'))
const panel = 'space-y-3 rounded border p-4'

export function VotingAdministration() {
  const t = useProcedureWords()
  const locale = useLocale()
  const [sessions, setSessions] = useState<SessionDisplay[] | null>(null)
  const [opened, setOpened] = useState<Opened | null>(null)
  const [units, setUnits] = useState<Unit[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [drafts, setDrafts] = useState(0)
  const controller = useRef<AbortController | null>(null)
  const say = useCallback((problem: unknown) => {
    if (problem instanceof ZodError) return t('Check the required fields. Nothing was submitted.', 'Vérifiez les champs requis. Rien n’a été soumis.')
    if (problem instanceof UnreadableTime) return t('One of the times does not exist in the time zone of this vote. Nothing was submitted.', 'Une des heures n’existe pas dans le fuseau horaire de ce vote. Rien n’a été soumis.')
    return userFailureText(problem, t('This could not be confirmed. Reload the page before trying again.', 'Ceci n’a pas pu être confirmé. Rechargez la page avant de réessayer.'), failureLanguage(locale))
  }, [t, locale])

  useEffect(() => {
    const task = new AbortController()
    controller.current = task
    readSessions(task.signal)
      .then((all) => { if (!task.signal.aborted) setSessions(all) })
      .catch((problem) => { if (!task.signal.aborted) setError(say(problem)) })
    // The units only narrow a voter list: without them the list can still be drawn for the whole membership.
    loadUnits().then((all) => { if (!task.signal.aborted) setUnits(all.map(({ id, name }) => ({ id, name }))) }, () => undefined)
    return () => { task.abort(); controller.current?.abort() }
  }, [say])

  const open = useCallback(async (id: string, signal: AbortSignal, state: VoterState = 'undecided', page = 1): Promise<Opened> => {
    const all = await readSessions(signal)
    const session = all.find((s) => s.id === id)
    if (!session) throw new Error('session not read back')
    const [voters, result] = await Promise.all([
      readVoters(id, state, page, signal).then((list) => ({ list, refusal: null }), (problem) => ({ list: null, refusal: say(problem) })),
      session.status === 'closed' ? readResult(id, signal) : null,
    ])
    const next = { session, voters: voters.list, votersRefusal: voters.refusal, result }
    if (!signal.aborted) { setSessions(all); setOpened(next) }
    return next
  }, [say])

  const run: Run = (task) => {
    if (busy) return
    controller.current?.abort()
    const c = new AbortController()
    controller.current = c
    setBusy(true)
    setError(null)
    setNotice(null)
    task(c.signal)
      .then((message) => { if (!c.signal.aborted && message) setNotice(message) })
      .catch((problem) => { if (!c.signal.aborted) setError(say(problem)) })
      .finally(() => { if (!c.signal.aborted) setBusy(false) })
  }
  const saved = t('Saved and read back from the server.', 'Enregistré et relu depuis le serveur.')

  return (
    <div className="space-y-6" data-testid="voting-administration">
      <div aria-live="polite">
        {notice && <p role="status" className="text-sm">{notice}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
      <section aria-labelledby="votes-list" className={panel}>
        <h2 id="votes-list" className="text-lg font-semibold">{t('Recorded votes', 'Votes consignés')}</h2>
        {sessions === null ? !error && <p role="status">{t('Loading…', 'Chargement…')}</p>
          : sessions.length === 0 ? <p className="text-sm">{t('No vote has been prepared yet.', 'Aucun vote n’a encore été préparé.')}</p>
            : (
              <ul className="space-y-2 text-sm">
                {sessions.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center gap-2">
                    <span>{s.title} · {wordOf(SESSION_TYPE_WORDS, s.type, t)} · {wordOf(STATUS_WORDS, s.status, t)}{s.externalResultRecorded ? ` · ${t('result recorded', 'résultat consigné')}` : ''}</span>
                    <Action disabled={busy} onClick={() => run(async (signal) => { await open(s.id, signal) })}>{t('Open', 'Ouvrir')}{' '}<span className="sr-only">{s.title}</span></Action>
                  </li>
                ))}
              </ul>
            )}
      </section>
      {opened && (
        <OpenedVote
          key={opened.session.id}
          opened={opened}
          units={units}
          busy={busy}
          onList={(state, page) => run(async (signal) => { await open(opened.session.id, signal, state, page) })}
          onSnapshot={(form, zone, attendance) => run(async (signal) => {
            const taken = await takeSnapshot(opened.session, form, zone, attendance, signal)
            const after = await open(opened.session.id, signal)
            const counts = after.voters?.counts
            if (!counts || counts.eligible !== taken.eligible || counts.not_eligible !== taken.notEligible || counts.undecided !== taken.requiresReview) throw new Error('voter list not read back')
            return saved
          })}
          onDecide={(memberId, form) => run(async (signal) => {
            const { state } = await decideVoter(opened.session.id, memberId, form, signal)
            const after = await readVoters(opened.session.id, state, 1, signal)
            if (after.entries.length === 0) throw new Error('decision not read back')
            await open(opened.session.id, signal)
            return saved
          })}
          onResult={(form, zone, options) => run(async (signal) => {
            await recordResult(opened.session.id, form, zone, options, signal)
            const after = await open(opened.session.id, signal)
            if (!after.session.externalResultRecorded || !after.result?.externalResult) throw new Error('result not read back')
            return saved
          })}
          onCancel={() => run(async (signal) => {
            await cancelSession(opened.session.id, signal)
            const after = await open(opened.session.id, signal)
            if (after.session.status !== 'cancelled') throw new Error('cancellation not read back')
            return saved
          })}
        />
      )}
      <DraftForm key={drafts} busy={busy} onCreate={(form) => run(async (signal) => {
        const after = await open(await createDraft(form, signal), signal)
        if (after.session.title !== String(form.get('title')).trim()) throw new Error('draft not read back')
        setDrafts((n) => n + 1)
        return saved
      })} />
    </div>
  )
}

function DraftForm({ busy, onCreate }: { busy: boolean; onCreate: (form: FormData) => void }) {
  const t = useProcedureWords()
  const [type, setType] = useState('')
  const [quorum, setQuorum] = useState(true)
  return (
    <section aria-labelledby="vote-draft" className={panel}>
      <h2 id="vote-draft" className="text-lg font-semibold">{t('Prepare a vote', 'Préparer un vote')}</h2>
      <p className="text-sm">{t('The rule and the way the vote is held are fixed here. They cannot change afterwards: cancel the vote and prepare it again.', 'La règle et la façon de tenir le vote sont fixées ici. Elles ne changent plus ensuite : annulez le vote et préparez-le de nouveau.')}</p>
      <Form busy={busy} onSubmit={onCreate}>
        <Field label={t('Title', 'Titre')} name="title" required maxLength={255} />
        <Area label={t('What is being decided (optional)', 'Ce qui est décidé (facultatif)')} name="description" />
        <div className="grid gap-4 md:grid-cols-2">
          <Select label={t('Kind of vote', 'Genre de vote')} name="type" required value={type} onChange={setType}>
            {VOTING_SESSION_TYPES.map((k) => <option key={k} value={k}>{t(...SESSION_TYPE_WORDS[k])}</option>)}
          </Select>
          <Select label={t('Held at', 'Tenu lors de')} name="meetingType" required>
            {VOTING_MEETING_TYPES.map((k) => <option key={k} value={k}>{t(...MEETING_TYPE_WORDS[k])}</option>)}
          </Select>
          <Select label={t('Time zone of the vote', 'Fuseau horaire du vote')} name="timeZone" required defaultValue="America/Toronto">
            {CANADIAN_TIME_ZONES.map((zone) => <option key={zone} value={zone}>{t(...TIME_ZONE_WORDS[zone])}</option>)}
          </Select>
          <span className="hidden md:block" />
          <Field label={t('Voting opens (optional)', 'Ouverture du scrutin (facultatif)')} name="startTime" type="datetime-local" />
          <Field label={t('Voting closes (optional)', 'Clôture du scrutin (facultatif)')} name="endTime" type="datetime-local" />
        </div>
        {isSecretByRule(type)
          ? <p className="text-sm">{t('A strike or ratification vote is always by secret ballot.', 'Un vote de grève ou de ratification se tient toujours au scrutin secret.')}</p>
          : <Check label={t('Secret ballot', 'Scrutin secret')} name="secret" checked />}
        <fieldset className="space-y-3 rounded border p-3">
          <legend className="px-1 text-sm font-medium">{t('How it is decided', 'Règle de décision')}</legend>
          <div className="grid gap-4 md:grid-cols-2">
            <Select label={t('Share counted on', 'Part calculée sur')} name="base" required>
              <option value="votes_cast">{t('votes cast', 'les votes exprimés')}</option>
              <option value="eligible_voters">{t('everyone who may vote', 'toutes les personnes ayant droit de vote')}</option>
            </Select>
            <Select label={t('The leading choice needs', 'Le choix en tête doit obtenir')} name="comparison" required>
              <option value="greater_than">{t('more than the share', 'plus que la part')}</option>
              <option value="at_least">{t('at least the share', 'au moins la part')}</option>
            </Select>
            <Field label={t('Share: top number (1 of 1/2)', 'Part : numérateur (1 de 1/2)')} name="numerator" type="number" min={1} max={1000} required />
            <Field label={t('Share: bottom number (2 of 1/2)', 'Part : dénominateur (2 de 1/2)')} name="denominator" type="number" min={1} max={1000} required />
          </div>
          <Field label={t('Where this rule is adopted (article, by-law or policy)', 'Source de la règle (article, règlement ou politique)')} name="sourceInstrument" required minLength={3} maxLength={500} />
          <label className="flex items-start gap-2 text-sm">
            <input className="mt-1" type="checkbox" name="requiresQuorum" checked={quorum} onChange={(e) => setQuorum(e.target.checked)} />
            <span>{t('A quorum of voters applies', 'Un quorum de votants s’applique')}</span>
          </label>
          {quorum && <Field label={t('Quorum, in percent of those who may vote', 'Quorum, en pourcentage des personnes ayant droit de vote')} name="quorumThreshold" type="number" min={0} max={100} required />}
          <Select label={t('If there is a tie', 'En cas d’égalité')} name="tieRule" required>
            <option value="refer_to_adopted_procedure">{t('follow the adopted procedure', 'suivre la procédure adoptée')}</option>
            <option value="runoff">{t('hold a runoff', 'tenir un second tour')}</option>
          </Select>
          <Field label={t('Days to appeal the result', 'Jours pour contester le résultat')} name="appealWindowDays" type="number" min={0} max={365} required />
          <Check label={t('A single candidate is elected without a count', 'Une seule candidature est élue sans dépouillement')} name="acclamation" />
        </fieldset>
        <Action type="submit" disabled={busy}>{t('Prepare the vote', 'Préparer le vote')}</Action>
      </Form>
    </section>
  )
}

function OpenedVote({ opened, units, busy, onList, onSnapshot, onDecide, onResult, onCancel }: {
  opened: Opened
  units: Unit[] | null
  busy: boolean
  onList: (state: VoterState, page: number) => void
  onSnapshot: (form: FormData, zone: string, attendance: number) => void
  onDecide: (memberId: string, form: FormData) => void
  onResult: (form: FormData, zone: string, options: number) => void
  onCancel: () => void
}) {
  const t = useProcedureWords()
  const [cancelling, setCancelling] = useState(false)
  const { session, voters, votersRefusal, result } = opened
  const governance = governanceOf(session)
  const rule = governance?.decisionRule
  const zone = governance?.conduct?.timeZone ?? 'America/Toronto'
  const draft = session.status === 'draft'
  const listed = voters ? voters.counts.eligible + voters.counts.not_eligible + voters.counts.undecided : 0
  return (
    <section aria-labelledby="vote-opened" className={panel}>
      <h2 id="vote-opened" className="text-lg font-semibold">{session.title}</h2>
      <p className="text-sm">{wordOf(SESSION_TYPE_WORDS, session.type, t)} · {wordOf(STATUS_WORDS, session.status, t)}</p>
      <p className="text-sm">
        {rule
          ? `${t('Rule', 'Règle')} : ${rule.comparison === 'greater_than' ? t('more than', 'plus de') : t('at least', 'au moins')} ${rule.numerator}/${rule.denominator} ${rule.base === 'votes_cast' ? t('of the votes cast', 'des votes exprimés') : t('of everyone who may vote', 'des personnes ayant droit de vote')} · ${rule.sourceInstrument}`
          : t('No decision rule was adopted with this vote, so no outcome will be stated for it.', 'Aucune règle de décision n’a été adoptée avec ce vote; aucune issue ne sera donc énoncée.')}
        {session.requiresQuorum !== false && ` · ${t('Quorum', 'Quorum')} : ${session.quorumThreshold ?? 50} %`}
      </p>

      <h3 className="font-semibold">{t('Voter list', 'Liste électorale')}</h3>
      {votersRefusal && <p className="text-sm">{votersRefusal}</p>}
      {voters && listed === 0 && (draft
        ? <SnapshotForm session={session} zone={zone} units={units} busy={busy} onSnapshot={onSnapshot} />
        : <p className="text-sm">{t('No voter list was drawn for this vote.', 'Aucune liste électorale n’a été établie pour ce vote.')}</p>)}
      {voters && listed > 0 && <Voters voters={voters} draft={draft} busy={busy} onList={onList} onDecide={onDecide} />}

      {draft && governance?.conduct?.method === 'external' && <ResultForm zone={zone} eligible={session.totalEligibleVoters} busy={busy} onResult={onResult} />}
      {draft && governance?.conduct?.method !== 'external' && <p className="text-sm">{t('This vote was prepared for electronic voting, which is not activated.', 'Ce vote a été préparé pour le scrutin électronique, qui n’est pas activé.')}</p>}
      {result && <Outcome result={result} zone={zone} />}

      {draft && (cancelling
        ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>{t('A cancelled vote stays on record and cannot be used again.', 'Un vote annulé reste au dossier et ne peut plus servir.')}</span>
            <Action disabled={busy} onClick={onCancel}>{t('Cancel this vote for good', 'Annuler définitivement ce vote')}</Action>
            <Action disabled={busy} onClick={() => setCancelling(false)}>{t('Keep it', 'Le conserver')}</Action>
          </div>
        )
        : <Action disabled={busy} onClick={() => setCancelling(true)}>{t('Cancel this vote…', 'Annuler ce vote…')}</Action>)}
    </section>
  )
}

function UnitChoices({ name, legend, units }: { name: string; legend: string; units: Unit[] }) {
  return (
    <fieldset className="space-y-1 rounded border p-3">
      <legend className="px-1 text-sm">{legend}</legend>
      {units.map((unit) => <Check key={unit.id} name={name} value={unit.id} label={unit.name} />)}
    </fieldset>
  )
}

function SnapshotForm({ session, zone, units, busy, onSnapshot }: { session: SessionDisplay; zone: string; units: Unit[] | null; busy: boolean; onSnapshot: (form: FormData, zone: string, attendance: number) => void }) {
  const t = useProcedureWords()
  const [attendance, setAttendance] = useState(0)
  return (
    <Form busy={busy} onSubmit={(form) => onSnapshot(form, zone, attendance)}>
      <p className="text-sm">{t('Draws the list from the membership record as it stood at a past moment, under the rights policy adopted then. It is drawn once. Anyone the record cannot decide is listed for a person to decide.', 'Établit la liste à partir du registre des membres à un moment passé, selon la politique de droits alors adoptée. Elle s’établit une seule fois. Les cas que le registre ne tranche pas sont soumis à une personne.')}</p>
      <Field label={`${t('As the record stood at', 'Selon le registre au')} (${zone})`} name="cutoffAt" type="datetime-local" required />
      {!isSecretByRule(session.type) && (
        <Select label={t('Who takes part', 'Personnes appelées à voter')} name="right" required defaultValue="democratic_vote">
          <option value="democratic_vote">{t('Members who may vote in union decisions', 'Membres pouvant voter aux décisions syndicales')}</option>
          <option value="office_candidacy">{t('Members who may stand for office', 'Membres pouvant se porter candidats')}</option>
        </Select>
      )}
      {units && units.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          <UnitChoices name="unitIds" units={units} legend={t('Only these bargaining units (none chosen: everyone)', 'Seulement ces unités de négociation (aucune : tout le monde)')} />
          <UnitChoices name="excludeUnitIds" units={units} legend={t('Leave out these bargaining units', 'Exclure ces unités de négociation')} />
        </div>
      )}
      {Array.from({ length: attendance }, (_, i) => (
        <fieldset key={i} className="space-y-3 rounded border p-3">
          <legend className="px-1 text-sm">{t('Attendance record', 'Registre de présence')} {i + 1}</legend>
          <Field label={t('Name the rights policy gives it (for example information_session)', 'Nom que lui donne la politique de droits (p. ex. information_session)')} name={`a${i}.name`} required pattern="[a-z][a-z0-9_]{1,63}" />
          <Field label={`${t('Held on', 'Tenue le')} (${zone})`} name={`a${i}.heldAt`} type="datetime-local" required />
          <Field label={t('Where the signed record is kept', 'Où se trouve le registre signé')} name={`a${i}.evidenceRef`} required minLength={3} maxLength={200} />
          <Area label={t('Membership numbers of those present, one per line', 'Numéros de membre des personnes présentes, un par ligne')} name={`a${i}.numbers`} required />
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-2">
        {attendance < 10 && <Action disabled={busy} onClick={() => setAttendance((n) => n + 1)}>{t('Add an attendance record', 'Ajouter un registre de présence')}</Action>}
        {attendance > 0 && <Action disabled={busy} onClick={() => setAttendance((n) => n - 1)}>{t('Remove the last one', 'Retirer le dernier')}</Action>}
        <Action type="submit" disabled={busy}>{t('Draw the voter list', 'Établir la liste électorale')}</Action>
      </div>
    </Form>
  )
}

function Voters({ voters, draft, busy, onList, onDecide }: { voters: VoterListDisplay; draft: boolean; busy: boolean; onList: (state: VoterState, page: number) => void; onDecide: (memberId: string, form: FormData) => void }) {
  const t = useProcedureWords()
  const french = useLocale().startsWith('fr')
  const [deciding, setDeciding] = useState<string | null>(null)
  const last = Math.max(1, Math.ceil(voters.counts[voters.state] / voters.pageSize))
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap gap-2" role="group" aria-label={t('Show', 'Afficher')}>
        {VOTER_LIST_STATES.map((state) => (
          <button key={state} type="button" disabled={busy} aria-pressed={voters.state === state} onClick={() => onList(state, 1)}
            className={`rounded border px-3 py-2 text-sm disabled:opacity-50 ${voters.state === state ? 'font-semibold underline' : ''}`}>
            {t(...VOTER_STATE_WORDS[state])} : {voters.counts[state]}
          </button>
        ))}
      </div>
      <ul className="space-y-2">
        {voters.entries.map((entry) => (
          <li key={entry.memberId} className="space-y-1 rounded border p-2">
            <p className="font-medium">{entry.name ?? t('Name not recorded', 'Nom non consigné')}{entry.decidedBy ? ` · ${t('decided by a person', 'tranché par une personne')}` : ''}</p>
            {entry.reasons.map((reason) => <p key={reason}>{rightsReason(reason, french)}</p>)}
            {draft && deciding !== entry.memberId && <Action disabled={busy} onClick={() => setDeciding(entry.memberId)}>{t('Decide', 'Trancher')}{' '}<span className="sr-only">{entry.name}</span></Action>}
            {draft && deciding === entry.memberId && (
              <Form busy={busy} onSubmit={(form) => { setDeciding(null); onDecide(entry.memberId, form) }}>
                <Select label={t('This person', 'Cette personne')} name="eligible" required>
                  {voters.state !== 'eligible' && <option value="yes">{t(...VOTER_STATE_WORDS.eligible)}</option>}
                  {voters.state !== 'not_eligible' && <option value="no">{t(...VOTER_STATE_WORDS.not_eligible)}</option>}
                </Select>
                <Select label={t('On what basis', 'Fondement')} name="basis" required>
                  {RESOLUTION_BASES.map((basis) => <option key={basis} value={basis}>{t(...BASIS_WORDS[basis])}</option>)}
                </Select>
                <Field label={t('Evidence reference', 'Référence de la preuve')} name="evidenceRef" required minLength={3} maxLength={200} />
                <Field label={t('Reason', 'Motif')} name="reason" required minLength={3} maxLength={500} />
                <Action type="submit" disabled={busy}>{t('Record the decision', 'Consigner la décision')}</Action>
              </Form>
            )}
          </li>
        ))}
      </ul>
      {last > 1 && (
        <div className="flex items-center gap-2">
          <Action disabled={busy || voters.page <= 1} onClick={() => onList(voters.state, voters.page - 1)}>{t('Previous', 'Précédent')}</Action>
          <span>{voters.page} / {last}</span>
          <Action disabled={busy || voters.page >= last} onClick={() => onList(voters.state, voters.page + 1)}>{t('Next', 'Suivant')}</Action>
        </div>
      )}
    </div>
  )
}

function ResultForm({ zone, eligible, busy, onResult }: { zone: string; eligible: number | null; busy: boolean; onResult: (form: FormData, zone: string, options: number) => void }) {
  const t = useProcedureWords()
  const [options, setOptions] = useState(2)
  return (
    <div className="space-y-3 border-t pt-3">
      <h3 className="font-semibold">{t('Certified result', 'Résultat certifié')}</h3>
      <p className="text-sm">{t('Record the counts after they are certified. They are recorded once and close the vote. Never enter who voted for what.', 'Consignez le décompte après sa certification. Il se consigne une seule fois et clôt le vote. N’inscrivez jamais qui a voté pour quoi.')}</p>
      <Form busy={busy} onSubmit={(form) => onResult(form, zone, options)}>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={t('Who held the vote (provider, or paper ballot committee)', 'Qui a tenu le vote (fournisseur ou comité du scrutin papier)')} name="provider" required minLength={2} maxLength={200} />
          <Field label={t('Their reference', 'Leur référence')} name="reference" required maxLength={200} />
          <Field label={t('Certified by', 'Certifié par')} name="certifiedBy" required minLength={2} maxLength={200} />
          <Field label={`${t('Certified at', 'Certifié le')} (${zone})`} name="certifiedAt" type="datetime-local" required />
          <Field label={t('Number who could vote', 'Nombre de personnes ayant droit de vote')} name="eligibleVoters" type="number" min={0} required value={eligible ?? undefined} />
          <Field label={t('Spoiled ballots', 'Bulletins rejetés')} name="spoiledBallots" type="number" min={0} required />
        </div>
        <fieldset className="space-y-2 rounded border p-3">
          <legend className="px-1 text-sm">{t('Votes for each choice', 'Votes pour chaque choix')}</legend>
          {Array.from({ length: options }, (_, i) => (
            <div key={i} className="grid grid-cols-[1fr,8rem] gap-2">
              <label className="text-sm"><span>{t('Choice', 'Choix')} {i + 1}</span><input className={control} name={`o${i}.label`} required maxLength={500} /></label>
              <label className="text-sm"><span>{t('Votes', 'Votes')} {i + 1}</span><input className={control} name={`o${i}.votes`} type="number" min={0} required /></label>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            {options < 200 && <Action disabled={busy} onClick={() => setOptions((n) => n + 1)}>{t('Add a choice', 'Ajouter un choix')}</Action>}
            {options > 1 && <Action disabled={busy} onClick={() => setOptions((n) => n - 1)}>{t('Remove the last choice', 'Retirer le dernier choix')}</Action>}
          </div>
        </fieldset>
        <Field label={t('Where the certificate is kept', 'Où se trouve le certificat')} name="evidenceRef" required minLength={3} maxLength={500} />
        <Action type="submit" disabled={busy}>{t('Record the certified result', 'Consigner le résultat certifié')}</Action>
      </Form>
    </div>
  )
}

function Outcome({ result, zone }: { result: ResultDisplay; zone: string }) {
  const t = useProcedureWords()
  const locale = useLocale()
  const external = result.externalResult
  return (
    <div className="space-y-2 border-t pt-3 text-sm" data-testid="vote-outcome">
      <h3 className="font-semibold">{t('Outcome', 'Issue')}</h3>
      {result.decision && <p>{wordOf(OUTCOME_WORDS, result.decision.outcome as DecisionOutcome, t)}{external && result.decision.leadingOptionId ? ` · ${result.decision.leadingOptionId}` : ''}</p>}
      {external && (
        <>
          <ul>{external.options.map((option) => <li key={option.label}>{option.label} : {option.votes}</li>)}</ul>
          <p>{t('Could vote', 'Ayant droit de vote')} : {external.eligibleVoters} · {t('Spoiled', 'Rejetés')} : {external.spoiledBallots}</p>
          <p>{t('Certified by', 'Certifié par')} {external.certifiedBy} · {showInZone(external.certifiedAt, zone, locale)} · {external.provider} · {external.reference} · {external.evidenceRef}</p>
        </>
      )}
      {!external && <p>{t('This result is not certified.', 'Ce résultat n’est pas certifié.')}</p>}
    </div>
  )
}
