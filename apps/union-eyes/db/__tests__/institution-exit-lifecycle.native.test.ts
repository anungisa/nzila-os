import { it } from 'vitest'

// Reuses the actual source assertions on the explicitly owned native kernel
// adapter. Discovery alone is not a run, canonical constructor qualification,
// independent restricted LOGIN contention or provider/institutional acceptance.
if (process.env.UE_AUTHORITY_KERNEL_NATIVE === '1') {
  await import('../../lib/tenant-exit/__tests__/institution-journey.pglite.test')
} else {
  it.skip('requires explicit owned native PostgreSQL kernel fixture admission', () => {})
}
