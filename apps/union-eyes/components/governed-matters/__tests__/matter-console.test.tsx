// @vitest-environment jsdom
/** Governed matters console over controlled HTTP. This does not prove native authority or a served browser run. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'

const language=vi.hoisted(()=>({locale:'en-CA'}))
vi.mock('next-intl', () => ({ useLocale: () => language.locale }))
import { GovernedMatterConsole, valuesOf } from '../matter-console'

const ORG = '11111111-1111-4111-8111-111111111111'
const MATTER = '22222222-2222-4222-8222-222222222222'
const ok = (data: unknown, status = 200) => new Response(JSON.stringify({ success: true, data }), { status })

let acts: Array<Record<string, unknown>>
let posts: Array<{ url: string; body: Record<string, unknown> }>
let storeDifferentAct = false
let matterType='human_rights_notice'
let myRole='handler'
let openedBy='officer-a'
let page: Array<Record<string, unknown>> | null = null
const matter = () => ({
  id: MATTER, matterType, title: 'Notice to the commission', subjectMemberUserId: null, openedBy,
  openedAt: '2026-05-01T00:00:00.000Z', lastAct: String(acts.at(-1)!.act), revision: acts.length, closed: false, myRole,
  acts, roster: [{ principalUserId: 'officer-a', role: 'handler' }],
})

beforeEach(() => {
  language.locale='en-CA'
  matterType='human_rights_notice'
  myRole='handler'
  openedBy='officer-a'
  page = null
  posts = []
  storeDifferentAct = false
  acts = [{ revision: 1, act: 'opened', payload: { recipientRef: 'Commission', statuteRef: 's. 40', relatedMatterRef: null, openedBy: 'officer-a', openerRole: 'handler' },
    evidenceRef: null, decisionMandateId: null, recordedBy: 'officer-a', recordedAt: '2026-05-01T00:00:00.000Z' }]
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body))
      posts.push({ url, body })
      acts = [...acts, { revision: acts.length + 1, act: storeDifferentAct ? 'note_recorded' : body.act, payload: body.payload, evidenceRef: body.evidenceRef,
        decisionMandateId: null, recordedBy: 'officer-a', recordedAt: '2026-05-02T00:00:00.000Z' }]
      return ok(matter(), 201)
    }
    if (url === '/api/governed-matters') return ok(page ?? [matter()])
    if (url.startsWith('/api/governed-matters?before=')) return ok([{ ...matter(), id: '33333333-3333-4333-8333-333333333333', title: 'An older notice' }])
    if (url === `/api/governed-matters/${MATTER}`) return ok(matter())
    if (url === '/api/governance/authority/mandates') return ok([])
    if (url.startsWith('/api/governed-matters/report?matterType=')) return ok({ matterType: url.split('=')[1], total: 3, open: 2, closed: 1, byLastAct: { opened: 2, decided: 1 }, byOutcome: { approved: 1 } })
    throw new Error('Unexpected ' + url)
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const openMatter = async () => {
  render(<GovernedMatterConsole organizationId={ORG} userId="officer-a" />)
  const list = within((await screen.findByRole('heading', { name: 'My governed matters' })).closest('section')!)
  fireEvent.click(await list.findByRole('button', { name: 'Open' }))
  return within((await screen.findByRole('heading', { name: /Statutory human-rights notice/ })).closest('section')!)
}

describe('governed matters console', () => {
  it('offers a member only the request they make for themself, and no report', async () => {
    render(<GovernedMatterConsole organizationId={ORG} userId="member-a" mayHandle={false} />)
    const type = await screen.findByLabelText('Type')
    expect(within(type).getAllByRole('option').map((o) => o.textContent)).toEqual(['Release from duty (union leave)'])
    expect(screen.queryByRole('heading', { name: 'Report without names' })).toBeNull()
  })

  it('shows a handler the counts of the matters they handle, in words', async () => {
    render(<GovernedMatterConsole organizationId={ORG} userId="officer-a" />)
    fireEvent.change(await screen.findByLabelText('Kind of matter'), { target: { value: 'accommodation' } })
    fireEvent.click(screen.getByRole('button', { name: 'Show the report' }))
    const report = await screen.findByTestId('matter-report')
    expect(report).toHaveTextContent('Total : 3')
    expect(report).toHaveTextContent('Decided : 1')
    expect(report).toHaveTextContent('Approved : 1')
  })

  it('offers only the acts the procedure allows next, with typed fields, and reads the recorded act back', async () => {
    const detail = await openMatter()
    const next = detail.getByLabelText('Next act') as HTMLSelectElement
    const offered = [...next.options].map((o) => o.value).filter(Boolean)
    expect(offered).toContain('notice_served')
    expect(offered).not.toContain('notice_filed')
    fireEvent.change(next, { target: { value: 'notice_served' } })
    expect(detail.getByLabelText('Service date')).toHaveAttribute('type', 'date')
    fireEvent.change(detail.getByLabelText('Service date'), { target: { value: '2026-05-01' } })
    fireEvent.change(detail.getByLabelText('Method'), { target: { value: 'Registered mail' } })
    fireEvent.change(detail.getByLabelText('Evidence reference'), { target: { value: 'receipt-1' } })
    fireEvent.click(detail.getByRole('button', { name: 'Record' }))
    expect(await screen.findByText('Recorded and read back from the server.')).toBeInTheDocument()
    expect(posts[0]).toMatchObject({ url: `/api/governed-matters/${MATTER}/acts`, body: {
      act: 'notice_served', expectedRevision: 1, payload: { servedDay: '2026-05-01', method: 'Registered mail' }, evidenceRef: 'receipt-1', decisionMandateId: null } })
  })

  it('offers a respondent only what a respondent may record', async () => {
    myRole = 'respondent'
    openedBy = 'officer-b'
    const detail = await openMatter()
    const offered = [...(detail.queryByLabelText('Next act') as HTMLSelectElement | null)?.options ?? []].map((o) => o.value).filter(Boolean)
    expect(offered).not.toContain('notice_served')
    expect(offered).not.toContain('party_added')
  })

  it('names what is withheld from the reader and who may read it, without a value', async () => {
    acts = [{ ...acts[0], payload: { recipientRef: 'Commission' }, withheld: ['statuteRef'] }]
    const detail = await openMatter()
    expect(detail.getByText('Only the member and those who represent them can read this.')).toBeVisible()
    expect(detail.queryByText('s. 40')).toBeNull()
  })

  it('reads the matters before the first 200 when asked', async () => {
    page = Array.from({ length: 200 }, (_, i) => ({ ...matter(), id: `22222222-2222-4222-8222-${String(i).padStart(12, '0')}`, title: `Notice ${i}` }))
    render(<GovernedMatterConsole organizationId={ORG} userId="officer-a" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Show earlier matters' }))
    expect(await screen.findByText(/An older notice/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Show earlier matters' })).toBeNull()
  })

  it('does not claim success when the server holds a different act at that revision', async () => {
    storeDifferentAct = true
    const detail = await openMatter()
    fireEvent.change(detail.getByLabelText('Next act'), { target: { value: 'notice_served' } })
    fireEvent.change(detail.getByLabelText('Service date'), { target: { value: '2026-05-01' } })
    fireEvent.change(detail.getByLabelText('Method'), { target: { value: 'Registered mail' } })
    fireEvent.change(detail.getByLabelText('Evidence reference'), { target: { value: 'receipt-1' } })
    fireEvent.click(detail.getByRole('button', { name: 'Record' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('not read back')
    expect(screen.queryByText('Recorded and read back from the server.')).not.toBeInTheDocument()
  })

  it.each(['en-CA','fr-CA'])('renders the actual committee fields, event, role and instant in %s with explicit untranslated-code disclosure',async(locale)=>{
    language.locale=locale;matterType='committee'
    const at='2026-05-02T16:45:00.000Z',french=locale==='fr-CA'
    acts=[
      {revision:1,act:'opened',payload:{committee:'synthetic-committee',terms:'Synthetic terms only',termEndsDay:'2099-12-31',newUntranslatedFixtureCode:'retained-original-value'},evidenceRef:null,decisionMandateId:null,recordedBy:'officer-a',recordedAt:'2026-05-01T00:00:00.000Z'},
      {revision:2,act:'member_appointed',payload:{memberUserId:'synthetic-member-account'},evidenceRef:null,decisionMandateId:null,recordedBy:'officer-a',recordedAt:at},
    ]
    render(<GovernedMatterConsole organizationId={ORG} userId="officer-a"/>)
    const list=within((await screen.findByRole('heading',{name:french?'Mes dossiers régis':'My governed matters'})).closest('section')!)
    fireEvent.click(await list.findByRole('button',{name:french?'Ouvrir':'Open'}))
    const heading=await screen.findByRole('heading',{name:/(Committee|Comité) · Notice to the commission/}),section=heading.closest('section')!
    const detail=within(section)
    expect(detail.getByText(french?'2. Membre nommé':'2. Member appointed')).toBeVisible()
    expect(detail.getByText(french?'Compte du membre':'Member account',{exact:true})).toBeVisible()
    expect(detail.getByText(french?'Mandat du comité':'Terms of reference',{exact:true})).toBeVisible()
    expect(detail.getByText(new RegExp(`officer-a \\(${french?'Responsable du dossier':'Handler'}\\)`))).toBeVisible()
    fireEvent.change(detail.getByLabelText(french?'Acte suivant':'Next act'),{target:{value:'member_appointed'}})
    expect(detail.getByLabelText(french?'Compte du membre':'Member account')).toBeVisible()
    expect(detail.getByText((french?'Code non traduit : ':'Untranslated code: ')+'newUntranslatedFixtureCode',{exact:true})).toBeVisible()
    expect(detail.getByText('retained-original-value')).toBeVisible()
    expect(section.querySelector(`time[datetime="${at}"]`)).toHaveTextContent(new Intl.DateTimeFormat(locale,{year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',second:'numeric'}).format(new Date(at)))
    expect(posts,'displaying documentary committee history grants no authority and posts nothing').toEqual([])
  })

  it('reads a typed voting time in the zone the matter records, not the browser’s', () => {
    const form = new FormData()
    form.set('o.timeZone', 'America/Vancouver')
    form.set('o.windowOpensAt', '2026-07-01T09:00')
    expect(valuesOf([{ name: 'timeZone', kind: 'zone' }, { name: 'windowOpensAt', kind: 'instant' }], form, 'o.'))
      .toEqual({ timeZone: 'America/Vancouver', windowOpensAt: '2026-07-01T16:00:00.000Z' })
    const count = new FormData()
    count.set('p.countedAt', '2026-07-03T18:00')
    expect(valuesOf([{ name: 'countedAt', kind: 'instant' }], count, 'p.', 'America/St_Johns')).toEqual({ countedAt: '2026-07-03T20:30:00.000Z' })
    // A time without a zone is not guessed.
    expect(valuesOf([{ name: 'countedAt', kind: 'instant' }], count, 'p.')).toEqual({ countedAt: '' })
  })

  it('shows an election’s window in its own zone and its values in words', async () => {
    matterType = 'election_conduct'
    acts = [{ revision: 1, act: 'opened', payload: { office: 'President', method: 'paper', timeZone: 'America/Vancouver', windowOpensAt: '2026-07-01T16:00:00.000Z', windowClosesAt: '2026-07-02T16:00:00.000Z' },
      evidenceRef: null, decisionMandateId: null, recordedBy: 'officer-a', recordedAt: '2026-05-01T00:00:00.000Z' }]
    render(<GovernedMatterConsole organizationId={ORG} userId="officer-a" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }))
    const detail = within((await screen.findByRole('heading', { name: /Election conduct · / })).closest('section')!)
    expect(detail.getAllByText(/9:00.*\(America\/Vancouver\)/, { selector: 'dd' })).toHaveLength(2)
    expect(detail.getByText('Paper', { selector: 'dd' })).toBeVisible()
  })

  it('states a refusal in French on a French screen', async () => {
    language.locale = 'fr-CA'
    const serve = globalThis.fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => init?.method === 'POST'
      ? new Response(JSON.stringify({ success: false, code: 'PRECONDITION_FAILED', message: 'The board hears an appeal before convention does.', messageFr: 'Le conseil entend un appel avant le congrès.' }), { status: 409 })
      : serve(url, init)))
    render(<GovernedMatterConsole organizationId={ORG} userId="officer-a" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir' }))
    const detail = within((await screen.findByRole('heading', { name: /Avis légal/ })).closest('section')!)
    fireEvent.change(detail.getByLabelText('Acte suivant'), { target: { value: 'note_recorded' } })
    fireEvent.change(detail.getByLabelText('Note'), { target: { value: 'Essai de note' } })
    fireEvent.click(detail.getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Le conseil entend un appel avant le congrès.')
  })
})
