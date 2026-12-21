/** Map localized public links to the existing single-use client ceremony. */
export function publicAuthEmailLanding(path: '/invite/accept' | '/magic-link/verify', locale: string, token: string | string[] | undefined): string {
  const query = new URLSearchParams({ locale: locale === 'fr-CA' ? 'fr-CA' : 'en-CA' })
  // Duplicate token parameters fail as a missing token instead of selecting an
  // ambiguous bearer. The original opaque token is encoded exactly once.
  if (typeof token === 'string') query.set('token', token)
  return `${path}?${query}`
}
