// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
const m = vi.hoisted(() => ({
  subject:'provider-A' as string|null,
  locale: 'en-CA',
  org: 'org-a',
  request: vi.fn(),
  read: vi.fn(),
  upload: vi.fn(),
  attach: vi.fn(),
  resume: vi.fn(),
  change: vi.fn(),
}))
vi.mock('next-intl', async () => {
  const en = (await import('@/messages/en-CA.json')).default,
    fr = (await import('@/messages/fr-CA.json')).default
  return {
    useLocale: () => m.locale,
    useTranslations: () => (key: string) =>
      (m.locale.startsWith('fr') ? fr : en).documentsPage.repository[
        key as keyof typeof en.documentsPage.repository
      ],
  }
})
vi.mock('@nzila/platform-auth/entra/client',()=>({useAuth:()=>({userId:m.subject})}))
vi.mock('@/lib/hooks/use-organization', () => ({ useOrganizationId: () => m.org,useOrganization:()=>({userMemberships:[{organizationId:m.org,userId:'canonical-agreement-fixture'}]}) }))
vi.mock('@/lib/cba/source-client', async () => ({
  ...(await vi.importActual<typeof import('@/lib/cba/source-client')>('@/lib/cba/source-client')),
  requestSourceJson: m.request,
  readAgreementSourceClient: m.read,
  uploadAgreementDocument: m.upload,
  retryAgreementDocumentUpload: m.resume,
  attachAndReadAgreementSource: m.attach,
  changeSourceDiscrepancy: m.change,
}))
import { AgreementSourceRequestError } from '@/lib/cba/source-client'
import { AgreementSourceConsole } from './agreement-source-console'
const CBA = 'cccccccc-0000-4000-8000-000000000001'
const saved = {
  agreementId: CBA,
  expectedCbaVersion: 1,
  documentId: 'dddddddd-0000-4000-8000-000000000001',
  versionId: 'dddddddd-0000-4000-8000-000000000002',
  filename: 'source.pdf',
}
beforeEach(() => {
 m.subject='provider-A'
  vi.clearAllMocks()
  m.locale = 'en-CA'
  m.org = 'org-a'
  m.request.mockResolvedValue({
    cbas: [{ id: CBA, title: 'Synthetic agreement', cbaNumber: 'SYNTH', version: 1 }],
    total: 1,
  })
  m.read.mockResolvedValue({ agreementId: CBA, agreementVersion: 1, source: null, discrepancy: null })
  m.upload.mockReset().mockResolvedValue(saved)
  m.resume.mockReset().mockResolvedValue(saved)
  m.attach.mockResolvedValue({
    agreementId: CBA,
    agreementVersion: 2,
    source: { scan: { scannedAt: '2026-11-29T22:00:00Z' } },
    discrepancy: null,
  })
  m.change.mockReset()
})
afterEach(cleanup)
describe('served agreement source controls', () => {
  it.each(['en-CA', 'fr-CA'])(
    'keeps a saved document for retry and confirms source readback in%s',
    async (locale) => {
      m.locale = locale
      const fr = locale.startsWith('fr')
      m.attach.mockRejectedValueOnce(new AgreementSourceRequestError(503, 'Scanner unavailable'))
      render(<AgreementSourceConsole userId="canonical-agreement-fixture" organizationId="org-a" canManage />)
      await screen.findByRole('option', { name: 'SYNTH — Synthetic agreement' })
      fireEvent.change(screen.getByRole('combobox', { name: fr ? 'Convention' : 'Agreement' }), {
        target: { value: CBA },
      })
      fireEvent.change(
        await screen.findByLabelText(
          fr ? 'Fichier source de la convention' : 'Agreement source file',
        ),
        { target: { files: [new File(['file'], 'source.pdf', { type: 'application/pdf' })] } },
      )
      fireEvent.click(screen.getByRole('checkbox'))
      fireEvent.click(
        screen.getByRole('button', {
          name: fr ? 'Téléverser et enregistrer la source' : 'Upload and record source',
        }),
      )
      expect(await screen.findByRole('alert')).toHaveTextContent(
        fr ? 'indisponible' : 'unavailable',
      )
      fireEvent.click(
        await screen.findByRole('button', {
          name: fr ? 'Réessayer la vérification de la source' : 'Retry source verification',
        }),
      )
      await waitFor(() =>
        expect(
          screen.getByText(fr ? 'Source enregistrée et relue.' : 'Source recorded and read back.'),
        ).toBeInTheDocument(),
      )
      expect(m.upload).toHaveBeenCalledTimes(1)
      expect(m.attach).toHaveBeenCalledTimes(2)
      expect(m.attach.mock.calls[0][0]).toEqual(saved)
      expect(m.attach.mock.calls[1][0]).toEqual(saved)
    },
  )
  it('hides mutations for a read-only viewer', async () => {
    render(<AgreementSourceConsole userId="canonical-agreement-fixture" organizationId="org-a" canManage={false} />)
    await screen.findByRole('option', { name: 'SYNTH — Synthetic agreement' })
    expect(screen.queryByText('Record agreement details')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Upload and record source' }),
    ).not.toBeInTheDocument()
  })
  it('aborts an in-flight upload and clears the old organization view on a context switch', async () => {
    m.upload.mockImplementation(() => new Promise(() => {}))
    const { rerender } = render(<AgreementSourceConsole userId="canonical-agreement-fixture" organizationId="org-a" canManage />)
    await screen.findByRole('option', { name: 'SYNTH — Synthetic agreement' })
    fireEvent.change(screen.getByRole('combobox', { name: 'Agreement' }), {
      target: { value: CBA },
    })
    fireEvent.change(await screen.findByLabelText('Agreement source file'), {
      target: { files: [new File(['file'], 'source.pdf', { type: 'application/pdf' })] },
    })
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Upload and record source' }))
    await waitFor(() => expect(m.upload).toHaveBeenCalledTimes(1))
    const signal = m.upload.mock.calls[0][2]
    await act(async () => {
      m.org = 'org-b'
      rerender(<AgreementSourceConsole userId="canonical-agreement-fixture" organizationId="org-a" canManage />)
    })
    expect(signal.aborted).toBe(true)
    expect(screen.getByRole('status')).toHaveTextContent('organization changed')
    expect(m.attach).not.toHaveBeenCalled()
  })
})

