// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import type { ComponentType } from 'react'
import InviteAcceptPage from '@/app/invite/accept/page'
import { ContactForm } from '@/app/(marketing)/contact/contact-form'
import { ForgotPasswordForm } from '../forgot-password-form'
import { ResetPasswordForm } from '../reset-password-form'
import { SignupForm } from '../signup-form'

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), usePathname: () => '/en-CA/sign-up', useSearchParams: () => new URLSearchParams('token=synthetic') }))
vi.mock('next-intl', () => ({ useLocale: () => 'en-CA', useTranslations: () => Object.assign((key: string) => key, { rich: (key: string) => key }) }))
afterEach(cleanup)

const forms: Array<[string, ComponentType]> = [
  ['invitation', InviteAcceptPage], ['reset password', ResetPasswordForm as ComponentType], ['forgot password', ForgotPasswordForm as ComponentType],
  ['sign up', SignupForm as ComponentType], ['contact', ContactForm as ComponentType],
]
describe('public forms cannot be submitted before their handlers exist', () => {
  it.each(forms)('%s', (_name, Form) => {
    const page = document.createElement('div')
    page.innerHTML = renderToString(<Form />)
    const form = page.querySelector('form')!
    expect(form.dataset.hydrated).toBe('false')
    expect(form.querySelector('button[type=submit]')!.matches(':disabled')).toBe(true)
    // Nothing typed early can be lost, and no value could reach the address bar.
    for (const field of form.querySelectorAll('input:not([type=hidden]), textarea')) expect(field.matches(':disabled')).toBe(true)

    const ready = render(<Form />).container.querySelector('form')!
    expect(ready.dataset.hydrated).toBe('true')
    expect(ready.querySelector('fieldset')!.disabled).toBe(false)
  })
})
