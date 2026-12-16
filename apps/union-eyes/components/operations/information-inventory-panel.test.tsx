// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { InformationInventoryPanel } from './information-inventory-panel'
afterEach(cleanup)
it('shows required adoption rather than deriving an empty inventory from product tables', async () => { const api = vi.fn().mockResolvedValue({ state: 'adoption_required', inventory: null, exportAuthorized: false, externalCopiesVerified: false }); render(<InformationInventoryPanel api={api} french={false} />); fireEvent.click(screen.getByText('Read adopted inventory')); expect(await screen.findByText(/Independent adoption required/)).toBeInTheDocument(); expect(api).toHaveBeenCalledExactlyOnceWith('/api/admin/retention/inventory') })
it('refuses malformed evidence and has French controls', async () => { const api = vi.fn().mockResolvedValue({ state: 'adopted', inventory: {}, exportAuthorized: true, externalCopiesVerified: true }); render(<InformationInventoryPanel api={api} french />); fireEvent.click(screen.getByText('Lire l’inventaire adopté')); expect(await screen.findByRole('alert')).toHaveTextContent('Lecture de l’inventaire non vérifiée'); expect(screen.queryByRole('list')).not.toBeInTheDocument() })