it('retains the staging receipt through repository uncertainty and resumes it before source attachment', async () => {
  const staged = {
    agreementId: CBA,
    expectedCbaVersion: 1,
    filename: 'source.pdf',
    pendingDocument: {
      input: {
        intakeId: 'dddddddd-0000-4000-8000-000000000003',
        title: 'Synthetic agreement: source.pdf',
        filename: 'source.pdf',
        documentType: 'collective_agreement',
        privacyLabel: 'public_internal',
        mimeType: 'application/pdf',
        linkedEntityType: 'collective_agreement',
        linkedEntityId: CBA,
      },
      size: 4,
    },
  }
  m.upload.mockImplementationOnce(async (_agreement, _file, _signal, _failure, keep) => {
    keep(staged)
    throw new Error('lost repository acknowledgement')
  })
  render(<AgreementSourceConsole userId="canonical-agreement-fixture" organizationId="org-a" canManage />)
  await screen.findByRole('option', { name: 'SYNTH — Synthetic agreement' })
  fireEvent.change(screen.getByRole('combobox', { name: 'Agreement' }), { target: { value: CBA } })
  fireEvent.change(await screen.findByLabelText('Agreement source file'), {
    target: { files: [new File(['file'], 'source.pdf', { type: 'application/pdf' })] },
  })
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: 'Upload and record source' }))
  await screen.findByRole('alert')
  expect(
    screen.getByText(
      'A file receipt is retained. Verify or retry it without uploading another copy.',
    ),
  ).toBeInTheDocument()
  expect(screen.getByLabelText('Agreement source file')).toBeDisabled()
  expect(m.attach).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Retry source verification' }))
  await screen.findByText('Source recorded and read back.')
  expect(m.upload).toHaveBeenCalledTimes(1)
  expect(m.resume.mock.calls[0][0]).toEqual(staged)
  expect(m.attach.mock.calls[0][0]).toEqual(saved)
})

it('removes loaded agreement source choices when only provider subject changes',async()=>{
 const view=render(<AgreementSourceConsole userId="canonical-agreement-fixture" organizationId="org-a" canManage/>)
 await screen.findByRole('option',{name:'SYNTH — Synthetic agreement'})
 m.request.mockImplementation(()=>new Promise(()=>{}));m.subject='provider-B'
 view.rerender(<AgreementSourceConsole userId="canonical-agreement-fixture" organizationId="org-a" canManage/>)
 expect(screen.queryByRole('option',{name:'SYNTH — Synthetic agreement'})).not.toBeInTheDocument()
})

describe('a difference between the document and its extracted text', () => {
  const OTHER = 'another-administrator'
  const source = { scan: { scannedAt: '2026-11-29T22:00:00Z' } }
  const open = (recordedBy: string) => ({ state: 'open', description: 'Table 4 lost a column', recordedBy, recordedAt: '2026-12-01T15:00:00Z', resolution: null, resolvedBy: null, resolvedAt: null })
  const show = async () => {
    render(<AgreementSourceConsole userId="canonical-agreement-fixture" organizationId="org-a" canManage />)
    await screen.findByRole('option', { name: 'SYNTH — Synthetic agreement' })
    fireEvent.change(screen.getByRole('combobox', { name: 'Agreement' }), { target: { value: CBA } })
  }

  it('records one against the version that was read, then leaves settling it to someone else', async () => {
    m.read.mockResolvedValue({ agreementId: CBA, agreementVersion: 2, source, discrepancy: null })
    m.change.mockResolvedValue({ agreementId: CBA, agreementVersion: 3, source, discrepancy: open('canonical-agreement-fixture') })
    await show()
    fireEvent.change(await screen.findByLabelText('What differs, and where in the document'), { target: { value: 'Table 4 lost a column' } })
    fireEvent.click(screen.getByRole('button', { name: 'Record a difference' }))
    await screen.findByText(/Another person who administers agreements must settle/)
    expect(m.change.mock.calls[0]!.slice(0, 2)).toEqual([CBA, { action: 'record_discrepancy', expectedCbaVersion: 2, description: 'Table 4 lost a column' }])
    expect(screen.getByText(/A difference is open: no rule can be drafted/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Settle the difference' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Record a difference' })).toBeNull()
  })

  it('lets a second administrator settle it', async () => {
    m.read.mockResolvedValue({ agreementId: CBA, agreementVersion: 3, source, discrepancy: open(OTHER) })
    m.change.mockResolvedValue({ agreementId: CBA, agreementVersion: 4, source, discrepancy: { ...open(OTHER), state: 'resolved', resolution: 'Re-extracted', resolvedBy: 'canonical-agreement-fixture', resolvedAt: '2026-12-02T15:00:00Z' } })
    await show()
    fireEvent.change(await screen.findByLabelText('How it was settled'), { target: { value: 'Re-extracted' } })
    fireEvent.click(screen.getByRole('button', { name: 'Settle the difference' }))
    await screen.findByText('The last recorded difference is settled.')
    expect(m.change.mock.calls[0]!.slice(0, 2)).toEqual([CBA, { action: 'resolve_discrepancy', expectedCbaVersion: 3, resolution: 'Re-extracted' }])
  })
})
