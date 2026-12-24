// @vitest-environment jsdom
/** Controlled HTTP transport that keeps what it is sent; not native or served-browser evidence. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'

const m = vi.hoisted(() => ({ locale: 'en-CA' }))
vi.mock('next-intl', () => ({ useLocale: () => m.locale }))
const UNIT = '33333333-3333-4333-8333-333333333333'
vi.mock('@/components/union-structure/structure-data', () => ({ loadUnits: async () => [{ id: UNIT, name: 'Inside workers' }] }))
import { decideOutcome, sessionGovernanceSchema } from '@/lib/voting/decision-rule'
import { eligibilityResolutionInput, RESOLUTION_BASES, VOTER_LIST_STATES } from '@/lib/voting/eligibility-resolution-contract'
import { externalVoteRecordInput } from '@/lib/voting/external-vote-contract'
import { VOTING_MEETING_TYPES, VOTING_SESSION_TYPES } from '@/lib/voting/session-input'
import { VotingAdministration } from '../voting-administration'
import { BASIS_WORDS, MEETING_TYPE_WORDS, SESSION_TYPE_WORDS, VOTER_STATE_WORDS } from '../voting-words'

const ID = '11111111-1111-4111-8111-111111111111'
const VOTER = '22222222-2222-4222-8222-222222222222'
interface Row { [key: string]: unknown; id: string; status: string; type: string; settings: unknown; externalResultRecorded: boolean }
let sessions: Row[]
let voters: Array<{ memberId: string; name: string; state: string; reasons: string[]; decidedBy: string | null }>
let result: Record<string, unknown> | null
let writes: Array<{ url: string; method: string; body: any }>
let voterRefusal: { status: number; body: unknown } | null
let loseWrites: boolean

const governance = {
  decisionRule: { base: 'votes_cast', numerator: 1, denominator: 2, comparison: 'greater_than', sourceInstrument: 'By-law 12.4' },
  conduct: { method: 'external', timeZone: 'America/Vancouver', appealWindowDays: 14, tieRule: 'refer_to_adopted_procedure', acclamationWhenUnopposed: false },
}
const row = (over: Partial<Row> = {}): Row => ({
  id: ID, title: 'By-law vote', type: 'bylaw_amendment', meetingType: 'special_meeting', status: 'draft', requiresQuorum: true, quorumThreshold: 25, totalEligibleVoters: 0, settings: governance, externalResultRecorded: false, ...over,
})
const ok = (data: unknown, status = 200) => new Response(JSON.stringify({ success: true, data }), { status })
const count = (state: string) => voters.filter((v) => v.state === state).length

beforeEach(() => {
  m.locale = 'en-CA'
  sessions = [row()]
  voters = []
  result = null
  writes = []
  voterRefusal = null
  loseWrites = false
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (method !== 'GET') {
      const body = JSON.parse(String(init!.body))
      writes.push({ url, method, body })
      if (url === '/api/voting/sessions') {
        const created = row({ ...body, settings: body.governance })
        if (!loseWrites) sessions = [created]
        return ok(created, 201)
      }
      if (url.endsWith('/eligibility') && method === 'POST') {
        voters = [{ memberId: VOTER, name: 'A. Voter', state: 'undecided', reasons: ['FACT_MISSING:standing'], decidedBy: null }]
        return ok({ eligible: 0, notEligible: 0, requiresReview: 1 }, 201)
      }
      if (url.endsWith('/eligibility')) {
        eligibilityResolutionInput.parse(body)
        voters = [{ ...voters[0], state: body.eligible ? 'eligible' : 'not_eligible', decidedBy: 'officer-a' }]
        return ok({ memberId: body.memberId, state: voters[0].state, eligible: count('eligible') })
      }
      if (url.endsWith('/external-result')) {
        externalVoteRecordInput.parse(body)
        const rule = sessionGovernanceSchema.parse(sessions[0].settings)
        const decision = decideOutcome({ options: body.options.map((o: any) => ({ optionId: o.label, voteCount: o.votes })), eligibleVoters: body.eligibleVoters, quorum: { required: true, thresholdPercent: 25 }, rule: rule.decisionRule!, conduct: rule.conduct! })
        if (!loseWrites) {
          sessions = [row({ status: 'closed', externalResultRecorded: true })]
          result = { resultsWithheld: false, certification: 'EXTERNALLY_CERTIFIED_RECORDED', externalResult: { ...body, recordedBy: 'officer-a', recordedAt: '2026-05-02T00:00:00.000Z' }, decision }
        }
        return ok({ sessionId: ID, status: 'closed' }, 201)
      }
      sessions = [row({ status: body.status })]
      return ok({ id: ID, status: body.status })
    }
    if (url.startsWith('/api/voting/sessions?')) return ok({ sessions, total: sessions.length })
    if (url.endsWith('/results')) return ok(result)
    if (url.includes('/eligibility?')) {
      if (voterRefusal) return new Response(JSON.stringify(voterRefusal.body), { status: voterRefusal.status })
      const state = new URL(url, 'http://x').searchParams.get('state')!
      return ok({ counts: { undecided: count('undecided'), eligible: count('eligible'), not_eligible: count('not_eligible') }, state, page: 1, pageSize: 50, entries: voters.filter((v) => v.state === state) })
    }
    throw new Error(`unexpected ${url}`)
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const type = (label: RegExp | string, value: string, within_: ReturnType<typeof within> | typeof screen = screen) => fireEvent.change(within_.getByLabelText(label), { target: { value } })
const openVote = async () => {
  render(<VotingAdministration />)
  fireEvent.click(await screen.findByRole('button', { name: /^(Open|Ouvrir) By-law vote/ }))
  return within((await screen.findByRole('heading', { name: 'By-law vote' })).closest('section')!)
}

describe('voting administration', () => {
  it('prepares a vote held outside the system, with its rule, and reads it back', async () => {
    sessions = []
    render(<VotingAdministration />)
    expect(await screen.findByText('No vote has been prepared yet.')).toBeInTheDocument()
    type('Title', 'Ratify the agreement')
    type('Kind of vote', 'ratification')
    expect(screen.queryByLabelText('Secret ballot')).toBeNull()
    type('Held at', 'ratification')
    type('Time zone of the vote', 'America/Vancouver')
    type('Voting opens (optional)', '2026-05-04T09:00')
    type('Share counted on', 'votes_cast')
    type('The leading choice needs', 'greater_than')
    type(/top number/, '1')
    type(/bottom number/, '2')
    type(/Where this rule is adopted/, 'Constitution 18.2')
    type(/Quorum, in percent/, '25')
    type('If there is a tie', 'runoff')
    type('Days to appeal the result', '14')
    fireEvent.click(screen.getByRole('button', { name: 'Prepare the vote' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Saved and read back from the server.')
    expect(writes[0].body).toMatchObject({
      title: 'Ratify the agreement', type: 'ratification', meetingType: 'ratification', allowAnonymous: true, requiresQuorum: true, quorumThreshold: 25,
      // Nine in the morning in Vancouver, whatever zone the officer sits in.
      startTime: '2026-05-04T16:00:00.000Z',
      governance: { decisionRule: { base: 'votes_cast', numerator: 1, denominator: 2, comparison: 'greater_than', sourceInstrument: 'Constitution 18.2' }, conduct: { method: 'external', timeZone: 'America/Vancouver', appealWindowDays: 14, tieRule: 'runoff', acclamationWhenUnopposed: false } },
    })
    expect(screen.getByRole('heading', { name: 'Ratify the agreement' })).toBeInTheDocument()
  })

  it('claims nothing when the prepared vote is not read back', async () => {
    loseWrites = true
    sessions = []
    render(<VotingAdministration />)
    await screen.findByText('No vote has been prepared yet.')
    for (const [label, value] of [['Title', 'Lost'], ['Kind of vote', 'policy'], ['Held at', 'special'], ['Share counted on', 'votes_cast'], ['The leading choice needs', 'at_least'], [/top number/, '2'], [/bottom number/, '3'], [/Where this rule is adopted/, 'Article 4'], [/Quorum, in percent/, '0'], ['If there is a tie', 'runoff'], ['Days to appeal the result', '0']] as const) type(label, value)
    fireEvent.click(screen.getByRole('button', { name: 'Prepare the vote' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be confirmed')
    expect(screen.queryByText('Saved and read back from the server.')).toBeNull()
  })

  it('draws the voter list with an attendance sheet, then a person decides whom the record could not', async () => {
    const vote = await openVote()
    type(/As the record stood at/, '2026-05-01T17:00', vote)
    fireEvent.click(within(vote.getByRole('group', { name: /Only these bargaining units/ })).getByLabelText('Inside workers'))
    fireEvent.click(vote.getByRole('button', { name: 'Add an attendance record' }))
    type(/Name the rights policy gives it/, 'information_session', vote)
    type(/^Held on/, '2026-04-30T18:00', vote)
    type(/Where the signed record is kept/, 'Sheet 12', vote)
    type(/Membership numbers of those present/, 'M-1\nM-2\nM-1', vote)
    fireEvent.click(vote.getByRole('button', { name: 'Draw the voter list' }))
    expect(await screen.findByText('Not recorded yet: standing.')).toBeInTheDocument()
    expect(writes[0].body).toEqual({
      cutoffAt: '2026-05-02T00:00:00.000Z', right: 'democratic_vote', unitIds: [UNIT], excludeUnitIds: [],
      attestations: [{ name: 'information_session', heldAt: '2026-05-01T01:00:00.000Z', evidenceRef: 'Sheet 12', membershipNumbers: ['M-1', 'M-2'] }],
    })
    fireEvent.click(screen.getByRole('button', { name: 'Decide A. Voter' }))
    type('This person', 'yes')
    type('On what basis', 'fact_confirmed')
    type('Evidence reference', 'Dues ledger 4')
    type('Reason', 'Standing confirmed by the treasurer')
    fireEvent.click(screen.getByRole('button', { name: 'Record the decision' }))
    expect(await screen.findByRole('button', { name: 'May vote : 1' })).toBeInTheDocument()
    expect(writes[1]).toMatchObject({ method: 'PATCH', body: { memberId: VOTER, eligible: true, basis: 'fact_confirmed' } })
  })

  it('records the certified counts once and states what the adopted rule decides', async () => {
    const vote = await openVote()
    for (const [label, value] of [[/Who held the vote/, 'Paper ballot committee'], ['Their reference', 'PB-7'], ['Certified by', 'Returning officer'], [/^Certified at/, '2026-05-01T20:00'], ['Number who could vote', '100'], ['Spoiled ballots', '1'], ['Choice 1', 'For'], ['Votes 1', '40'], ['Choice 2', 'Against'], ['Votes 2', '20'], [/Where the certificate is kept/, 'Binder 3']] as const) type(label, value, vote)
    fireEvent.click(vote.getByRole('button', { name: 'Record the certified result' }))
    const outcome = await screen.findByTestId('vote-outcome')
    expect(outcome).toHaveTextContent('Carried · For')
    expect(outcome).toHaveTextContent('Against : 20')
    expect(writes[0].body).toMatchObject({ certifiedAt: '2026-05-02T03:00:00.000Z', options: [{ label: 'For', votes: 40 }, { label: 'Against', votes: 20 }] })
    expect(screen.queryByRole('button', { name: 'Record the certified result' })).toBeNull()
  })

  it('cancels only after a second, explicit press', async () => {
    const vote = await openVote()
    fireEvent.click(vote.getByRole('button', { name: 'Cancel this vote…' }))
    expect(writes).toEqual([])
    fireEvent.click(vote.getByRole('button', { name: 'Cancel this vote for good' }))
    await waitFor(() => expect(writes).toEqual([{ url: `/api/voting/sessions/${ID}`, method: 'PATCH', body: { status: 'cancelled' } }]))
    await waitFor(() => expect(screen.queryByRole('button', { name: /Cancel this vote/ })).toBeNull())
  })

  it('tells an officer who does not administer memberships, in French, why the list is closed to them', async () => {
    m.locale = 'fr-CA'
    voterRefusal = { status: 403, body: { code: 'FORBIDDEN', message: 'Only an administrator of this organization’s membership can read or decide the voter list.' } }
    const vote = await openVote()
    expect(vote.getByText(/Seule une personne qui administre les adhésions/)).toBeInTheDocument()
    expect(vote.queryByRole('button', { name: 'Établir la liste électorale' })).toBeNull()
  })

  it('has words for every type, meeting, voter state and basis the server accepts', () => {
    expect(Object.keys(SESSION_TYPE_WORDS).sort()).toEqual([...VOTING_SESSION_TYPES].sort())
    expect(Object.keys(MEETING_TYPE_WORDS).sort()).toEqual([...VOTING_MEETING_TYPES].sort())
    expect(Object.keys(VOTER_STATE_WORDS).sort()).toEqual([...VOTER_LIST_STATES].sort())
    expect(Object.keys(BASIS_WORDS).sort()).toEqual([...RESOLUTION_BASES].sort())
  })
})
