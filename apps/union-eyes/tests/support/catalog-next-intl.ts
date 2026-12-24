import { createTranslator } from 'use-intl/core'
import en from '@/messages/en-CA.json'
import fr from '@/messages/fr-CA.json'

/**
 * `next-intl` for a component rendered without its provider, reading the real catalogs: a test keeps asserting the words a
 * person sees, and a missing message or argument throws instead of rendering its key.
 *
 *   vi.mock('next-intl', async () => (await import('@/tests/support/catalog-next-intl')).catalogNextIntl())
 */
export function catalogNextIntl(locale: () => string = () => 'en-CA') {
  const translators = new Map<string, unknown>()
  return {
    useLocale: locale,
    useTranslations: (namespace?: string) => {
      const key = `${locale()}|${namespace ?? ''}`
      if (!translators.has(key)) translators.set(key, createTranslator({
        locale: locale(), namespace: namespace as never, messages: (locale().startsWith('fr') ? fr : en) as never, timeZone: 'America/Toronto',
        onError: (error: Error) => { throw error },
      }))
      return translators.get(key)
    },
  }
}

const CODE_NAMESPACES = new Set(['codeLabels', 'claimTypes', 'priority', 'status'])

/** `useTranslations` for a test that shows keys instead of sentences: the words of stored codes still come from the catalogs, because the screen asks whether a code has any. */
export function withCodeLabels<T>(other: (namespace?: string) => T, locale: () => string = () => 'en-CA') {
  const catalog = catalogNextIntl(locale)
  return (namespace?: string) => (namespace !== undefined && CODE_NAMESPACES.has(namespace) ? catalog.useTranslations(namespace) as T : other(namespace))
}
