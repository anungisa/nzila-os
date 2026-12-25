import { it } from 'vitest'

// Existing owned PG16 kernel fixture only; this is not the full constructor, served or restricted-login contention lane.
if (process.env.UE_AUTHORITY_KERNEL_NATIVE === '1') {
  await import('../auth/private-governance-authority.pglite.test')
} else {
  it.skip('requires explicit owned native PostgreSQL kernel fixture admission', () => {})
}
