import { CIVIC_SHELL_LOCALES, type CivicShellLocale } from './constants'
import { messagesFor, type CivicMessages } from './messages'

export function parseLocale(value: string | undefined | null): CivicShellLocale {
  if (value === 'fr-CA' || value === 'en-CA') return value
  return 'en-CA'
}

export function isCivicLocale(value: string): value is CivicShellLocale {
  return (CIVIC_SHELL_LOCALES as readonly string[]).includes(value)
}

export function t(locale: CivicShellLocale): CivicMessages {
  return messagesFor(locale)
}
