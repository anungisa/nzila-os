import { it } from 'vitest'

// The same source services and guards under an explicitly owned PG16 kernel fixture.
// Discovery is preparation; no native assertions run without this admission.
if (process.env.UE_AUTHORITY_KERNEL_NATIVE === '1') {
  await import('../auth/instrument-approval-authority.pglite.test')
} else {
  it.skip('requires explicit owned native PostgreSQL kernel fixture admission', () => {})
}
