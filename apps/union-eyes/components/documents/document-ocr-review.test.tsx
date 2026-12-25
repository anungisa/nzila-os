// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { DocumentOcrReview } from './document-ocr-review'
import { ocrCopy } from '@/lib/documents/ocr-intake'
const state = vi.hoisted(() => ({ locale: 'en-CA', disposed: false, request: vi.fn() }))
vi.mock('next-intl', () => ({ useLocale: () => state.locale }))
vi.mock('@/lib/hooks/use-canonical-actor-scope', () => ({ useWorkspaceFetch: () => ({ request: state.request, assertCurrent: () => { if (state.disposed) throw Error('Disposed fixture') } }) }))
const id = '11111111-1111-4111-8111-111111111111', versionId = '22222222-2222-4222-8222-222222222222'
const receipt = () => ({ data: { documentId: id, versionId, revisionNo: 1, text: 'Synthetic unverified text', state: 'machine_extraction', authoritative: false, reviewRequired: true } })
afterEach(() => { cleanup(); vi.clearAllMocks(); state.locale = 'en-CA'; state.disposed = false })
it.each(['en-CA', 'fr-CA'])('shows actual returned text only with an explicit unverified %s label', async locale => {
  state.locale = locale; state.request.mockResolvedValue(new Response(JSON.stringify(receipt())))
  const copy = ocrCopy(locale)
  render(<DocumentOcrReview documentId={id} name="Synthetic source" />)
  fireEvent.click(screen.getByRole('button', { name: copy.extract }))
  expect(await screen.findByRole('textbox', { name: copy.review })).toHaveValue('Synthetic unverified text')
  expect(screen.getByRole('textbox')).toHaveAttribute('readonly')
  expect(screen.getByRole('status')).toHaveTextContent(copy.review)
  expect(state.request).toHaveBeenCalledWith(`/api/documents/${id}/ocr`, { method: 'POST' })
})
it.each(['foreign', 'authoritative', 'not-reviewed'])('refuses a substituted or falsely verified %s response', async kind => {
  const body = receipt()
  if (kind === 'foreign') body.data.documentId = versionId
  if (kind === 'authoritative') body.data.authoritative = true
  if (kind === 'not-reviewed') body.data.reviewRequired = false
  state.request.mockResolvedValue(new Response(JSON.stringify(body)))
  render(<DocumentOcrReview documentId={id} name="Synthetic source" />)
  fireEvent.click(screen.getByRole('button'))
  expect(await screen.findByRole('status')).toHaveTextContent(ocrCopy('en').failed)
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
})
it('shows a scoped denial without displaying a failure payload as text', async () => {
  state.request.mockResolvedValue(new Response(JSON.stringify({ data: { text: 'Do not expose failure text' } }), { status: 403 }))
  render(<DocumentOcrReview documentId={id} name="Synthetic source" />)
  fireEvent.click(screen.getByRole('button'))
  expect(await screen.findByRole('status')).toHaveTextContent(ocrCopy('en').denied)
  expect(screen.queryByText('Do not expose failure text')).not.toBeInTheDocument()
})
