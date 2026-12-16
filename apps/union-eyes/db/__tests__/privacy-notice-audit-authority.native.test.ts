import { it } from 'vitest'

// Existing owned PG16 component fixture only; no full-constructor, provider or browser qualification is inferred.
if (process.env.UE_AUTHORITY_KERNEL_NATIVE === '1') {
  await import('../auth/privacy-notice-parent-authority.pglite.test')
} else {
  it.skip('requires explicit owned native PostgreSQL kernel fixture admission', () => {})
}
