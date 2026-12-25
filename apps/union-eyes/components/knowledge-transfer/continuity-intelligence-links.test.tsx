// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'

const reader = vi.hoisted(() => ({ opens: [] as string[] }))
vi.mock('next-intl', async () => (await import('@/tests/support/catalog-next-intl')).catalogNextIntl(() => 'fr-CA'))
vi.mock('@/lib/dashboard/page-directory', () => ({ mayOpenPage: (_role: string | undefined, href: string) => reader.opens.includes(href) }))
vi.mock('@/contexts/pilot-mode-context', () => ({ usePilotMode: () => ({ isPilotMode: false }) }))

import { ContinuityIntelligenceCockpit } from './continuity-intelligence-cockpit'
import { OrganizationalMemoryExplorer } from './organizational-memory-explorer'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  reader.opens = []
})

const draw = () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({}, { status: 503 })))
  render(<><ContinuityIntelligenceCockpit /><OrganizationalMemoryExplorer /></>)
  return screen.queryAllByRole('link').map((link) => link.getAttribute('href'))
}

describe('the links between the continuity pages', () => {
  it('are not offered to a reader who may not open the target', () => {
    expect(draw()).toEqual([])
  })

  it('are addresses of the reader’s language for one who may', () => {
    reader.opens = ['/dashboard/knowledge-transfer', '/dashboard/organizational-memory', '/dashboard/continuity-intelligence']
    expect(draw()).toEqual(['/fr-CA/dashboard/knowledge-transfer', '/fr-CA/dashboard/organizational-memory', '/fr-CA/dashboard/continuity-intelligence'])
  })
})
