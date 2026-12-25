// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next-intl', async () => (await import('@/tests/support/catalog-next-intl')).catalogNextIntl(() => 'fr-CA'))
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }))
import { EmployerManagement } from '../EmployerManagement'
import { StructureGraph } from '../StructureGraph'
import { WorksiteManagement } from '../WorksiteManagement'

beforeEach(() => vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 }))))
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

/** Words that belong to the English of these screens; none may appear in the French ones. */
const ENGLISH = /\b(Employers?|Worksites?|Refresh|Retry|Failed|Loading|Search|Add|Name|Status|Cancel|Create|Street|Postal|Required?)\b/

describe('the structure screens in French', () => {
  it.each([['employers', EmployerManagement, 'Ajouter un employeur'], ['worksites', WorksiteManagement, 'Ajouter un lieu']] as const)('%s: a failed read, the form and its corrections hold no English', async (_name, Screen, add) => {
    render(<Screen organizationId="org-1" />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Impossible de charger')
    fireEvent.click(screen.getByRole('button', { name: add }))
    fireEvent.click(await screen.findByRole('button', { name: 'Créer' }))
    expect(await screen.findByText('Le nom est requis')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(ENGLISH)
  })
  it('structure: a failed read holds no English', async () => {
    render(<StructureGraph organizationId="org-1" />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Impossible de charger la structure')
    expect(document.body.textContent).not.toMatch(ENGLISH)
  })
})
