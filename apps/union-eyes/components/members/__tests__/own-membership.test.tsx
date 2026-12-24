// @vitest-environment jsdom
/** Controlled HTTP transport; not native or served-browser evidence. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'

vi.mock('next-intl', () => ({ useLocale: () => 'en-CA' }))
const seen = vi.hoisted(() => ({ rights: [] as string[], transfers: [] as unknown[] }))
vi.mock('../member-rights-panel', () => ({ MemberRightsPanel: ({ memberId }: { memberId: string }) => { seen.rights.push(memberId); return <p>rights</p> } }))
vi.mock('../member-lifecycle-console', () => ({ MembershipTransferConsole: (props: unknown) => { seen.transfers.push(props); return <p>transfers</p> } }))
import { OwnMembership } from '../own-membership'

const ORG = '11111111-1111-4111-8111-111111111111'
const MEMBER = '22222222-2222-4222-8222-222222222222'
const answer = (data: unknown, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(status === 200 ? { success: true, data } : { code: 'INTERNAL_ERROR', message: 'x' }), { status })))

beforeEach(() => { seen.rights = []; seen.transfers = [] })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('the reader’s own membership', () => {
  it('shows the determination of their own record and only their own transfers', async () => {
    answer({ membership: { memberId: MEMBER, organizationName: 'Local 1' } })
    render(<OwnMembership organizationId={ORG} />)
    expect(await screen.findByText('rights')).toBeInTheDocument()
    expect(new Set(seen.rights)).toEqual(new Set([MEMBER]))
    expect(seen.transfers[0]).toEqual({ own: true })
  })

  it('shows nothing for an account with no member record here', async () => {
    answer({ membership: null })
    const { container } = render(<OwnMembership organizationId={ORG} />)
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })

  it('says when the membership could not be read, rather than showing no determination', async () => {
    answer(null, 500)
    render(<OwnMembership organizationId={ORG} />)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })
})
