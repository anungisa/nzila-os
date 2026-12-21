import { it } from 'vitest'

// Reuses the actual governed export admission, census, source-freeze, ordered
// digest and audit-rollback assertions on the owned native kernel adapter.
// Discovery alone is neither native execution nor external-provider evidence.
if (process.env.UE_AUTHORITY_KERNEL_NATIVE === '1') {
  await import('../../lib/tenant-exit/__tests__/institution-capture.pglite.test')
} else {
  it.skip('requires explicit owned native PostgreSQL kernel fixture admission', () => {})
}
