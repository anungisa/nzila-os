'use client'
/**
 * Governed matters console: the matters the caller is a party to, opening a matter, and recording its next act. Forms are
 * rendered from the same schemas the server enforces; people are chosen from the permitted directory; decisions name one
 * of the caller's own live mandates. Every write is confirmed by an independent read of the matter showing exactly that
 * act at the expected revision. The screen decides nothing: the server, its storage guards and the kernel do.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale } from 'next-intl'
import { z } from 'zod'
import { failureLanguage, ScreenFailure, userFailureText } from '@/lib/client/api-envelope'
import { authorityRequest, AuthorityRequestError, InstrumentView, post, type InstrumentDisplay } from '@/lib/governance/authority-client'
import { actDefinition, COMMON_ACTS, isTimeZone, MATTER_TYPES, MATTER_TYPE_KEYS, type MatterTypeDefinition } from '@/lib/governed-matters/definitions'
import { isClosed, mayRecord } from '@/lib/governed-matters/rules'
import { CANADIAN_TIME_ZONES, TIME_ZONE_WORDS, showInZone, timeZoneWords, zonedInstant } from '@/lib/time/zoned-instant'
import { Action, Area, Field, Form, Select, control, useProcedureWords } from '@/components/procedure/controls'
import { MemberAccount } from '@/components/procedure/member-account'
import { MATTER_WORDS } from './matter-words'
import { authorityWords } from '@/lib/governance/authority-words'

const ActView = z.object({
  revision: z.number().int(),
  act: z.string(),
  payload: z.record(z.string(), z.unknown()),
  evidenceRef: z.string().nullable(),
  decisionMandateId: z.string().nullable(),
  recordedBy: z.string(),
  recordedAt: z.string(),
  withheld: z.array(z.string()).optional(),
})
const Summary = z.object({
  id: z.string().uuid(),
  matterType: z.string(),
  title: z.string(),
  subjectMemberUserId: z.string().nullable(),
  openedBy: z.string(),
  openedAt: z.string(),
  lastAct: z.string(),
  revision: z.number().int(),
  closed: z.boolean(),
  myRole: z.string().nullable(),
})
const Matter = Summary.extend({ acts: z.array(ActView), roster: z.array(z.object({ principalUserId: z.string(), role: z.string() })) })
type MatterDisplay = z.infer<typeof Matter>

const matterWord=(value:string,t:(en:string,fr:string)=>string)=>{
  const words=MATTER_WORDS[value]
  return words?t(words[0],words[1]):t(`Untranslated code: ${value}`,`Code non traduit : ${value}`)
}
const ROLES = ['handler', 'body_member', 'representative', 'observer'] as const
/** The store answers a page of this size when there may be more. */
const PAGE = 200

