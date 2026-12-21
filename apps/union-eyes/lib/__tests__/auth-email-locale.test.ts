import { describe, expect, it } from 'vitest'
import { authEmailLocale } from '../auth-email-locale'
describe('auth email language negotiation', () => {
 it.each([
  [undefined, 'en'], ['fr-CA', 'fr'], ['en-CA,fr;q=0.8', 'en'], ['en;q=0.5, fr-CA;q=0.9', 'fr'],
  ['de,fr;q=0.5', 'fr'], ['fr;q=0,en;q=1', 'en'], ['fr;q=invalid', 'en'], ['fr;q=2', 'en'],
 ])('chooses a supported positive-quality language from %s', (input, expected) => expect(authEmailLocale(input)).toBe(expected))
})
