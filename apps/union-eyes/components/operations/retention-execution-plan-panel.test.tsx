// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { RetentionExecutionPlanPanel } from './retention-execution-plan-panel'
afterEach(cleanup)
it('does not infer an executed schedule from an absent adopted plan', async () => { const api = vi.fn().mockResolvedValue({ state: 'adoption_required', plan: null }); render(<RetentionExecutionPlanPanel api={api} french={false} />); fireEvent.click(screen.getByText('Read adopted execution plan')); expect(await screen.findByText(/Independent adoption required/)).toBeInTheDocument(); expect(api).toHaveBeenCalledExactlyOnceWith('/api/admin/retention/execution-plan'); expect(screen.getByRole('button',{name:'Read adopted execution plan'})).toHaveTextContent('Read adopted execution plan') })
it('preserves failures and French parity rather than reporting an empty successful plan', async () => { const api = vi.fn().mockRejectedValue(new Error('authority unavailable')); render(<RetentionExecutionPlanPanel api={api} french />); fireEvent.click(screen.getByText('Lire le plan adopté')); expect(await screen.findByRole('alert')).toHaveTextContent('Le plan ne peut pas être vérifié.'); expect(screen.queryByRole('list')).not.toBeInTheDocument() })
