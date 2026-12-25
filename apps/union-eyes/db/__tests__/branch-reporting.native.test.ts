import { it } from 'vitest'

// Fixed22-cohort publication source on the explicitly owned native kernel
// adapter. Discovery is preparation; restricted LOGIN contention, current
// constructor admission and institutional publication remain separate gates.
if (process.env.UE_AUTHORITY_KERNEL_NATIVE === '1') {
  await import('../auth/branch-reporting.pglite.test')
} else {
  it.skip('requires explicit owned native PostgreSQL kernel fixture admission', () => {})
}
