// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CaseMandateChoice } from '../case-mandate-choice'

vi.mock('next-intl', () => ({ useLocale: () => 'en-CA' }))

const CASE = '22222222-2222-4222-8222-222222222222'
const mandate = (id: string, over: object = {}) => ({
  id: `${id.repeat(8)}-${id.repeat(4)}-4${id.repeat(3)}-8${id.repeat(3)}-${id.repeat(12)}`, instrumentType: 'mandate', role: 'holder', kind: 'executive_office', powers: ['case.review'],
  holderUserId: 'me', issuerUserId: 'president', status: 'active', effectiveAt: '2026-01-01T00:00:00.000Z', expiresAt: null, revokedAt: null, effective: true, reasons: [],
  resourceIds: [CASE], sourceInstrument: `Art. ${id}; decision 14`, ...over,
})
const answer = (rows: unknown, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: rows }), { status })))
const mount = () => render(<CaseMandateChoice required caseId={CASE} name="mandateId" label="Your mandate" />)
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('the mandate a decision on one case relies on', () => {
  it('offers only live mandates the reader holds for exactly this case', async () => {
    answer([mandate('1'), mandate('2', { effective: false }), mandate('3', { role: 'issuer' }), mandate('4', { resourceIds: [] }), mandate('5', { resourceIds: [CASE, '33333333-3333-4333-8333-333333333333'] }),
      mandate('6', { kind: 'supervisory' })])
    mount()
    expect(await screen.findByRole('option', { name: 'case.review · Art. 1; decision 14' })).toBeInTheDocument()
    expect(screen.getAllByRole('option', { name: /decision 14/ })).toHaveLength(1)
  })
  it('says what to ask for when the reader holds none', async () => {
    answer([])
    mount()
    expect(await screen.findByText(/You hold no accepted mandate limited to this case/)).toHaveTextContent(CASE)
    expect(screen.queryByRole('combobox')).toBeNull()
  })
  it('does not present a failed read as holding none', async () => {
    answer({}, 500)
    mount()
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded')
  })
})
