import { NextResponse } from 'next/server'
import {
  CIVIC_LOCALE_COOKIE,
  CIVIC_ONBOARDED_COOKIE,
  CIVIC_OPERATOR_COOKIE,
} from '@/lib/constants'
import { parseLocale } from '@/lib/i18n'
import { personaById } from '@/lib/personas'

function redirectTo(request: Request, path: string): NextResponse {
  return NextResponse.redirect(new URL(path, request.url), 303)
}

export async function POST(request: Request) {
  const form = await request.formData()
  const intent = String(form.get('intent') ?? '')

  if (intent === 'locale') {
    const locale = parseLocale(String(form.get('locale') ?? 'en-CA'))
    const referer = request.headers.get('referer')
    const path = referer ? new URL(referer).pathname + new URL(referer).search : '/'
    const response = redirectTo(request, path || '/')
    response.cookies.set(CIVIC_LOCALE_COOKIE, locale, { path: '/', sameSite: 'lax' })
    return response
  }

  if (intent === 'operator') {
    const personaId = String(form.get('personaId') ?? '')
    const persona = personaById(personaId)
    if (!persona) {
      return redirectTo(request, '/?denied=unknown-operator')
    }
    const response = redirectTo(request, `/onboarding?persona=${persona.id}`)
    response.cookies.set(CIVIC_OPERATOR_COOKIE, persona.id, { path: '/', sameSite: 'lax' })
    response.cookies.delete(CIVIC_ONBOARDED_COOKIE)
    return response
  }

  if (intent === 'onboarded') {
    const response = redirectTo(request, '/home')
    response.cookies.set(CIVIC_ONBOARDED_COOKIE, '1', { path: '/', sameSite: 'lax' })
    return response
  }

  return redirectTo(request, '/')
}
