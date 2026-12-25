// @vitest-environment jsdom
/** The finance and dues screens this release does not contain say so at their layout, in both languages, and draw no page beneath. */
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`) } }))
vi.mock('@/lib/api-auth-guard', () => ({ requireUser: async () => ({ organizationId: 'org' }), hasMinRole: async () => true, isCongressOrg: async () => false }))
vi.mock('@/lib/page-title', () => ({ titled: () => async () => ({}) }))

import AdminDuesLayout from '../admin/dues/layout'
import DuesPaymentLayout from '../dues/pay/layout'
import FinanceLayout from '../finance/layout'
import FinancialLayout from '../financial/layout'

afterEach(cleanup)

describe('finance and dues screens outside this release', () => {
  it.each([
    ['dues administration', AdminDuesLayout, 'Dues administration', 'Administration des cotisations'],
    ['dues payment', DuesPaymentLayout, 'Dues payment', 'Paiement des cotisations'],
    ['finance', FinanceLayout, 'Finance and dues', 'Finances et cotisations'],
    ['financial management', FinancialLayout, 'Financial management', 'Gestion financière'],
  ])('%s: a heading, the notice, and nothing of the page', async (_name, Layout, english, french) => {
    for (const [locale, title, notice] of [['en-CA', english, 'Not available in this release'], ['fr-CA', french, 'Non disponible dans cette version']] as const) {
      render(await Layout({ children: <p>Collected $12,500</p>, params: Promise.resolve({ locale }) }))
      expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument()
      expect(screen.getByRole('alert')).toHaveTextContent(notice)
      expect(screen.queryByText(/12,500/)).not.toBeInTheDocument()
      cleanup()
    }
  })
})
