// @vitest-environment jsdom
/** Browser console over controlled HTTP transport. This does not prove native authority or a served browser run. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'

const ORG = '11111111-1111-4111-8111-111111111111'
const MANDATE = '22222222-2222-4222-8222-222222222222'
const REQUEST = '33333333-3333-4333-8333-333333333333'
const RULE = '44444444-4444-4444-8444-444444444444'
const m = vi.hoisted(() => ({ locale: 'en-CA', org: '11111111-1111-4111-8111-111111111111', actor: 'officer-a', fetch: vi.fn() }))
vi.mock('next-intl', () => ({ useLocale: () => m.locale }))
vi.mock('@/lib/hooks/use-organization', () => ({
  useOrganizationId: () => m.org,
  useOrganization: () => ({ userMemberships: [{ organizationId: m.org, userId: m.actor }] }),
}))
vi.mock('@nzila/platform-auth/entra/client', () => ({ useAuth: () => ({ userId: 'controlled-provider-subject' }) }))
import { AuthorityConsole } from '../authority-console'

const ok = (data: unknown, status = 200) => new Response(JSON.stringify({ success: true, data }), { status })
const refused = (status: number, code: string, message: string) => new Response(JSON.stringify({ success: false, error: 'DENIED', code, message }), { status })

let mandate: Record<string, unknown>
let approval: Record<string, unknown>
let nomineeCanAccept = false
let nomineeAcceptance: { id: string; acceptedAt: string } | null
let parentProposalStatus: 'current' | 'expired'
let loseParentProposalResponse: boolean
let ignoreSuspend = false
let calls: Array<{ url: string; body: unknown }>
let issuedPowers: string[] | null
let dormant: Record<string, unknown>
const DORMANT_MANDATE = '66666666-6666-4666-8666-666666666666'
const ISSUED = '77777777-7777-4777-8777-777777777777'

beforeEach(() => {
  vi.clearAllMocks()
  m.locale = 'en-CA'
  m.org = ORG
  m.actor = 'officer-a'
  ignoreSuspend = false
  nomineeCanAccept = false
  nomineeAcceptance = null
  parentProposalStatus = 'current'
  loseParentProposalResponse = false
  calls = []
  issuedPowers = null
  sessionStorage.clear()
  localStorage.clear()
  dormant = {
    principalUserId: 'former-officer', membershipActive: false, total: 2, withheld: 1,
    items: [{ id: DORMANT_MANDATE, instrumentType: 'mandate', role: 'holder', kind: 'executive_office', powers: ['approve'], caseId: null,
      status: 'active', expiresAt: '2026-12-01T00:00:00.000Z', disposition: 'revoke_mandate' }],
  }
  mandate = {
    id: MANDATE, instrumentType: 'mandate', role: 'issuer', kind: 'executive_office', powers: ['approve'],
    holderUserId: 'officer-b', issuerUserId: 'officer-a', status: 'active', effectiveAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2026-12-01T00:00:00.000Z', revokedAt: null, effective: true, reasons: [],
  }
  approval = {
    id: REQUEST, subjectType: 'rule_adoption', subjectId: RULE, proposedBy: 'officer-c', requiredApprovals: 2, approvals: 0,
    rejections: 0, riskClass: 'high', status: 'open', createdAt: '2026-01-02T00:00:00.000Z', relation: 'named_approver',
    myDecision: null, canDecide: true, denialReasons: [],
  }
  m.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT' && url === `/api/governance/parent-trusteeships/${RULE}`) {
      calls.push({ url, body: JSON.parse(String(init.body)) })
      nomineeAcceptance = { id: MANDATE, acceptedAt: '2026-01-02T00:00:00Z' }
      return ok({ ...nomineeAcceptance, grantsAuthority: false })
    }
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body))
      calls.push({ url, body })
      if (url === `/api/governance/parent-trusteeships/${RULE}`) {
        if (loseParentProposalResponse) {
          loseParentProposalResponse = false
          parentProposalStatus = 'expired'
          throw new Error('Controlled lost proposal response')
        }
        return ok({ versionId: ISSUED, contentSha256: 'a'.repeat(64), replayed: true, grantsAuthority: false }, 201)
      }
      if (url.endsWith(`/approvals/${REQUEST}/decisions`)) {
        approval = { ...approval, myDecision: body.decision, approvals: 1 }
        return ok({ decisionId: '55555555-5555-4555-8555-555555555555' }, 201)
      }
      if (url === '/api/governance/authority/mandates') {
        // The server stores what the test says it stores, not necessarily what was submitted.
        issuedPowers = ['approve', 'sign']
        return ok({ mandateId: ISSUED }, 201)
      }
      if (url.endsWith(`/mandates/${DORMANT_MANDATE}/state`)) {
        dormant = { ...dormant, total: 1, items: [] }
        return ok({ mandateId: DORMANT_MANDATE, change: body.change })
      }
      if (url.endsWith(`/mandates/${MANDATE}/state`)) {
        if (body.change === 'revoke') return refused(403, 'NO_ACTIVE_ISSUANCE_RULE', 'executive_office/revoke denied: NO_ACTIVE_ISSUANCE_RULE')
        if (!ignoreSuspend) mandate = { ...mandate, status: 'suspended', effective: false, reasons: ['INSTRUMENT_EXPIRED_OR_REVOKED'] }
        return ok({ mandateId: MANDATE, change: body.change })
      }
      throw new Error('Unexpected write ' + url)
    }
    if (url === '/api/governance/authority/mandates') return ok(issuedPowers
      ? [mandate, { ...mandate, id: ISSUED, holderUserId: 'officer-d', powers: issuedPowers }]
      : [mandate])
    if (url.startsWith('/api/governance/authority/dormant?')) return ok(dormant)
    if (url === '/api/governed-matters?matterType=office_vacancy')
      return ok([{ id: RULE, title: 'Vacant treasurer office', closed: false }, { id: REQUEST, title: 'Filled last year', closed: true }])
    if (url === '/api/governance/authority/approvals') return ok([approval])
    if (url === '/api/governance/authority/rules') return ok([{
      id: RULE, domain: 'executive_office', operation: 'issue', version: 1, status: 'draft', issuerCapacities: ['executive'],
      issuerMandateKind: null, issuerMandatePower: null, allowedPowers: ['approve'], maxTermDays: 365, requiresAcceptance: true,
      requiredIndependentApprovals: 1, sourceInstrument: 'Synthetic constitution art. 9', draftedBy: 'officer-c', approvedBy: [],
      createdAt: '2026-01-01T00:00:00.000Z', activatedAt: null, retiredAt: null, adoptionRequestId: REQUEST, adoptionStatus: 'open',
    }])
    if (url === '/api/governance/authority/recusals') return ok([])
    if (url === '/api/governance/trusteeships') return ok([])
    if (url === `/api/governance/parent-trusteeships/${RULE}`) return ok([{
      id: ISSUED, contentSha256: 'a'.repeat(64), approvalRequestId: REQUEST, approvalStatus: 'satisfied', proposalStatus: parentProposalStatus,
      grantsAuthority: false, acceptance: nomineeAcceptance, canAccept: nomineeCanAccept && !nomineeAcceptance,
      content: {
        sourceInstrument: 'Synthetic resolution', trusteeUserId: 'proposed-trustee',
        effectiveAt: '2026-01-01T00:00:00Z', expiresAt: '2026-12-01T00:00:00Z',
        reason: 'Synthetic proposal reason', requestedPowers: ['review_governance_recovery'],
        evidenceReferences: [{ documentId: RULE, sha256: 'b'.repeat(64) }],
      },
    }])
    if (url.startsWith('/api/stewards')) return new Response(JSON.stringify({ success: true, data: { data: [], view: 'officer', page: 1, limit: 100 } }))
    throw new Error('Unexpected URL ' + url)
  })
  vi.stubGlobal('fetch', m.fetch)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const mount = () => render(<AuthorityConsole organizationId={ORG} userId="officer-a" />)
const section = async (name: RegExp) => within((await screen.findByRole('heading', { name })).closest('section')!)

describe('governance authority console', () => {
  it('reviews a parent proposal without presenting it as active (en-CA and fr-CA)', async () => {
    nomineeAcceptance = { id: MANDATE, acceptedAt: '2026-01-02T00:00:00Z' }
    for (const [locale, heading, label, read, review, accepted, evidence, powers, active] of [
      ['en-CA', 'Parent trusteeship proposals', 'Constituent organization ID to review', 'Read proposal history',
        'Independent review requirement met; no authority granted', 'Nominee accepted; no authority granted',
        'Declared evidence references', 'Requested powers (no delegation)', 'In force'],
      ['fr-CA', 'Propositions de tutelle par l’organisation mère', 'Identifiant de l’organisation constituante à examiner', 'Consulter l’historique des propositions',
        'Exigence d’examen indépendant satisfaite; aucun pouvoir accordé', 'La personne proposée a accepté; aucun pouvoir accordé',
        'Références déclarées des pièces justificatives', 'Pouvoirs demandés (sans délégation)', 'En vigueur'],
    ]) {
      m.locale = locale
      const view = mount()
      try {
        const panel = within((await screen.findByRole('heading', { name: heading })).closest('section')!)
        fireEvent.change(panel.getByLabelText(label), { target: { value: RULE } })
        fireEvent.click(panel.getByRole('button', { name: read }))
        expect(await panel.findByText(review)).toBeInTheDocument()
        expect(panel.getByText(new RegExp(accepted))).toBeInTheDocument()
        expect(panel.getByText(/Synthetic resolution · proposed-trustee/)).toBeInTheDocument()
        expect(panel.getByText(new RegExp('^' + powers.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&') + ':'))).toBeInTheDocument()
        expect(within(panel.getByRole('list', { name: evidence })).getByText(`${RULE} · SHA-256 ${'b'.repeat(64)}`)).toBeInTheDocument()
        expect(panel.queryByText(active, { exact: true })).not.toBeInTheDocument()
        expect(panel.queryByRole('button', { name: /^(Activate|Activer)/ })).not.toBeInTheDocument()
        expect(calls).toEqual([])
        expect(m.fetch.mock.calls.some(([url, init]) => url === `/api/governance/parent-trusteeships/${RULE}` && !init?.method)).toBe(true)
      } finally { view.unmount() }
    }
  })

  it('accepts the reviewed content digest and displays the receipt only after independent readback', async () => {
    nomineeCanAccept = true
    mount()
    const panel = await section(/Parent trusteeship proposals/)
    fireEvent.change(panel.getByLabelText('Constituent organization ID to review'), { target: { value: RULE } })
    fireEvent.click(panel.getByRole('button', { name: 'Read proposal history' }))
    expect(await panel.findByText(/Synthetic proposal reason/)).toBeInTheDocument()
    fireEvent.click(await panel.findByRole('button', { name: 'Accept this reviewed proposal' }))
    expect(await panel.findByText(/Nominee accepted; no authority granted/)).toBeInTheDocument()
    expect(calls).toEqual([{
      url: `/api/governance/parent-trusteeships/${RULE}`,
      body: { proposalId: ISSUED, proposalContentSha256: 'a'.repeat(64) },
    }])
    expect(panel.queryByRole('button', { name: 'Accept this reviewed proposal' })).not.toBeInTheDocument()
  })

  it.each([
    ['en-CA', 'Parent trusteeship proposals', 'Constituent organization ID to review', 'Read proposal history',
      'Proposal expired; retained for the record. No authority granted.', 'Nominee accepted; no authority granted', 'Accept this reviewed proposal'],
    ['fr-CA', 'Propositions de tutelle par l’organisation mère', 'Identifiant de l’organisation constituante à examiner', 'Consulter l’historique des propositions',
      'Proposition expirée; conservée au registre. Aucun pouvoir accordé.', 'La personne proposée a accepté; aucun pouvoir accordé', 'Accepter cette proposition examinée'],
  ])('shows expired proposals and retained receipts without presenting them as active (%s)', async (locale, heading, label, action, status, receipt, accept) => {
    m.locale = locale
    parentProposalStatus = 'expired'
    nomineeAcceptance = { id: MANDATE, acceptedAt: '2026-01-02T00:00:00Z' }
    mount()
    const panel = within((await screen.findByRole('heading', { name: heading })).closest('section')!)
    fireEvent.change(panel.getByLabelText(label), { target: { value: RULE } })
    fireEvent.click(panel.getByRole('button', { name: action }))
    expect(await panel.findByText(status)).toBeInTheDocument()
    expect(panel.getByText(new RegExp(receipt))).toBeInTheDocument()
    expect(panel.queryByRole('button', { name: accept })).not.toBeInTheDocument()
    expect(panel.getByText(/Synthetic resolution/)).toBeInTheDocument()
    expect(calls).toEqual([])
  })

  it('reuses the operation after a lost response and confirms historical replay without claiming another write', async () => {
    loseParentProposalResponse = true
    mount()
    const panel = await section(/Parent trusteeship proposals/)
    for (const [label, value] of [
      ['Direct constituent organization ID', RULE],
      ['Proposed trustee', 'proposed-trustee'],
      ['Independent executive reviewers (at least two)', 'reviewer-a, reviewer-b'],
      ['Governing instrument reference', 'Synthetic resolution'],
      ['Evidence document ID', RULE],
      ['Evidence SHA-256', 'b'.repeat(64)],
      ['Reason', 'Synthetic proposal reason'],
      ['Effective from', '2026-01-01T00:00'],
      ['Expires at', '2026-12-01T00:00'],
    ]) fireEvent.change(panel.getByLabelText(label), { target: { value } })
    fireEvent.click(panel.getByRole('checkbox', { name: 'Review governance recovery' }))
    const submit = panel.getByRole('button', { name: 'Submit for independent review' })
    fireEvent.click(submit)
    expect(await screen.findByText(/The change could not be fully confirmed/)).toBeInTheDocument()
    expect(submit).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Reload register' }))
    await waitFor(() => expect(submit).toBeEnabled())
    fireEvent.click(submit)
    expect(await screen.findByText('Existing proposal confirmed; no new proposal was created.')).toBeInTheDocument()
    expect(await panel.findByText(/Proposal expired; retained for the record/)).toBeInTheDocument()
    expect(calls).toHaveLength(2)
    expect(calls[1]).toEqual(calls[0])
  })

  it('shows the register and records an approval decision that is read back', async () => {
    mount()
    const instruments = await section(/My mandates and delegations/)
    expect(instruments.getByText('Executive office')).toBeInTheDocument()
    expect(instruments.getByText('In force')).toBeInTheDocument()
    const rules = await section(/Issuance rules/)
    expect(rules.getByText(/adoption Open/)).toBeInTheDocument()
    const queue = await section(/Approval queue/)
    fireEvent.change(queue.getByLabelText('Decision'), { target: { value: 'approved' } })
    fireEvent.click(queue.getByRole('button', { name: 'Record decision' }))
    await screen.findByText('Saved and read back from the server.')
    expect(calls).toEqual([{ url: `/api/governance/authority/approvals/${REQUEST}/decisions`, body: { decision: 'approved' } }])
    expect((await section(/Approval queue/)).getByText(/Your decision/)).toHaveTextContent('Approved')
  })

  it('shows the kernel refusal and its code, and claims nothing', async () => {
    mount()
    fireEvent.click((await section(/My mandates and delegations/)).getByRole('button', { name: 'Revoke' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('NO_ACTIVE_ISSUANCE_RULE')
    expect(screen.queryByText('Saved and read back from the server.')).not.toBeInTheDocument()
    expect((await section(/My mandates and delegations/)).getByRole('button', { name: 'Suspend' })).toBeEnabled()
  })

  it('a write the register does not read back blocks further writes until reload', async () => {
    ignoreSuspend = true
    mount()
    fireEvent.click((await section(/My mandates and delegations/)).getByRole('button', { name: 'Suspend' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be fully confirmed')
    await waitFor(() => expect((within(screen.getByRole('heading', { name: /My mandates/ }).closest('section')!)).getByRole('button', { name: 'Suspend' })).toBeDisabled())
    ignoreSuspend = false
    fireEvent.click(screen.getByRole('button', { name: 'Reload register' }))
    await screen.findByText('Records reloaded from the server.')
    expect((await section(/My mandates and delegations/)).getByRole('button', { name: 'Suspend' })).toBeEnabled()
  })

  it('suspending an issued mandate is read back as suspended', async () => {
    mount()
    fireEvent.click((await section(/My mandates and delegations/)).getByRole('button', { name: 'Suspend' }))
    await screen.findByText('Saved and read back from the server.')
    const instruments = await section(/My mandates and delegations/)
    expect(instruments.getByText(/not in its period, or withdrawn/)).toBeInTheDocument()
    expect(instruments.getByRole('button', { name: 'Resume' })).toBeInTheDocument()
  })

  it('a mandate stored with other powers than submitted is not confirmed', async () => {
    mount()
    const issue = await section(/Issue a mandate/)
    fireEvent.change(issue.getByLabelText('Holder'), { target: { value: 'officer-d' } })
    fireEvent.change(issue.getByLabelText('Kind'), { target: { value: 'executive_office' } })
    fireEvent.change(issue.getByLabelText('Powers (comma separated)'), { target: { value: 'approve' } })
    fireEvent.change(issue.getByLabelText('Effective from'), { target: { value: '2026-02-01T09:00' } })
    fireEvent.change(issue.getByLabelText('Expires at'), { target: { value: '2026-11-01T09:00' } })
    fireEvent.click(issue.getByRole('button', { name: 'Submit' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be fully confirmed')
    expect(calls).toEqual([expect.objectContaining({ url: '/api/governance/authority/mandates', body: expect.objectContaining({ holderUserId: 'officer-d', powers: ['approve'] }) })])
  })

  it('limits a mandate to the cases named, and sends nothing for a reference that is not one', async () => {
    mount()
    const issue = await section(/Issue a mandate/)
    fireEvent.change(issue.getByLabelText('Holder'), { target: { value: 'officer-d' } })
    fireEvent.change(issue.getByLabelText('Kind'), { target: { value: 'executive_office' } })
    fireEvent.change(issue.getByLabelText('Powers (comma separated)'), { target: { value: 'approve' } })
    fireEvent.change(issue.getByLabelText('Effective from'), { target: { value: '2026-02-01T09:00' } })
    fireEvent.change(issue.getByLabelText('Expires at'), { target: { value: '2026-11-01T09:00' } })
    const cases = issue.getByLabelText(/Only these cases/)
    fireEvent.change(cases, { target: { value: 'G-2026-14' } })
    fireEvent.click(issue.getByRole('button', { name: 'Submit' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('A case reference is not valid. Nothing was sent.')
    expect(calls).toEqual([])
    fireEvent.change(cases, { target: { value: '22222222-2222-4222-8222-222222222222' } })
    fireEvent.click(issue.getByRole('button', { name: 'Submit' }))
    await vi.waitFor(() => expect(calls).toEqual([expect.objectContaining({ url: '/api/governance/authority/mandates', body: expect.objectContaining({ scope: { resourceIds: ['22222222-2222-4222-8222-222222222222'] } }) })]))
  })

  it('keeps prepared mandates in session storage only and clears other tenants and legacy copies', async () => {
    localStorage.setItem(`ue.governance.prepared-mandates.${ORG}.officer-a`, '[]')
    sessionStorage.setItem('ue.governance.prepared-mandates.99999999-9999-4999-8999-999999999999.officer-a', '[]')
    sessionStorage.setItem(`ue.governance.prepared-mandates.${ORG}.officer-z`, '[]')
    mount()
    await section(/Issue a mandate/)
    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
  })

  it('lists dormant authority and reads back each governed ending', async () => {
    mount()
    const panel = await section(/Dormant authority before reinstatement/)
    fireEvent.change(panel.getByLabelText('Member'), { target: { value: 'former-officer' } })
    fireEvent.click(panel.getByRole('button', { name: 'Show dormant authority' }))
    expect(await panel.findByText(/Dormant instruments: 2 · not yours to end: 1/)).toBeInTheDocument()
    fireEvent.click(panel.getByRole('button', { name: 'Revoke mandate' }))
    await screen.findByText('Saved and read back from the server.')
    expect(calls).toContainEqual({ url: `/api/governance/authority/mandates/${DORMANT_MANDATE}/state`, body: { change: 'revoke' } })
    expect(panel.getByText(/Dormant instruments: 1/)).toBeInTheDocument()
    expect(panel.queryByRole('button', { name: 'Revoke mandate' })).not.toBeInTheDocument()
  })

  it('reads in French', async () => {
    m.locale = 'fr-CA'
    mount()
    expect(await screen.findByRole('heading', { name: 'Mes mandats et délégations' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'File des approbations' })).toBeInTheDocument()
  })

  it.each([
    ['en-CA', 'Constituent intervention mandate', 'Adopted policy version ID', 'Request scoped intervention mandate'],
    ['fr-CA', 'Mandat d’intervention de l’organisation constituante', 'Identifiant de la version de politique adoptée', 'Demander le mandat d’intervention limité'],
  ])('presents target-owned intervention actions with accessible %s labels and no parent grant', async (locale, heading, label, button) => {
    m.locale = locale
    mount()
    const panel = await section(new RegExp(heading))
    expect(panel.getByLabelText(label)).toBeRequired()
    expect(panel.getByRole('button', { name: button })).toBeInTheDocument()
    expect(panel.queryByText('Activate parent authority')).not.toBeInTheDocument()
    expect(calls).toEqual([])
  })

  it('refuses to work in an organization other than the bound one', async () => {
    m.org = '99999999-9999-4999-8999-999999999999'
    mount()
    expect(await screen.findByRole('alert')).toHaveTextContent('The organization changed')
    expect(m.fetch).not.toHaveBeenCalled()
  })
})

it.each(['en-CA','fr-CA'])('reads back the exact non-authorizing transition observation in %s',async locale=>{
  m.locale=locale
  const original=m.fetch.getMockImplementation()!
  const key=`institutional-restoration-receipt.${MANDATE}`
  const receipt={schema:'ue.institutional-restoration.receipt.v1',organizationId:ORG,transitionVersionId:RULE,transitionContentSha256:'a'.repeat(64),
    predecessorMandateId:MANDATE,purpose:'restore_offices',observedFactsSha256:'b'.repeat(64),observedAt:'2026-12-16T12:00:00Z',recorderUserId:'officer-a',grantsAuthority:false}
  let written=false
  m.fetch.mockImplementation(async(url:string,init?:RequestInit)=>{
    if(url==='/api/governance/institutional-interventions'&&init?.method==='POST'){
      written=true
      return ok({receiptId:REQUEST,receiptKey:key,grantsAuthority:false})
    }
    if(url===`/api/governance/instruments/policy/${key}/versions`){
      expect(written).toBe(true)
      return ok({kind:'policy',key,current:null,pending:[],versions:[{id:REQUEST,version:1,content:receipt,contentSha256:'c'.repeat(64),sourceInstrument:null,
        authoredBy:'officer-a',authoredAt:'2026-12-16T12:00:00Z',approvalRequestId:null,approvedBy:null,approvedAt:null}]})
    }
    return original(url,init)
  })
  mount()
  const panel=await section(locale==='fr-CA'?/Mandat d’intervention de l’organisation constituante/:/Constituent intervention mandate/)
  fireEvent.change(panel.getByLabelText(locale==='fr-CA'?'Identifiant de la version du plan de transition adopté':'Adopted transition plan version ID'),{target:{value:RULE}})
  fireEvent.change(panel.getByLabelText(locale==='fr-CA'?'Empreinte du contenu du plan de transition adopté':'Adopted transition plan content hash'),{target:{value:'a'.repeat(64)}})
  fireEvent.click(panel.getByRole('button',{name:locale==='fr-CA'?'Vérifier et consigner le rétablissement ou la succession':'Verify and record restoration or succession'}))
  expect(await panel.findByText(locale==='fr-CA'?/Observation de transition relue; aucune autorité conférée/:/Transition observation read back; no authority granted/)).toBeInTheDocument()
})

it('does not report restoration when its independent receipt readback fails',async()=>{
  const original=m.fetch.getMockImplementation()!
  m.fetch.mockImplementation(async(url:string,init?:RequestInit)=>{
    if(url==='/api/governance/institutional-interventions'&&init?.method==='POST')return ok({receiptId:REQUEST,receiptKey:`institutional-restoration-receipt.${MANDATE}`,grantsAuthority:false})
    if(url.includes('/institutional-restoration-receipt.'))return refused(503,'CONTROLLED_READBACK_UNAVAILABLE','Controlled readback failure')
    return original(url,init)
  })
  mount()
  const panel=await section(/Constituent intervention mandate/)
  fireEvent.change(panel.getByLabelText('Adopted transition plan version ID'),{target:{value:RULE}})
  fireEvent.change(panel.getByLabelText('Adopted transition plan content hash'),{target:{value:'a'.repeat(64)}})
  fireEvent.click(panel.getByRole('button',{name:'Verify and record restoration or succession'}))
  expect(await screen.findByRole('alert')).toHaveTextContent('The change could not be fully confirmed')
  expect(panel.queryByText(/Transition observation read back/)).not.toBeInTheDocument()
})

function explicitlyAdoptedInterventionHistory() {
  const powers=['monitor','issue_finding']
  const key=`institutional-intervention.${ORG}`
  const row={id:RULE,version:1,contentSha256:'a'.repeat(64),sourceInstrument:null,authoredBy:'independent-policy-author',authoredAt:'2026-12-16T12:00:00Z',
    approvalRequestId:REQUEST,approvedBy:'independent-policy-approver',approvedAt:'2026-12-16T12:00:00Z',
    content:{schema:'ue.institutional-intervention.v1',parentOrganizationId:REQUEST,constituentOrganizationId:ORG,
      governingInstrument:'Synthetic explicitly adopted target review instrument',evidenceReferences:[{documentId:MANDATE,sha256:'b'.repeat(64)}],
      targetMandate:{id:ISSUED,trusteeUserId:'officer-d',reviewIds:[MANDATE],powers},allowedPowers:['review_governance_recovery'],
      effectiveAt:'2026-01-01T00:00:00Z',expiresAt:'2027-01-01T00:00:00Z',maximumTermDays:730,delegation:'prohibited',
      constituentAdmission:'independent_target_kernel_required',restoration:'review_each_suspended_mandate'}}
  return{key,powers,row,history:{kind:'policy',key,current:row,pending:[],versions:[row]}}
}

it.each([false,true])('confirms trustee issuance only against the independently read exact adopted powers; altered readback=%s',async altered=>{
  const original=m.fetch.getMockImplementation()!
  const policy=explicitlyAdoptedInterventionHistory()
  let issued=false
  m.fetch.mockImplementation(async(url:string,init?:RequestInit)=>{
    if(url===`/api/governance/instruments/policy/${policy.key}/versions`)return ok(policy.history)
    if(url==='/api/governance/institutional-interventions'&&init?.method==='POST'){
      issued=true
      calls.push({url,body:JSON.parse(String(init.body))})
      return ok({mandateId:ISSUED})
    }
    if(url==='/api/governance/authority/mandates'&&issued)return ok([mandate,{...mandate,id:ISSUED,kind:'governance_review',holderUserId:'officer-d',powers:altered?['monitor']:policy.powers}])
    return original(url,init)
  })
  mount()
  const panel=await section(/Constituent intervention mandate/)
  fireEvent.change(panel.getByLabelText('Reviewed policy version ID'),{target:{value:RULE}})
  fireEvent.change(panel.getByLabelText('Reviewed policy content hash'),{target:{value:'a'.repeat(64)}})
  fireEvent.change(panel.getByLabelText('Satisfied mandate approval request ID'),{target:{value:REQUEST}})
  fireEvent.click(panel.getByRole('button',{name:'Issue reviewed intervention mandate'}))
  if(altered){
    expect(await screen.findByRole('alert')).toHaveTextContent('The change could not be fully confirmed')
    expect(screen.queryByText('Saved and read back from the server.')).not.toBeInTheDocument()
  }else expect(await screen.findByText('Saved and read back from the server.')).toBeInTheDocument()
  expect(calls).toContainEqual({url:'/api/governance/institutional-interventions',body:{action:'issue',policyVersionId:RULE,policyContentSha256:'a'.repeat(64),approvalRequestId:REQUEST}})
})

it('refuses trustee issuance when the current adopted policy hash does not match the reviewed commitment',async()=>{
  const original=m.fetch.getMockImplementation()!
  const policy=explicitlyAdoptedInterventionHistory()
  m.fetch.mockImplementation(async(url:string,init?:RequestInit)=>{
    if(url===`/api/governance/instruments/policy/${policy.key}/versions`)return ok({...policy.history,current:{...policy.row,contentSha256:'b'.repeat(64)}})
    return original(url,init)
  })
  mount()
  const panel=await section(/Constituent intervention mandate/)
  fireEvent.change(panel.getByLabelText('Reviewed policy version ID'),{target:{value:RULE}})
  fireEvent.change(panel.getByLabelText('Reviewed policy content hash'),{target:{value:'a'.repeat(64)}})
  fireEvent.change(panel.getByLabelText('Satisfied mandate approval request ID'),{target:{value:REQUEST}})
  fireEvent.click(panel.getByRole('button',{name:'Issue reviewed intervention mandate'}))
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(calls).toEqual([])
})

it.each([
  ['en-CA','Review ID to close','Review closure evidence','Close and verify intervention review'],
  ['fr-CA','Identifiant de l’examen à clôturer','Preuve de clôture de l’examen','Clôturer et vérifier l’examen d’intervention'],
])('closes an intervention review and confirms the independently fetched closure in %s',async(locale,idLabel,evidenceLabel,button)=>{
  m.locale=locale
  const original=m.fetch.getMockImplementation()!,closedAt='2026-12-17T01:00:00.000Z'
  m.fetch.mockImplementation(async(url:string,init?:RequestInit)=>{
    if(url==='/api/governance/institutional-interventions'&&init?.method==='POST'){
      calls.push({url,body:JSON.parse(String(init.body))})
      return ok({reviewId:RULE,status:'closed',closedAt})
    }
    if(url===`/api/governance/institutional-interventions?reviewId=${RULE}`)return ok({reviewId:RULE,status:'closed',closedAt})
    return original(url,init)
  })
  mount()
  const panel=await section(locale==='fr-CA'?/Mandat d’intervention de l’organisation constituante/:/Constituent intervention mandate/)
  fireEvent.change(panel.getByLabelText(idLabel),{target:{value:RULE}})
  fireEvent.change(panel.getByLabelText(evidenceLabel),{target:{value:'Synthetic source review closure evidence'}})
  fireEvent.click(panel.getByRole('button',{name:button}))
  await waitFor(()=>expect(m.fetch).toHaveBeenCalledWith(`/api/governance/institutional-interventions?reviewId=${RULE}`,expect.any(Object)))
  expect(calls).toContainEqual({url:'/api/governance/institutional-interventions',body:{action:'close_review',reviewId:RULE,evidence:'Synthetic source review closure evidence'}})
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

it('requires reload when review closure readback differs from the mutation receipt',async()=>{
  const original=m.fetch.getMockImplementation()!
  m.fetch.mockImplementation(async(url:string,init?:RequestInit)=>{
    if(url==='/api/governance/institutional-interventions'&&init?.method==='POST')return ok({reviewId:RULE,status:'closed',closedAt:'2026-12-17T01:00:00.000Z'})
    if(url===`/api/governance/institutional-interventions?reviewId=${RULE}`)return ok({reviewId:REQUEST,status:'closed',closedAt:'2026-12-17T01:00:00.000Z'})
    return original(url,init)
  })
  mount();const panel=await section(/Constituent intervention mandate/)
  fireEvent.change(panel.getByLabelText('Review ID to close'),{target:{value:RULE}})
  fireEvent.change(panel.getByLabelText('Review closure evidence'),{target:{value:'Synthetic source review closure evidence'}})
  fireEvent.click(panel.getByRole('button',{name:'Close and verify intervention review'}))
  expect(await screen.findByRole('alert')).toHaveTextContent('could not be fully confirmed')
  expect(panel.getByRole('button',{name:'Close and verify intervention review'})).toBeDisabled()
})

it.each([
  ['en-CA','Private policy namespace','Read author transition','Personally accept author transition',false],
  ['fr-CA','Espace de noms de la politique privée','Lire la transition d’auteur','Accepter personnellement la transition d’auteur',false],
  ['en-CA','Private policy namespace','Read author transition','Personally accept author transition',true],
])('personally accepts an exact private author plan and verifies receipt in %s; mismatched=%s',async(locale,label,readButton,acceptButton,mismatched)=>{
  m.locale=String(locale)
  const original=m.fetch.getMockImplementation()!,key=`privacy-notification.${RULE}`
  let accepted=false
  const plan={id:REQUEST,contentSha256:'a'.repeat(64),content:{schema:'ue.private-author-transition.v1',organizationId:ORG,instrumentKey:key,newAuthorId:'officer-a',
    predecessor:{versionId:RULE,version:2,contentSha256:'b'.repeat(64)},historicalReferences:[],purpose:'Synthetic exact documentary author custody handover',disclosure:'exact_predecessor_and_declared_history',notBefore:'2026-01-01T00:00:00.000Z',expiresAt:'2026-01-02T00:00:00.000Z'}}
  const row={id:RULE,version:2,content:{synthetic:'exact predecessor'},contentSha256:'b'.repeat(64),sourceInstrument:null,authoredBy:'former-author',authoredAt:'2026-01-01T00:00:00.000Z',approvalRequestId:MANDATE,approvedBy:'independent-reviewer',approvedAt:'2026-01-01T01:00:00.000Z'}
  m.fetch.mockImplementation(async(url:string,init?:RequestInit)=>{
    if(url===`/api/governance/private-author-transitions?instrumentKey=${key}`)return ok({transitionKey:'private-author-transition.'+'a'.repeat(64),current:plan,pending:[],acceptance:accepted?{id:ISSUED,acceptedAt:'2026-01-01T02:00:00.000Z',newAuthorId:mismatched?'other-nominee':'officer-a'}:null,grantsAuthority:false})
    if(url==='/api/governance/private-author-transitions'&&init?.method==='POST'){
      calls.push({url,body:JSON.parse(String(init.body))});accepted=true
      return ok({acceptanceVersionId:ISSUED,transitionVersionId:REQUEST,newAuthorId:'officer-a',grantsAuthority:false})
    }
    if(url===`/api/governance/instruments/policy/${key}/versions`)return ok({kind:'policy',key,current:row,pending:[],versions:[row]})
    return original(url,init)
  })
  mount();const panel=await section(locale==='fr-CA'?/Transition de l’auteur/:/Private policy author transition/)
  fireEvent.change(panel.getByLabelText(String(label)),{target:{value:key}})
  fireEvent.click(panel.getByRole('button',{name:String(readButton)}))
  fireEvent.click(await panel.findByRole('button',{name:String(acceptButton)}))
  expect(calls).toContainEqual({url:'/api/governance/private-author-transitions',body:{action:'accept',instrumentKey:key,transitionVersionId:REQUEST,transitionContentSha256:'a'.repeat(64)}})
  if(mismatched){
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be fully confirmed')
    expect(panel.getByRole('button',{name:String(acceptButton)})).toBeDisabled()
  }else{
    await waitFor(()=>expect(m.fetch).toHaveBeenCalledWith(`/api/governance/instruments/policy/${key}/versions`,expect.any(Object)))
    expect(await panel.findByText(/Nominee acceptance read back|Acceptation de la personne désignée relue/)).toBeInTheDocument()
  }
})