/** One input per field of an object schema; the submitted form is turned back into that object. */
type FieldKind = 'text' | 'day' | 'instant' | 'zone' | 'member' | 'count' | 'enum' | 'list' | 'optional'
interface FieldSpec { name: string; kind: FieldKind; options?: readonly string[] }
export function fieldsOf(schema: z.ZodTypeAny): FieldSpec[] {
  const shape = (schema as unknown as { shape?: Record<string, z.ZodTypeAny> }).shape ?? {}
  return Object.entries(shape).map(([name, field]) => {
    const def = (field as unknown as { def: { type: string } }).def
    if (def.type === 'enum') return { name, kind: 'enum' as const, options: (field as unknown as { options: string[] }).options }
    if (def.type === 'array') return { name, kind: 'list' as const }
    if (def.type === 'nullable') return { name, kind: 'optional' as const }
    if (/At$/.test(name)) return { name, kind: 'instant' as const }
    if (name === 'timeZone') return { name, kind: 'zone' as const }
    if (/UserId$/.test(name)) return { name, kind: 'member' as const }
    if (name === 'present') return { name, kind: 'count' as const }
    return { name, kind: /Day$/.test(name) ? ('day' as const) : ('text' as const) }
  })
}
/** A typed time is the matter's own local time: it is read in the zone the matter records, never in the browser's. */
export function valuesOf(specs: FieldSpec[], form: FormData, prefix: string, matterZone?: string): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const zone = matterZone ?? (String(form.get(`${prefix}timeZone`) ?? '').trim() || null)
  for (const spec of specs) {
    const raw = String(form.get(`${prefix}${spec.name}`) ?? '').trim()
    if (spec.kind === 'list') out[spec.name] = raw.split('\n').map((v) => v.trim()).filter(Boolean)
    else if (spec.kind === 'optional') out[spec.name] = raw || null
    else if (spec.kind === 'instant') out[spec.name] = (zone && zonedInstant(raw, zone)) ?? ''
    else out[spec.name] = raw
  }
  return out
}
function SchemaFields({ schema, prefix, organizationId, zone }: { schema: z.ZodTypeAny; prefix: string; organizationId: string; zone?: string }) {
  const t = useProcedureWords()
  const human=(value:string)=>matterWord(value,t)
  return (
    <>
      {fieldsOf(schema).map((spec) =>
        spec.kind === 'enum' ? (
          <Select key={spec.name} label={human(spec.name)} name={`${prefix}${spec.name}`} required>
            {spec.options!.map((o) => <option key={o} value={o}>{human(o)}</option>)}
          </Select>
        ) : spec.kind === 'list' ? (
          <Area key={spec.name} label={`${human(spec.name)} — ${t('one per line', 'un par ligne')}`} name={`${prefix}${spec.name}`} required />
        ) : spec.kind === 'day' ? (
          <Field key={spec.name} label={human(spec.name)} name={`${prefix}${spec.name}`} type="date" required />
        ) : spec.kind === 'instant' ? (
          <Field key={spec.name} label={`${human(spec.name)} — ${zone ? t(...timeZoneWords(zone)) : t('in the time zone chosen here', 'dans le fuseau horaire choisi ici')}`} name={`${prefix}${spec.name}`} type="datetime-local" required />
        ) : spec.kind === 'zone' ? (
          <Select key={spec.name} label={human(spec.name)} name={`${prefix}${spec.name}`} required>
            {CANADIAN_TIME_ZONES.map((z) => <option key={z} value={z}>{t(...TIME_ZONE_WORDS[z])}</option>)}
          </Select>
        ) : spec.kind === 'member' ? (
          <MemberAccount key={spec.name} label={human(spec.name)} name={`${prefix}${spec.name}`} organizationId={organizationId} required />
        ) : spec.kind === 'count' ? (
          <Field key={spec.name} label={human(spec.name)} name={`${prefix}${spec.name}`} type="number" min={0} required />
        ) : spec.kind === 'optional' ? (
          <Field key={spec.name} label={`${human(spec.name)} ${t('(optional)', '(facultatif)')}`} name={`${prefix}${spec.name}`} />
        ) : (
          <Area key={spec.name} label={human(spec.name)} name={`${prefix}${spec.name}`} required />
        ),
      )}
    </>
  )
}

function nextActs(type: MatterTypeDefinition, matter: MatterDisplay, userId: string): string[] {
  const closed = isClosed(matter.acts, type)
  return [...Object.keys(type.acts), ...Object.keys(COMMON_ACTS)].filter((name) => {
    if (name === 'reopened') return closed
    if (closed || !mayRecord(type, name, matter.myRole, matter.openedBy === userId)) return false
    const after = actDefinition(type, name)?.after
    return !after?.length || matter.acts.some((a) => after.includes(a.act))
  })
}

