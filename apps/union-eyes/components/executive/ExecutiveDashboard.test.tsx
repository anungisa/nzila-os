// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { afterEach, describe, expect, it, vi } from 'vitest'
import en from '@/messages/en-CA.json'
import fr from '@/messages/fr-CA.json'
import ExecutiveDashboard from './ExecutiveDashboard'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const show = async (metrics: Record<string, unknown>, locale: 'en-CA' | 'fr-CA' = 'en-CA') => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ data: { metrics, strategicGoals: [] } })))
  render(
    <NextIntlClientProvider locale={locale} messages={(locale === 'fr-CA' ? fr : en) as never} timeZone="America/Toronto">
      <ExecutiveDashboard organizationId="org-1" userRole="president" />
    </NextIntlClientProvider>,
  )
  await screen.findAllByRole('listitem')
}
const counts = { totalMembers: 12, activeGrievances: 0, grievanceMeetingsNext30Days: 0 }

describe('executive indicators', () => {
  it.each([['en-CA', 'Nothing recorded'], ['fr-CA', 'Rien de consigné']] as const)('says so where nothing was recorded, instead of a zero (%s)', async (locale, words) => {
    await show({ ...counts, atRiskStrategicGoals: null, grievanceResolutionRate: null, duesRemittances: null }, locale)
    expect(screen.getAllByText(words)).toHaveLength(3)
    expect(screen.queryByText(/0\s?%|\$/)).not.toBeInTheDocument()
  })
  it('shows a measured zero as a zero', async () => {
    await show({ ...counts, atRiskStrategicGoals: 0, grievanceResolutionRate: 0, duesRemittances: { expectedAmount: 100, receivedAmount: 0, currency: 'CAD' } })
    expect(screen.queryByText('Nothing recorded')).not.toBeInTheDocument()
    expect(screen.getByText('0%')).toBeInTheDocument()
    expect(screen.getByText(/\$100/)).toBeInTheDocument()
  })
})
