// @vitest-environment jsdom
/**
 * The status page words each service and its state in the language of the reader. /api/status answers in English, and the page drew those words
 * as they came on /fr-CA/status and on the status tab of the French trust page.
 */
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ locale: 'fr-CA' }))
vi.mock('next-intl', async () => (await import('@/tests/support/catalog-next-intl')).catalogNextIntl(() => h.locale))

import { StatusPage } from '../StatusPage'

const at = '2026-10-01T12:00:00.000Z'
const answer = {
  status: 'down', uptime: 90_000, version: 'unknown', timestamp: at,
  services: [
    { name: 'Database', status: 'healthy', responseTime: 4, message: 'Operational', lastChecked: at },
    { name: 'Redis', status: 'degraded', message: 'Redis unreachable: rate limiting is degraded (connect ECONNREFUSED 10.0.0.4:6379)', lastChecked: at },
    { name: 'Storage', status: 'down', message: 'Document storage is not reachable or not configured', lastChecked: at },
    { name: 'Queue', status: 'down', message: 'The background-job backend is unreachable', lastChecked: at },
  ],
}

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => answer }))) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('StatusPage', () => {
  it('names the services and says their state in French', async () => {
    h.locale = 'fr-CA'
    render(<StatusPage />)
    for (const words of ['Base de données', 'Limiteur de requêtes (Redis)', 'Stockage des documents', 'Tâches en arrière-plan', 'Fonctionne normalement', 'Pas prêtes ou impossibles à joindre', '1 j 1 h', 'Non précisée'])
      expect(await screen.findByText(words)).toBeInTheDocument()
    const text = document.body.textContent ?? ''
    for (const english of ['Database', 'Storage', 'Queue', 'Operational', 'unreachable', 'healthy', 'degraded', 'down', 'unknown']) expect(text).not.toContain(english)
  })

  it('says the same in English, and never repeats what the probe reported', async () => {
    h.locale = 'en-CA'
    render(<StatusPage />)
    expect(await screen.findByText('Document storage')).toBeInTheDocument()
    expect(screen.getByText('Operational')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('ECONNREFUSED')
  })

  it('still names a service it has no words for', async () => {
    h.locale = 'fr-CA'
    vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ ...answer, services: [{ name: 'Search index', status: 'down', lastChecked: at }] }) })))
    render(<StatusPage />)
    expect(await screen.findByText('Search index')).toBeInTheDocument()
    expect(screen.getByText('Ne fonctionne pas')).toBeInTheDocument()
  })
})
