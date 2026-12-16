import { it } from 'vitest'

// Explicitly admitted native lane only. The shared freshDb fixture creates and removes its own disposable PG16 database.
if (process.env.UE_AUTHORITY_KERNEL_NATIVE === '1') {
  await import('../../lib/audit/__tests__/nar-signing-identity-kernel.pglite.test')
} else {
  it.skip('requires explicit UE_AUTHORITY_KERNEL_NATIVE=1 and owned native PostgreSQL fixture admission', () => {})
}
