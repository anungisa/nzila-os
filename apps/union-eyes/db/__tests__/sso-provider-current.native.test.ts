import { it } from 'vitest'
if (process.env.UE_AUTHORITY_KERNEL_NATIVE === '1') {
  await import('../auth/sso-provider-current.pglite.test')
  await import('../auth/sso-session-authority.pglite.test')
  await import('../../lib/sso/provider-session-qualification.pglite.test')
} else {
  it.skip('requires explicit owned native PostgreSQL kernel fixture admission', () => {})
}