/** `mayHandle`: the caller may open matters as their handler. Without it the opening form offers only the requests a member makes for themself. */
export function GovernedMatterConsole({ organizationId, userId, mayHandle = true }: { organizationId: string; userId: string; mayHandle?: boolean }) {
  const t = useProcedureWords()
  const locale=useLocale()
  const human=(value:string)=>matterWord(value,t)
  const french = t('en', 'fr') === 'fr'
  const [matters, setMatters] = useState<z.infer<typeof Summary>[] | null>(null)
  const [more, setMore] = useState(false)
  const [selected, setSelected] = useState<MatterDisplay | null>(null)
  const [mandates, setMandates] = useState<InstrumentDisplay[]>([])
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const openable = MATTER_TYPE_KEYS.filter((k) => mayHandle || MATTER_TYPES[k].openerRole === 'subject')
  const [openType, setOpenType] = useState<string>(openable[0])
  const [nextAct, setNextAct] = useState<string>('')
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])

  const load = useCallback(async (signal: AbortSignal) => {
    const list = await authorityRequest('/api/governed-matters', z.array(Summary), signal)
    const own = await authorityRequest('/api/governance/authority/mandates', z.array(InstrumentView), signal).catch(() => [] as InstrumentDisplay[])
    if (signal.aborted) return
    setMatters(list)
    setMore(list.length === PAGE)
    setMandates(own.filter((m) => m.instrumentType === 'mandate' && m.role === 'holder' && m.effective))
  }, [])

  async function run(task: (signal: AbortSignal) => Promise<string | void>) {
    if (busy) return
    controller.current?.abort()
    const c = new AbortController()
    controller.current = c
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const message = await task(c.signal)
      if (!c.signal.aborted && message) setNotice(message)
    } catch (problem) {
      if (c.signal.aborted) return
      setError(problem instanceof z.ZodError
        ? t('Check the required fields. Nothing was submitted.', 'Vérifiez les champs requis. Rien n’a été soumis.')
        : french && problem instanceof AuthorityRequestError
          ? problem.messageFr ?? t('The request was refused.', 'La demande a été refusée.')
          : userFailureText(problem, t('The request was refused.', 'La demande a été refusée.'), failureLanguage(locale)))
    } finally {
      if (!c.signal.aborted) setBusy(false)
    }
  }

  useEffect(() => {
    const c = new AbortController()
    load(c.signal).catch((problem) => {
      if (!c.signal.aborted) setError(userFailureText(problem, t('The matters could not be read.', 'Impossible de lire les dossiers.'), failureLanguage(locale)))
    })
    return () => c.abort()
  }, [load, t, locale])

  const readMatter = (id: string, signal: AbortSignal) => authorityRequest(`/api/governed-matters/${id}`, Matter, signal)
  const earlier = () => void run(async (signal) => {
    const list = await authorityRequest(`/api/governed-matters?before=${matters!.at(-1)!.id}`, z.array(Summary), signal)
    setMatters([...matters!, ...list])
    setMore(list.length === PAGE)
  })
  const select = (id: string) => void run(async (signal) => {
    setSelected(await readMatter(id, signal))
    setNextAct('')
  })
  const label = (type: MatterTypeDefinition) => (french ? type.label.fr : type.label.en)
  const openDefinition = MATTER_TYPES[openType]
  const selectedType = selected ? MATTER_TYPES[selected.matterType] : null
  const opening = selected?.acts.find((a) => a.act === 'opened')?.payload ?? {}
  const matterZone = typeof opening.timeZone === 'string' && isTimeZone(opening.timeZone) ? opening.timeZone : undefined
  const enumerated = (act: string) => {
    const schema = act === 'opened' ? selectedType?.opening : selectedType ? actDefinition(selectedType, act)?.payload : undefined
    return new Map((schema ? fieldsOf(schema) : []).filter((f) => f.options).map((f) => [f.name, f.options!]))
  }
  const shown = (act: string, name: string, value: unknown): string => {
    if (Array.isArray(value)) return value.map((v) => (act === 'decision_recorded' && name === 'remedies' ? human(String(v)) : String(v))).join(', ')
    if (value === null || value === undefined || value === '') return '—'
    if (/At$/.test(name) && matterZone) return showInZone(String(value), matterZone, locale)
    return enumerated(act).get(name)?.includes(String(value)) ? human(String(value)) : String(value)
  }

  return (
    <div className="space-y-6">
      <div aria-live="polite">
        {notice && <p role="status" className="text-sm">{notice}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>

      <section aria-labelledby="matters-list" className="space-y-3 rounded border p-4">
        <h2 id="matters-list" className="text-lg font-semibold">{t('My governed matters', 'Mes dossiers régis')}</h2>
        {matters === null ? (
          <p role="status">{t('Loading…', 'Chargement…')}</p>
        ) : matters.length === 0 ? (
          <p className="text-sm">{t('You are a party to no governed matter.', 'Vous n’êtes partie à aucun dossier régi.')}</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {matters.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-2">
                <span>{MATTER_TYPES[m.matterType] ? label(MATTER_TYPES[m.matterType]) : m.matterType} · {m.title} · {human(m.lastAct)}{m.closed ? ` · ${t('closed', 'fermé')}` : ''}{m.myRole ? ` · ${human(m.myRole)}` : ''}</span>
                <Action disabled={busy} onClick={() => select(m.id)}>{t('Open', 'Ouvrir')}</Action>
              </li>
            ))}
          </ul>
        )}
        {more && <Action disabled={busy} onClick={earlier}>{t('Show earlier matters', 'Afficher les dossiers antérieurs')}</Action>}
      </section>

      {selected && selectedType && (
        <section aria-labelledby="matter-detail" className="space-y-3 rounded border p-4">
          <h2 id="matter-detail" className="text-lg font-semibold">{label(selectedType)} · {selected.title}</h2>
          <p className="text-sm">{t('Parties', 'Parties')}: {selected.roster.map((r) => `${r.principalUserId} (${human(r.role)})`).join(', ')}</p>
          <ol className="space-y-2 text-sm">
            {selected.acts.map((a) => (
              <li key={a.revision} className="rounded border p-2">
                <p><strong>{a.revision}. {human(a.act)}</strong> · {a.recordedBy} · <time dateTime={a.recordedAt}>{new Date(a.recordedAt).toLocaleString(locale)}</time>{a.decisionMandateId ? ` · ${t('decided under a mandate', 'décidé en vertu d’un mandat')}` : ''}</p>
                <dl className="grid grid-cols-[auto,1fr] gap-x-3">
                  {Object.entries(a.payload).filter(([k]) => k !== 'openedBy' && k !== 'openerRole').map(([k, v]) => (
                    <div key={k} className="contents"><dt className="font-medium">{human(k)}</dt><dd>{shown(a.act, k, v)}</dd></div>
                  ))}
                  {a.withheld?.map((k) => <div key={k} className="contents"><dt className="font-medium">{human(k)}</dt><dd>{t('Only the member and those who represent them can read this.', 'Seuls le membre et les personnes qui le représentent peuvent lire ces renseignements.')}</dd></div>)}
                  {a.evidenceRef && <div className="contents"><dt className="font-medium">{t('Evidence', 'Preuve')}</dt><dd>{a.evidenceRef}</dd></div>}
                </dl>
              </li>
            ))}
          </ol>
          <label className="block space-y-1 text-sm">
            <span>{t('Next act', 'Acte suivant')}</span>
            <select className={control} value={nextAct} onChange={(e) => setNextAct(e.target.value)}>
              <option value="">{t('Choose…', 'Choisir…')}</option>
              {nextActs(selectedType, selected, userId).map((name) => <option key={name} value={name}>{human(name)}</option>)}
            </select>
          </label>
          {nextAct && (() => {
            const definition = actDefinition(selectedType, nextAct)!
            const roster = nextAct === 'party_granted' || nextAct === 'party_revoked'
            return (
              <Form busy={busy} onSubmit={(form) => void run(async (signal) => {
                const payload: Record<string, unknown> = roster
                  ? { principalUserId: String(form.get('principalUserId') ?? ''), role: String(form.get('role') ?? '') }
                  : valuesOf(fieldsOf(definition.payload), form, 'p.', matterZone)
                const expected = selected.revision
                await authorityRequest(`/api/governed-matters/${selected.id}/acts`, Matter, signal, post({
                  operationId: crypto.randomUUID(),
                  expectedRevision: expected,
                  act: nextAct,
                  payload,
                  evidenceRef: String(form.get('evidenceRef') ?? '').trim() || null,
                  decisionMandateId: String(form.get('decisionMandateId') ?? '') || null,
                }))
                // Independent read: the matter must show exactly this act, by this caller, at the next revision.
                const after = await readMatter(selected.id, signal)
                const recorded = after.acts.find((a) => a.revision === expected + 1)
                if (!recorded || recorded.act !== nextAct || recorded.recordedBy !== userId)
                  throw new ScreenFailure(t('The act was not read back from the server.', 'L’acte n’a pas été relu depuis le serveur.'))
                setSelected(after)
                setNextAct('')
                await load(signal)
                return t('Recorded and read back from the server.', 'Enregistré et relu depuis le serveur.')
              })}>
                {roster ? (
                  <>
                    <MemberAccount label={t('Person', 'Personne')} name="principalUserId" organizationId={organizationId} required />
                    <Select label={t('Role on this matter', 'Rôle dans ce dossier')} name="role" required>
                      {ROLES.map((r) => <option key={r} value={r}>{human(r)}</option>)}
                    </Select>
                  </>
                ) : (
                  <SchemaFields schema={definition.payload} prefix="p." organizationId={organizationId} zone={matterZone} />
                )}
                {!roster && (
                  <Field label={definition.evidenceRequired ? t('Evidence reference', 'Référence de la preuve') : t('Evidence reference (optional)', 'Référence de la preuve (facultatif)')}
                    name="evidenceRef" required={definition.evidenceRequired} />
                )}
                {definition.decision && (
                  <Select label={t('Decided under my mandate', 'Décidé en vertu de mon mandat')} name="decisionMandateId" required>
                    {mandates.map((m) => <option key={m.id} value={m.id}>{authorityWords(m.kind, french)} · {m.powers.map((power) => authorityWords(power, french)).join(', ')}</option>)}
                  </Select>
                )}
                <Action type="submit" disabled={busy}>{t('Record', 'Enregistrer')}</Action>
              </Form>
            )
          })()}
        </section>
      )}

      {mayHandle && <MatterReport />}

      <section aria-labelledby="matter-open" className="space-y-3 rounded border p-4">
        <h2 id="matter-open" className="text-lg font-semibold">{t('Open a matter', 'Ouvrir un dossier')}</h2>
        <label className="block space-y-1 text-sm">
          <span>{t('Type', 'Type')}</span>
          <select className={control} value={openType} onChange={(e) => setOpenType(e.target.value)}>
            {openable.map((k) => <option key={k} value={k}>{label(MATTER_TYPES[k])}</option>)}
          </select>
        </label>
        <Form busy={busy} onSubmit={(form) => void run(async (signal) => {
          const subject = openDefinition.openerRole === 'subject' ? userId : String(form.get('subjectMemberUserId') ?? '').trim() || null
          const created = await authorityRequest('/api/governed-matters', Matter, signal, post({
            operationId: crypto.randomUUID(),
            matterType: openDefinition.key,
            title: String(form.get('title') ?? '').trim(),
            subjectMemberUserId: subject,
            opening: valuesOf(fieldsOf(openDefinition.opening), form, 'o.'),
          }))
          const after = await readMatter(created.id, signal)
          if (after.acts[0]?.act !== 'opened' || after.openedBy !== userId) throw new ScreenFailure(t('The matter was not read back.', 'Le dossier n’a pas été relu.'))
          setSelected(after)
          await load(signal)
          return t('Opened and read back from the server.', 'Ouvert et relu depuis le serveur.')
        })}>
          <Field label={t('Title', 'Titre')} name="title" required minLength={3} maxLength={200} />
          {openDefinition.openerRole === 'handler' && (
            <MemberAccount label={openDefinition.subjectRequired ? t('Member concerned', 'Membre concerné') : t('Member concerned (optional)', 'Membre concerné (facultatif)')}
              name="subjectMemberUserId" organizationId={organizationId} required={openDefinition.subjectRequired} />
          )}
          <SchemaFields key={openDefinition.key} schema={openDefinition.opening} prefix="o." organizationId={organizationId} />
          <Action type="submit" disabled={busy}>{t('Open matter', 'Ouvrir le dossier')}</Action>
        </Form>
      </section>
    </div>
  )
}

