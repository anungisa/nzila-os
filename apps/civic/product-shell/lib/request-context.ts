import { cookies } from 'next/headers'
import { CIVIC_LOCALE_COOKIE, CIVIC_ONBOARDED_COOKIE, CIVIC_OPERATOR_COOKIE } from './constants'
import { parseLocale } from './i18n'
import { t } from './i18n'
import { resolveSession } from './session'

export async function readShellContext(searchParams?: {
  operator?: string
  lang?: string
}) {
  const jar = await cookies()
  const locale = parseLocale(searchParams?.lang ?? jar.get(CIVIC_LOCALE_COOKIE)?.value)
  const operator = searchParams?.operator ?? jar.get(CIVIC_OPERATOR_COOKIE)?.value
  const session = resolveSession(operator)
  const onboarded = jar.get(CIVIC_ONBOARDED_COOKIE)?.value === '1'
  return { locale, messages: t(locale), session, onboarded, operator }
}
