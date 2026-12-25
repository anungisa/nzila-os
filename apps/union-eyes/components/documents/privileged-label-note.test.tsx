// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { afterEach, describe, expect, it } from 'vitest'
import { PrivilegedLabelNote } from './privileged-label-note'

afterEach(cleanup)

const show = (label: string, onCase: boolean, locale = 'en-CA') =>
  render(
    <NextIntlClientProvider locale={locale} messages={{}}>
      <PrivilegedLabelNote label={label} onCase={onCase} />
    </NextIntlClientProvider>,
  )

describe('privileged label note', () => {
  it.each(['privileged', 'highly_sensitive'])('tells the uploader of a %s case document that they will not be able to open it', (label) => {
    show(label, true)
    expect(screen.getByRole('status')).toHaveTextContent('You will not be able to open it yourself.')
  })
  it('sends a privileged document without a case to its case, in the reader’s language', () => {
    show('privileged', false, 'fr-CA')
    expect(screen.getByRole('status')).toHaveTextContent('Versez ce document au dossier auquel il appartient.')
  })
  it.each(['public_internal', 'team_confidential', 'lro_confidential', 'case_restricted', ''])('says nothing for the label "%s"', (label) => {
    const { container } = show(label, false)
    expect(container).toBeEmptyDOMElement()
  })
})