const Report = z.object({ matterType: z.string(), total: z.number().int(), open: z.number().int(), closed: z.number().int(), byLastAct: z.record(z.string(), z.number().int()), byOutcome: z.record(z.string(), z.number().int()) })

/** Counts over the matters of one type the reader handles: no name, title or content, so it can be shown to a committee. */
function MatterReport() {
  const t = useProcedureWords()
  const locale = useLocale()
  const french = t('en', 'fr') === 'fr'
  const [type, setType] = useState<string>(MATTER_TYPE_KEYS[0])
  const [report, setReport] = useState<z.infer<typeof Report> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  async function read() {
    controller.current?.abort()
    const c = new AbortController()
    controller.current = c
    setBusy(true)
    setError(null)
    setReport(null)
    try {
      const next = await authorityRequest(`/api/governed-matters/report?matterType=${encodeURIComponent(type)}`, Report, c.signal)
      if (next.matterType !== type) throw new Error('another report')
      if (!c.signal.aborted) setReport(next)
    } catch (problem) {
      if (!c.signal.aborted) setError(userFailureText(problem, t('The report could not be read.', 'Le rapport n’a pas pu être lu.'), failureLanguage(locale)))
    } finally {
      if (!c.signal.aborted) setBusy(false)
    }
  }
  const counts = (title: string, of: Record<string, number>) => Object.keys(of).length > 0 && (
    <div><dt className="font-medium">{title}</dt>{Object.entries(of).map(([code, count]) => <dd key={code}>{matterWord(code, t)} : {count}</dd>)}</div>
  )
  return (
    <section aria-labelledby="matter-report" className="space-y-3 rounded border p-4">
      <h2 id="matter-report" className="text-lg font-semibold">{t('Report without names', 'Rapport sans noms')}</h2>
      <p className="text-sm">{t('Counts of the matters you handle, by state and outcome. It holds no name, title or detail of any matter.', 'Nombre de dossiers dont vous êtes responsable, par état et par résultat. Il ne contient aucun nom, titre ni détail d’un dossier.')}</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block space-y-1 text-sm">
          <span>{t('Kind of matter', 'Genre de dossier')}</span>
          <select className={control} value={type} onChange={(e) => { setType(e.target.value); setReport(null) }}>
            {MATTER_TYPE_KEYS.map((k) => <option key={k} value={k}>{french ? MATTER_TYPES[k].label.fr : MATTER_TYPES[k].label.en}</option>)}
          </select>
        </label>
        <Action disabled={busy} onClick={() => void read()}>{t('Show the report', 'Afficher le rapport')}</Action>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {report && (
        <dl className="grid gap-2 text-sm md:grid-cols-3" data-testid="matter-report">
          <div><dt className="font-medium">{t('Matters', 'Dossiers')}</dt><dd>{t('Total', 'Total')} : {report.total}</dd><dd>{t('Open', 'Ouverts')} : {report.open}</dd><dd>{t('Closed', 'Fermés')} : {report.closed}</dd></div>
          {counts(t('Latest act', 'Dernier acte'), report.byLastAct)}
          {counts(t('Outcome', 'Résultat'), report.byOutcome)}
        </dl>
      )}
    </section>
  )
}
