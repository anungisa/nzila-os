// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { incidentSeverityEnum, incidentTypeEnum } from '@/db/schema/domains/health-safety/health-safety-schema'
import { INCIDENT_SEVERITY_WORDS, INCIDENT_TYPE_WORDS } from '@/lib/health-safety/incident-words'
vi.mock('@/i18n/navigation', () => ({ Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }))
import { IncidentRecord } from '../incident-record'

const ID = '11111111-1111-4111-8111-111111111111'
const ORG = '22222222-2222-4222-8222-222222222222'
const AT = `/api/health-safety/incidents/${ID}`
const base = {
  id: ID, incidentNumber: 'INC-2026-0001', incidentType: 'fall', severity: 'minor', status: 'reported', incidentDate: '2026-02-03T14:00:00Z', closedDate: null, isAnonymous: false,
  reportedByName: 'A. Reporter', locationDescription: 'Loading dock', departmentName: null, injuredPersonName: null, description: 'A pallet fell', whatHappened: null, treatmentProvided: null,
  immediateActionsToken: null, rootCauseAnalysis: null, correctiveActionsSummary: null,
}
let row: Record<string, unknown>
let refuse: { status: number; message: string } | null
let sent: { key: string; body: any; organization: string | null }[]
beforeEach(() => {
  row = { ...base }
  refuse = null
  sent = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    sent.push({ key: `${method} ${url}`, body, organization: new Headers(init?.headers).get('x-ue-expected-organization') })
    if (method !== 'GET' && refuse) return new Response(JSON.stringify({ code: 'X', message: refuse.message }), { status: refuse.status })
    if (method === 'PATCH') row = { ...row, ...body }
    if (url.endsWith('/close')) row = { ...row, status: 'closed', closedDate: '2026-02-05T14:00:00Z' }
    return new Response(JSON.stringify({ success: true, data: { data: row, scope: 'current_restricted_case_authority' } }), { status: 200 })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const show = (locale = 'en-CA') => render(<NextIntlClientProvider locale={locale} messages={{}}><IncidentRecord incidentId={ID} organizationId={ORG} /></NextIntlClientProvider>)

describe('IncidentRecord', () => {
  it('has words for every stored type and severity', () => {
    expect(Object.keys(INCIDENT_TYPE_WORDS).sort()).toEqual([...incidentTypeEnum.enumValues].sort())
    expect(Object.keys(INCIDENT_SEVERITY_WORDS).sort()).toEqual([...incidentSeverityEnum.enumValues].sort())
  })

  it('sends only what was corrected, for this organization, and shows it as read back', async () => {
    show()
    fireEvent.change(await screen.findByLabelText('Root cause'), { target: { value: 'Damaged rack' } })
    fireEvent.change(screen.getByLabelText('Severity'), { target: { value: 'moderate' } })
    fireEvent.submit(screen.getByText('Save the correction').closest('form')!)
    expect(await screen.findByRole('status')).toHaveTextContent('Saved and read back')
    expect(sent.find(({ key }) => key === `PATCH ${AT}`)).toEqual({ key: `PATCH ${AT}`, body: { rootCauseAnalysis: 'Damaged rack', severity: 'moderate' }, organization: ORG })
    expect(screen.getByText('Severity: Moderate')).toBeInTheDocument()
    expect(screen.getAllByText('Damaged rack').length).toBeGreaterThan(0)
  })

  it('sends nothing when nothing changed or a required field was emptied', async () => {
    show()
    const form = (await screen.findByText('Save the correction')).closest('form')!
    fireEvent.submit(form)
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was changed')
    fireEvent.change(screen.getByLabelText('Location'), { target: { value: ' ' } })
    fireEvent.submit(form)
    expect(await screen.findByText(/A required field is empty/)).toBeInTheDocument()
    expect(sent.every(({ key }) => key.startsWith('GET'))).toBe(true)
  })

  it('closes the incident, then no longer offers to close it', async () => {
    show()
    fireEvent.submit((await screen.findByRole('button', { name: 'Close the incident' })).closest('form')!)
    expect(await screen.findByRole('status')).toHaveTextContent('The incident is closed.')
    expect(screen.queryByRole('button', { name: 'Close the incident' })).toBeNull()
    expect(screen.getByText(/^Closed:/)).toBeInTheDocument()
  })

  it('says in French why a person who may correct may not close', async () => {
    refuse = { status: 403, message: 'Current case transition authority is required' }
    show('fr-CA')
    fireEvent.submit((await screen.findByRole('button', { name: 'Fermer l’incident' })).closest('form')!)
    expect(await screen.findByRole('alert')).toHaveTextContent('Fermer l’incident exige le pouvoir de faire avancer le dossier lié.')
    expect(screen.getByText('Signalé')).toBeInTheDocument()
  })
})
